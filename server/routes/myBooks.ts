import AudiobookshelfAPI, {
  type AudiobookshelfLibraryItem,
} from '@server/api/audiobookshelf';
import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaIdentifierProvider } from '@server/entity/MediaIdentifier';
import { getSettings, type AudiobookshelfSettings } from '@server/lib/settings';
import { isUserMediaCategoryEnabled } from '@server/lib/userMediaCategories';
import { isAuthenticated } from '@server/middleware/auth';
import axios from 'axios';
import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { In } from 'typeorm';

const myBooks = Router();
const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9_-]{1,128}$/i.test(value);
const pageSize = 48;
const endpoint = (source: AudiobookshelfSettings) =>
  JSON.stringify([source.useSsl, source.hostname, source.port, source.baseUrl]);

const current = (req: Request) => {
  const source = getSettings().audiobookshelf;
  const connection = req.session?.audiobookshelfLibrary;
  if (!source || !connection || connection.endpoint !== endpoint(source))
    return undefined;
  // Only the member's session token may access the personal library.
  return { ...source, apiKey: connection.token };
};

const libraryError = (error: unknown) => {
  const upstream = axios.isAxiosError(error)
    ? error.response?.status
    : undefined;
  if (upstream === 401)
    return { status: 401, message: 'Connect to Audiobookshelf again.' };
  if (upstream === 403 || upstream === 404)
    return { status: 404, message: 'Audiobookshelf content is unavailable.' };
  return {
    status: 502,
    message: 'Audiobookshelf could not complete this request.',
  };
};

const book = (
  item: AudiobookshelfLibraryItem,
  source: AudiobookshelfSettings
) => ({
  id: item.id,
  title: item.media?.metadata?.title?.trim() || '',
  author: item.media?.metadata?.authorName?.trim() || '',
  audio: Boolean(
    item.media?.numAudioFiles ||
    item.media?.numTracks ||
    item.media?.audioFiles?.length
  ),
  ebook: Boolean(item.media?.ebookFile),
  catalogId: undefined as string | undefined,
  cover: item.media?.coverPath
    ? `/api/v1/my-books/items/${item.id}/cover`
    : undefined,
  url: AudiobookshelfAPI.buildItemUrl(source, item.id),
});

myBooks.use(isAuthenticated(), (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  if (req.session?.userId !== req.user?.id) {
    return res.status(403).json({ message: 'A browser session is required.' });
  }
  next();
});

myBooks.get('/connection', (req, res) => {
  res.json({
    configured: !!getSettings().audiobookshelf,
    connected: !!current(req),
  });
});

myBooks.post(
  '/connection',
  rateLimit({
    windowMs: 5 * 60_000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => `my-books:${req.user?.id}`,
  }),
  async (req, res) => {
    if (!req.is('application/json')) return res.sendStatus(415);
    const source = getSettings().audiobookshelf;
    if (!source) return res.sendStatus(404);
    const { username, password } = req.body ?? {};
    if (
      typeof username !== 'string' ||
      !username.trim() ||
      username.length > 256 ||
      typeof password !== 'string' ||
      !password ||
      password.length > 1024
    )
      return res
        .status(400)
        .json({ message: 'Enter your Audiobookshelf username and password.' });
    try {
      const token = await new AudiobookshelfAPI({
        ...source,
        apiKey: '',
      }).signIn(username.trim(), password);
      // Confirm the returned credential is usable before replacing a working connection.
      await new AudiobookshelfAPI({ ...source, apiKey: token }).getLibraries();
      req.session.audiobookshelfLibrary = { endpoint: endpoint(source), token };
      return res.sendStatus(204);
    } catch (error) {
      const status = axios.isAxiosError(error)
        ? error.response?.status
        : undefined;
      if (status === 401 || status === 403)
        return res
          .status(401)
          .json({ message: 'Audiobookshelf declined this sign-in.' });
      return res
        .status(502)
        .json({ message: 'Audiobookshelf could not complete sign-in.' });
    }
  }
);

