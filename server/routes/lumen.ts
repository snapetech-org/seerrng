import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import {
  type ExperienceAssignmentSource,
  type LumenExperienceConfig,
  EXPERIENCE_ASSIGNMENT_SOURCES,
  LUMEN_EXPERIENCE_ID_RE,
  LUMEN_EXPERIENCE_USER_KEY_RE,
  LumenExperienceValidationError,
  MAX_LUMEN_EXPERIENCE_BODY_BYTES,
  resolveLumenExperienceForUser,
  resolveValidExperienceProfileTarget,
  validateAndNormalizeLumenExperience,
} from '@server/lib/lumenExperience';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { isAuthenticated } from '@server/middleware/auth';
import {
  authorizedMutation,
  authorizedRouteAccess,
  authorizedRouteScope,
} from '@server/middleware/authorizedMutation';
import { appDataPath } from '@server/utils/appDataVolume';
import { Router, raw } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { In } from 'typeorm';

const experienceEtag = (config: LumenExperienceConfig): string =>
  '"' + createHash('sha256').update(JSON.stringify(config)).digest('hex') + '"';

class ExperienceRevisionConflict extends Error {}

const unusableLumenStorageMessage =
  'Lumen settings storage is not a usable directory or file. Check the SeerrNG configuration volume.';

const lumenStorageError = (error: unknown): string | undefined => {
  switch ((error as NodeJS.ErrnoException)?.code) {
    case 'EACCES':
    case 'EPERM':
    case 'EROFS':
      return 'Lumen cannot write shared settings. Check the SeerrNG configuration volume permissions.';
    case 'ENOSPC':
    case 'EDQUOT':
      return 'Not enough space to save Lumen settings. Check the SeerrNG configuration volume.';
    case 'ENOTDIR':
    case 'EISDIR':
    case 'EEXIST':
      return unusableLumenStorageMessage;
    default:
      return undefined;
  }
};

