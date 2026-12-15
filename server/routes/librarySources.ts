import {
  LIBRARY_CATEGORIES,
  LIBRARY_PROVIDERS,
  readLibrarySource,
  type LibraryCategory,
  type LibraryProvider,
  type LibrarySource,
} from '@server/api/librarySources';
import { isContentRestricted } from '@server/lib/contentRestriction';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import { isUserMediaCategoryEnabled } from '@server/lib/userMediaCategories';
import { isAuthenticated } from '@server/middleware/auth';
import { authorizedMutation } from '@server/middleware/authorizedMutation';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

const librarySources = Router();
const sources = () => getSettings().librarySources;

librarySources.use(isAuthenticated(), (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});
librarySources.use(
  rateLimit({
    windowMs: 60_000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => `library-sources:${req.user?.id}`,
  })
);

const publicSource = ({ id, label, provider, category }: LibrarySource) => ({
  id,
  label,
  provider,
  category,
});

librarySources.get('/', (req, res) =>
  res.json(
    sources()
      .filter(
        ({ category }) =>
          !isContentRestricted(req.user) &&
          isUserMediaCategoryEnabled(req.user, category)
      )
      .map(publicSource)
  )
);
librarySources.get(
  '/settings',
  isAuthenticated(Permission.ADMIN),
  (_req, res) =>
    res.json(
      sources().map(({ apiKey, ...source }) => ({
        ...source,
        hasCredential: !!apiKey,
      }))
    )
);

const normalizedAddress = (value: unknown, provider: LibraryProvider) => {
  if (typeof value !== 'string' || value.length > 2048 || !value.trim()) return;
  if (provider === 'folder')
    return path.isAbsolute(value) && !value.includes('\0')
      ? path.normalize(value)
      : undefined;
  try {
    const url = new URL(value);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return;
    return url.href.replace(/\/+$/, '');
  } catch {
    return;
  }
};

librarySources.put(
  '/settings',
  authorizedMutation(Permission.ADMIN, async (req, res) => {
    const body = req.body;
    if (
      !req.is('application/json') ||
      !body ||
      typeof body !== 'object' ||
      Array.isArray(body)
    )
      return res
        .status(400)
        .json({ message: 'Invalid library source settings.' });

    const {
      id,
      label,
      provider,
      category,
      username,
      apiKey,
      address: rawAddress,
    } = body as Record<string, unknown>;
    if (
      (id != null && typeof id !== 'string') ||
      typeof label !== 'string' ||
      !label.trim() ||
      label.length > 100 ||
      !LIBRARY_PROVIDERS.some((candidate) => candidate === provider) ||
      !LIBRARY_CATEGORIES.some((candidate) => candidate === category) ||
      (username != null &&
        (typeof username !== 'string' || username.length > 256)) ||
      (apiKey != null &&
        (typeof apiKey !== 'string' ||
          apiKey.length > 4096 ||
          /[\r\n]/.test(apiKey)))
    )
      return res
        .status(400)
        .json({ message: 'Invalid library source settings.' });

    const address = normalizedAddress(rawAddress, provider as LibraryProvider);
    if (!address)
      return res.status(400).json({
        message: 'Enter a library server URL or an absolute folder path.',
      });
    const isReader = provider === 'komga' || provider === 'kavita';
    const isGame = provider !== 'folder' && !isReader;
    if (
      (isReader &&
        !['comic', 'magazine'].includes(category as LibraryCategory)) ||
      (isGame &&
        !['game', 'retro', 'modern'].includes(category as LibraryCategory))
    ) {
      return res.status(400).json({
        message: 'This provider does not support the selected category.',
      });
    }

    let saved: LibrarySource | undefined;
    await getSettings().persistSection('librarySources', (existing) => {
      const entries = existing ?? [];
      const previous = id
        ? entries.find((entry) => entry.id === id)
        : undefined;
      if ((id && !previous) || (!id && entries.length >= 32)) return entries;
      saved = {
        id: previous?.id ?? randomUUID(),
        label: label.trim(),
        provider: provider as LibraryProvider,
        category: category as LibraryCategory,
        address,
        username: username?.trim() || undefined,
        apiKey:
          apiKey ??
          (previous?.provider === provider && previous?.address === address
            ? previous?.apiKey
            : undefined),
      };
      return [...entries.filter((entry) => entry.id !== saved?.id), saved];
    });
    if (!saved)
      return res.status(id ? 404 : 409).json({
        message:
          'The library source no longer exists or the source limit was reached.',
      });
    return res.json(publicSource(saved));
  })
);

librarySources.delete(
  '/settings/:id',
  authorizedMutation(Permission.ADMIN, async (req, res) => {
    await getSettings().persistSection('librarySources', (existing) =>
      (existing ?? []).filter(({ id }) => id !== req.params.id)
    );
    return res.sendStatus(204);
  })
);

librarySources.get('/:id/items', async (req, res) => {
  const source = sources().find(({ id }) => id === req.params.id);
  if (
    !source ||
    isContentRestricted(req.user) ||
    !isUserMediaCategoryEnabled(req.user, source.category)
  )
    return res.sendStatus(404);
  const page = Number(req.query.page ?? 0);
  const query = req.query.query ?? '';
  if (
    !Number.isSafeInteger(page) ||
    page < 0 ||
    page > 1000 ||
    typeof query !== 'string' ||
    query.length > 160
  )
    return res.sendStatus(400);
  try {
    return res.json(await readLibrarySource(source, page, query.trim()));
  } catch {
    return res
      .status(502)
      .json({ message: 'The configured library source could not be read.' });
  }
});

export default librarySources;