myBooks.delete('/connection', (req, res) => {
  delete req.session.audiobookshelfLibrary;
  return res.sendStatus(204);
});

myBooks.get('/libraries', async (req, res, next) => {
  const source = current(req);
  if (!source) return res.sendStatus(401);
  try {
    const libraries = await new AudiobookshelfAPI(source).getLibraries();
    return res.json(
      libraries
        .filter(
          (library) => library?.mediaType === 'book' && validId(library.id)
        )
        .map(({ id, name }) => ({ id, name }))
    );
  } catch (error) {
    return next(libraryError(error));
  }
});

const bookFormats = (req: Request, item: ReturnType<typeof book>) => ({
  audio: item.audio && isUserMediaCategoryEnabled(req.user, 'audiobook'),
  ebook: item.ebook && isUserMediaCategoryEnabled(req.user, 'ebook'),
});

myBooks.get('/libraries/:id/items', async (req, res, next) => {
  const source = current(req);
  if (!source) return res.sendStatus(401);
  const page = Number(req.query.page ?? 0);
  const format = req.query.format ?? 'all';
  const query = req.query.query ?? '';
  if (
    !validId(req.params.id) ||
    !Number.isSafeInteger(page) ||
    page < 0 ||
    page > 1000 ||
    (format !== 'all' && format !== 'ebook' && format !== 'audiobook') ||
    typeof query !== 'string' ||
    query.length > 160
  )
    return res.sendStatus(400);
  try {
    const api = new AudiobookshelfAPI(source);
    const response = query
      ? await api.searchLibrary(req.params.id, query)
      : await api.getLibraryItems(req.params.id, page, pageSize);
    const items = response.results
      .filter((item) => item?.mediaType === 'book' && validId(item.id))
      .map((item) => book(item, source))
      .map((item) => ({ ...item, ...bookFormats(req, item) }))
      .filter(({ audio, ebook }) =>
        format === 'all'
          ? audio || ebook
          : format === 'audiobook'
            ? audio
            : ebook
      );
    const visible = query
      ? items.slice(page * pageSize, (page + 1) * pageSize)
      : items;
    if (visible.length) {
      const catalog = await getRepository(Media).find({
        where: {
          mediaType: MediaType.BOOK,
          audiobookLibraryServiceId: source.id,
          audiobookLibraryItemId: In(visible.map(({ id }) => id)),
        },
        relations: { identifiers: true },
      });
      for (const item of visible) {
        const matches = catalog.filter(
          (media) => media.audiobookLibraryItemId === item.id
        );
        if (matches.length === 1) {
          item.catalogId = matches[0].identifiers.find(
            ({ provider }) => provider === MediaIdentifierProvider.ISBN
          )?.value;
        }
      }
    }

    return res.json({
      items: visible,
      hasMore:
        page < 1000 &&
        (page + 1) * pageSize < (query ? items.length : response.total),
    });
  } catch (error) {
    return next(libraryError(error));
  }
});

myBooks.get('/items/:id/cover', async (req, res, next) => {
  const source = current(req);
  if (!source) return res.sendStatus(401);
  if (!validId(req.params.id)) return res.sendStatus(400);
  try {
    const api = new AudiobookshelfAPI(source);
    const item = await api.getLibraryItem(req.params.id);
    if (item?.id !== req.params.id || item.mediaType !== 'book')
      return res.sendStatus(404);
    const formats = bookFormats(req, book(item, source));
    if (!formats.audio && !formats.ebook) return res.sendStatus(404);
    const cover = await api.getLibraryCover(item.id);
    const mime = cover.headers['content-type'];
    if (
      typeof mime !== 'string' ||
      !/^image\/(?:jpeg|png|webp|gif|avif)$/i.test(mime)
    )
      return res.sendStatus(404);
    return res
      .set('X-Content-Type-Options', 'nosniff')
      .type(mime)
      .send(Buffer.from(cover.data));
  } catch (error) {
    return next(libraryError(error));
  }
});

export default myBooks;