export const createLumenRoutes = (
  storageDirectory = path.join(appDataPath(), 'lumen')
) => {
  const router = Router();
  const directory = () => storageDirectory;
  const configPath = () => path.join(directory(), 'config.json');

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/configuration', async (_req, res, next) => {
    try {
      return res.json(JSON.parse(await fs.readFile(configPath(), 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return res.json({});
      return next(error);
    }
  });
  router.get(
    '/config',
    isAuthenticated(Permission.ADMIN),
    async (_req, res, next) => {
      const identity = { uid: process.geteuid?.(), gid: process.getegid?.() };
      const probe = path.join(directory(), `${randomUUID()}.probe`);
      let probeCreated = false;
      try {
        const existingConfig = await fs
          .lstat(configPath())
          .catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return undefined;
            throw error;
          });
        if (existingConfig?.isDirectory()) {
          return res.json({
            canSave: false,
            folder: 'readonly',
            message: unusableLumenStorageMessage,
            ...identity,
          });
        }
        // Verify the actual write path; access(W_OK) can give false positives.
        await fs.mkdir(directory(), { recursive: true, mode: 0o700 });
        const handle = await fs.open(probe, 'wx', 0o600);
        probeCreated = true;
        await handle.close();
        await fs.unlink(probe);
        probeCreated = false;
        return res.json({ canSave: true, folder: 'ok', ...identity });
      } catch (error) {
        if (probeCreated) await fs.unlink(probe).catch(() => undefined);
        const message = lumenStorageError(error);
        if (message)
          return res.json({
            canSave: false,
            folder: 'readonly',
            message,
            ...identity,
          });
        return next(error);
      }
    }
  );
  router.put(
    '/config',
    authorizedMutation(Permission.ADMIN, async (req, res, next) => {
      if (!req.is('application/json')) return res.sendStatus(415);
      if (
        !req.body ||
        typeof req.body !== 'object' ||
        Array.isArray(req.body)
      ) {
        return res.sendStatus(400);
      }
      const text = JSON.stringify(req.body);
      if (Buffer.byteLength(text) > 64 * 1024) return res.sendStatus(413);
      const temporary = path.join(directory(), `${randomUUID()}.saving`);
      let temporaryCreated = false;
      try {
        await fs.mkdir(directory(), { recursive: true, mode: 0o700 });
        const handle = await fs.open(temporary, 'wx', 0o600);
        temporaryCreated = true;
        try {
          await handle.writeFile(text);
        } finally {
          await handle.close();
        }
        await fs.rename(temporary, configPath());
        temporaryCreated = false;
        return res.json({ saved: true });
      } catch (error) {
        if (temporaryCreated) await fs.unlink(temporary).catch(() => undefined);
        const message = lumenStorageError(error);
        if (message) {
          logger.warn('Unable to save Lumen shared settings', {
            label: 'Lumen',
            errorCode: (error as NodeJS.ErrnoException).code,
          });
          return res.status(503).json({ message });
        }
        return next(error);
      }
    })
  );
  router.put(
    '/branding/:kind',
    authorizedRouteScope(Permission.ADMIN),
    raw({ type: ['image/*', 'application/octet-stream'], limit: '2mb' }),
    async (req, res) => {
      const kind = req.params.kind;
      if (typeof kind !== 'string' || !['logo', 'icon'].includes(kind))
        return res.sendStatus(404);
      if (!Buffer.isBuffer(req.body) || !req.body.length)
        return res.sendStatus(400);
      const bytes = req.body;
      const raster =
        bytes
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
        (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) ||
        (bytes.toString('ascii', 0, 4) === 'RIFF' &&
          bytes.toString('ascii', 8, 12) === 'WEBP');
      if (!raster) {
        return res.status(415).json({
          message: 'Upload a PNG, JPEG, or WebP image.',
        });
      }
      let image: Buffer;
      try {
        // Decode and re-encode: uploaded SVG/scripts and metadata are never served.
        image = await sharp(req.body, { limitInputPixels: 16_000_000 })
          .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
          .png()
          .toBuffer();
      } catch {
        return res.status(415).json({
          message: 'The image could not be decoded as PNG, JPEG, or WebP.',
        });
      }

      const name = `${kind}-${randomUUID()}.png`;
      const branding = path.join(directory(), 'branding');
      try {
        await fs.mkdir(branding, { recursive: true, mode: 0o700 });
        await fs.writeFile(path.join(branding, name), image, {
          mode: 0o600,
          flag: 'wx',
        });
        return res.json({ url: `/api/v1/lumen/branding/${name}` });
      } catch (error) {
        const message =
          lumenStorageError(error) ??
          'Could not store the image. Check SeerrNG application storage.';
        logger.warn('Unable to store Lumen branding image', {
          label: 'Lumen',
          errorCode: (error as NodeJS.ErrnoException).code ?? 'unknown',
        });
        return res
          .status(lumenStorageError(error) ? 503 : 500)
          .json({ message });
      }
    }
  );
  router.get('/experience/me', isAuthenticated(), (req, res) => {
    const actor = req.user;
    if (!actor) {
      return res.status(403).json({
        status: 403,
        error: 'You do not have permission to access this endpoint',
      });
    }
    const resolved = resolveLumenExperienceForUser(
      getSettings().lumenExperience,
      { id: actor.id, permissions: actor.permissions }
    );
    return res.set('Cache-Control', 'private, no-store').json(resolved);
  });
  router.get(
    '/experience',
    authorizedRouteAccess(Permission.ADMIN),
    (_req, res) => {
      const config = getSettings().lumenExperience;
      return res
        .set({
          'Cache-Control': 'private, no-store',
          ETag: experienceEtag(config),
        })
        .json(config);
    }
  );
  router.put(
    '/experience',
    authorizedMutation(Permission.ADMIN, async (req, res, next) => {
      if (!req.is('application/json')) return res.sendStatus(415);
      if (
        !req.body ||
        typeof req.body !== 'object' ||
        Array.isArray(req.body)
      ) {
        return res.status(400).json({
          message: 'Experience configuration must be an object.',
        });
      }
      if (
        Buffer.byteLength(JSON.stringify(req.body), 'utf8') >
        MAX_LUMEN_EXPERIENCE_BODY_BYTES
      ) {
        return res.sendStatus(413);
      }

      try {
        const body = req.body as Record<string, unknown>;
        const candidateIds =
          body.assignments &&
          typeof body.assignments === 'object' &&
          !Array.isArray(body.assignments)
            ? Object.keys(body.assignments as Record<string, unknown>)
                .filter((key) => LUMEN_EXPERIENCE_USER_KEY_RE.test(key))
                .map((key) => Number(key))
            : [];

        const existingUserIds = new Set<number>();
        const userRepository = getRepository(User);
        for (let i = 0; i < candidateIds.length; i += 500) {
          const chunk = candidateIds.slice(i, i + 500);
          const found = await userRepository.find({
            select: { id: true },
            where: { id: In(chunk) },
          });
          for (const row of found) existingUserIds.add(row.id);
        }

        const match = req.get('If-Match');
        if (!match) {
          return res.status(428).json({
            message: 'Read the current experience settings before saving.',
          });
        }
        const saved = await getSettings().persistSection(
          'lumenExperience',
          (current) => {
            if (match !== experienceEtag(current)) {
              throw new ExperienceRevisionConflict();
            }
            const assignments = body.assignments;
            const cleaned =
              assignments &&
              typeof assignments === 'object' &&
              !Array.isArray(assignments)
                ? {
                    ...body,
                    assignments: Object.fromEntries(
                      Object.entries(assignments).filter(
                        ([key]) =>
                          !Object.hasOwn(current.assignments, key) ||
                          existingUserIds.has(Number(key))
                      )
                    ),
                  }
                : body;
            return validateAndNormalizeLumenExperience(
              cleaned,
              existingUserIds
            );
          }
        );
        return res
          .set({
            'Cache-Control': 'private, no-store',
            ETag: experienceEtag(saved),
          })
          .json(saved);
      } catch (error) {
        if (error instanceof ExperienceRevisionConflict) {
          return res.status(412).json({
            message: 'Experience settings changed. Reload them before saving.',
          });
        }
        if (error instanceof LumenExperienceValidationError) {
          return res.status(400).json({ message: error.message });
        }
        return next(error);
      }
    })
  );

  class AssignmentConflictError extends Error {
    public readonly status = 409;
  }

  router.put(
    '/experience/assignments/:userId',
    authorizedMutation(Permission.ADMIN, async (req, res, next) => {
      try {
        const userKey = req.params.userId;
        if (!LUMEN_EXPERIENCE_USER_KEY_RE.test(userKey)) {
          return res
            .status(400)
            .json({ message: 'Invalid user id parameter.' });
        }
        const userId = Number(userKey);
        const body: unknown = req.body;
        if (
          !body ||
          typeof body !== 'object' ||
          Array.isArray(body) ||
          Object.keys(body).some(
            (key) => key !== 'profileId' && key !== 'source'
          )
        ) {
          return res.status(400).json({
            message:
              'Assignment body must contain only profileId and optional source.',
          });
        }
        const fields = body as { profileId?: unknown; source?: unknown };
        if (
          typeof fields.profileId !== 'string' ||
          !LUMEN_EXPERIENCE_ID_RE.test(fields.profileId)
        ) {
          return res.status(400).json({
            message: 'profileId must match ^[a-z0-9-]{1,40}$.',
          });
        }
        let source: ExperienceAssignmentSource = 'admin';
        if ('source' in body && body.source !== undefined) {
          if (
            typeof body.source !== 'string' ||
            !(EXPERIENCE_ASSIGNMENT_SOURCES as readonly string[]).includes(
              body.source
            )
          ) {
            return res.status(400).json({
              message: 'source must be admin or invite.',
            });
          }
          source = body.source as ExperienceAssignmentSource;
        }

        const targetUser = await getRepository(User).findOne({
          select: { id: true },
          where: { id: userId },
        });
        if (!targetUser) {
          return res.status(404).json({ message: 'User not found.' });
        }

        const profileId = fields.profileId;
        const saved = await getSettings().persistSection(
          'lumenExperience',
          (current) => {
            if (!resolveValidExperienceProfileTarget(current, profileId)) {
              throw new LumenExperienceValidationError(
                'profileId does not match any configured profile or template.'
              );
            }
            if (
              source === 'invite' &&
              Object.hasOwn(current.assignments, userKey)
            ) {
              throw new AssignmentConflictError(
                'User already has an experience profile assignment.'
              );
            }
            return {
              ...current,
              assignments: {
                ...current.assignments,
                [userKey]: { profileId, source },
              },
            };
          }
        );

        return res.status(200).json({
          userId,
          assignment: saved.assignments[userKey],
        });
      } catch (error) {
        if (error instanceof AssignmentConflictError) {
          return res.status(409).json({ status: 409, message: error.message });
        }
        if (error instanceof LumenExperienceValidationError) {
          return res.status(400).json({ message: error.message });
        }
        return next(error);
      }
    })
  );

  router.delete(
    '/experience/assignments/:userId',
    authorizedMutation(Permission.ADMIN, async (req, res, next) => {
      try {
        const userKey = req.params.userId;
        if (!LUMEN_EXPERIENCE_USER_KEY_RE.test(userKey)) {
          return res
            .status(400)
            .json({ message: 'Invalid user id parameter.' });
        }
        const userId = Number(userKey);
        const targetUser = await getRepository(User).findOne({
          select: { id: true },
          where: { id: userId },
        });
        if (!targetUser) {
          return res.status(404).json({ message: 'User not found.' });
        }

        await getSettings().persistSection('lumenExperience', (current) => {
          if (!Object.hasOwn(current.assignments, userKey)) {
            return current;
          }
          const nextAssignments = { ...current.assignments };
          delete nextAssignments[userKey];
          return {
            ...current,
            assignments: nextAssignments,
          };
        });

        return res.status(204).send();
      } catch (error) {
        return next(error);
      }
    })
  );
  router.get('/branding/:name', async (req, res) => {
    if (!/^(logo|icon)-[a-f0-9-]{36}\.png$/.test(req.params.name)) {
      return res.sendStatus(404);
    }
    const branding = path.join(directory(), 'branding');
    return res
      .set('Content-Type', 'image/png')
      .set('X-Content-Type-Options', 'nosniff')
      .sendFile(req.params.name, { root: branding });
  });

  return router;
};

export default createLumenRoutes();
