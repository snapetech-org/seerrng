import DroppedNeedleAPI from '@server/api/droppedneedle';
import { getExternalRuntimeConfig } from '@server/lib/externalRuntimeConfig';
import { Permission } from '@server/lib/permissions';
import { runWithMusicServiceCollectionMutationAdmission } from '@server/lib/serviceAdmission';
import {
  allocateServarrServiceId,
  assertServarrServiceCanBeRemoved,
  getHistoricalMusicServiceIdMaximum,
} from '@server/lib/serviceId';
import type { DroppedNeedleSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { authorizedMutation } from '@server/middleware/authorizedMutation';
import { parseNonNegativeRouteId } from '@server/utils/routeId';
import { REDACTED_SECRET, redactSecrets } from '@server/utils/security';
import {
  assertServarrInstanceCapacity,
  parseDroppedNeedleConnectionSettings,
  parseDroppedNeedleSettings,
  preserveServarrApiKey,
  preserveServarrConnectionSecret,
  type DroppedNeedleConnectionSettings,
} from '@server/utils/servarrSettings';
import { Router } from 'express';

const droppedneedleRoutes = Router();

droppedneedleRoutes.get('/', (_req, res) => {
  const settings = getSettings();

  res.status(200).json(redactSecrets(settings.droppedneedle));
});

droppedneedleRoutes.post(
  '/',
  authorizedMutation(Permission.ADMIN, async (req, res) => {
    const settings = getSettings();

    const parsed = parseDroppedNeedleSettings(req.body);

    if ('error' in parsed) {
      return res.status(400).json({ message: parsed.error });
    }

    return runWithMusicServiceCollectionMutationAdmission(async () => {
      const historicalServiceIdMaximum =
        await getHistoricalMusicServiceIdMaximum();
      const droppedneedle = await settings.persistSection(
        'droppedneedle',
        (current) => {
          assertServarrInstanceCapacity(current);
          const currentMusicIds = [
            ...current.map(({ id }) => id),
            ...settings.lidarr.map(({ id }) => id),
            ...settings.aurral.map(({ id }) => id),
          ];
          const nextInstance: DroppedNeedleSettings = {
            ...parsed.value,
            id: allocateServarrServiceId(
              currentMusicIds,
              historicalServiceIdMaximum
            ),
          };
          const existing = nextInstance.isDefault
            ? current.map((instance) => ({ ...instance, isDefault: false }))
            : current;
          return [...existing, nextInstance];
        }
      );
      if (parsed.value.isDefault) {
        await settings.persistSection('lidarr', (current) =>
          current.some((instance) => instance.isDefault)
            ? current.map((instance) => ({ ...instance, isDefault: false }))
            : current
        );
        await settings.persistSection('aurral', (current) =>
          current.some((instance) => instance.isDefault)
            ? current.map((instance) => ({ ...instance, isDefault: false }))
            : current
        );
      }
      const created = droppedneedle[droppedneedle.length - 1];

      return res.status(201).json(redactSecrets(created));
    });
  })
);

droppedneedleRoutes.post<
  undefined,
  Record<string, unknown>,
  DroppedNeedleConnectionSettings
>(
  '/test',
  authorizedMutation<
    undefined,
    Record<string, unknown>,
    DroppedNeedleConnectionSettings
  >(Permission.ADMIN, async (req, res, next) => {
    try {
      const parsed = parseDroppedNeedleConnectionSettings(
        preserveServarrConnectionSecret(
          req.body,
          getExternalRuntimeConfig().droppedneedle
        )
      );

      if ('error' in parsed) {
        return res.status(400).json({ message: parsed.error });
      }

      const client = new DroppedNeedleAPI({
        apiKey: parsed.value.apiKey,
        url: DroppedNeedleAPI.buildUrl(parsed.value),
      });

      const health = await client.testConnection();

      return res.status(200).json({
        version: health.version,
        channel: health.channel,
        totalAlbums: health.totalAlbums,
        totalArtists: health.totalArtists,
        totalTracks: health.totalTracks,
      });
    } catch (e) {
      logger.error('Failed to test DroppedNeedle', {
        label: 'DroppedNeedle',
        message: e instanceof Error ? e.message : String(e),
      });

      return next({
        status: 500,
        message: 'Failed to connect to DroppedNeedle',
      });
    }
  })
);

droppedneedleRoutes.put<
  { id: string },
  DroppedNeedleSettings,
  DroppedNeedleSettings
>(
  '/:id',
  authorizedMutation<
    { id: string },
    DroppedNeedleSettings,
    DroppedNeedleSettings
  >(Permission.ADMIN, async (req, res, next) => {
    const settings = getSettings();
    const instanceId = parseNonNegativeRouteId(req.params.id);
    if (instanceId === undefined) {
      return next({ status: 404, message: 'Settings instance not found' });
    }

    const index = settings.droppedneedle.findIndex((r) => r.id === instanceId);
    if (index === -1) {
      return next({ status: 404, message: 'Settings instance not found' });
    }

    return runWithMusicServiceCollectionMutationAdmission(async () => {
      const currentInstance = settings.droppedneedle.find(
        (instance) => instance.id === instanceId
      );
      if (!currentInstance) {
        return next({
          status: 404,
          message: 'Settings instance not found',
        });
      }

      const admitted = parseDroppedNeedleSettings(
        preserveServarrApiKey(req.body, currentInstance),
        currentInstance
      );
      if ('error' in admitted) {
        return next({ status: 400, message: admitted.error });
      }

      const updated = await settings.persistSection(
        'droppedneedle',
        (current) =>
          current.map((instance) => {
            if (instance.id === instanceId) {
              return {
                ...admitted.value,
                apiKey:
                  (req.body as { apiKey?: unknown }).apiKey === REDACTED_SECRET
                    ? instance.apiKey
                    : admitted.value.apiKey,
                id: instanceId,
              } as DroppedNeedleSettings;
            }
            return admitted.value.isDefault
              ? { ...instance, isDefault: false }
              : instance;
          })
      );
      if (admitted.value.isDefault) {
        await settings.persistSection('lidarr', (current) =>
          current.some((instance) => instance.isDefault)
            ? current.map((instance) => ({ ...instance, isDefault: false }))
            : current
        );
        await settings.persistSection('aurral', (current) =>
          current.some((instance) => instance.isDefault)
            ? current.map((instance) => ({ ...instance, isDefault: false }))
            : current
        );
      }

      return res
        .status(200)
        .json(redactSecrets(updated.find(({ id }) => id === instanceId)));
    });
  })
);

droppedneedleRoutes.delete<{ id: string }>(
  '/:id',
  authorizedMutation<{ id: string }>(
    Permission.ADMIN,
    async (req, res, next) => {
      const settings = getSettings();
      const instanceId = parseNonNegativeRouteId(req.params.id);
      if (instanceId === undefined) {
        return next({ status: 404, message: 'Settings instance not found' });
      }

      const index = settings.droppedneedle.findIndex(
        (r) => r.id === instanceId
      );
      if (index === -1) {
        return next({ status: 404, message: 'Settings instance not found' });
      }

      return runWithMusicServiceCollectionMutationAdmission(async () => {
        const removed = settings.droppedneedle.find(
          (instance) => instance.id === instanceId
        );
        if (!removed) {
          return next({
            status: 404,
            message: 'Settings instance not found',
          });
        }

        await assertServarrServiceCanBeRemoved('droppedneedle', instanceId);
        await settings.persistSection('droppedneedle', (current) => {
          const remaining = current.filter(({ id }) => id !== instanceId);
          return removed.isDefault && remaining.length > 0
            ? remaining.map((instance, idx) => ({
                ...instance,
                isDefault: idx === 0,
              }))
            : remaining;
        });

        return res.status(200).json(redactSecrets(removed));
      });
    }
  )
);

export default droppedneedleRoutes;
