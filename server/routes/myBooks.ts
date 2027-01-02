import AudiobookshelfAPI, {
  type AudiobookshelfLibraryItem,
} from '@server/api/audiobookshelf';
import BinderyAPI from '@server/api/bindery';
import BookOrbitAPI from '@server/api/bookorbit';
import LazyLibrarianAPI, { hasLazyBookFile } from '@server/api/lazylibrarian';
import ReadarrAPI, { type ReadarrBook } from '@server/api/servarr/readarr';
import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaIdentifierProvider } from '@server/entity/MediaIdentifier';
import { User } from '@server/entity/User';
import { UserSettings } from '@server/entity/UserSettings';
import {
  getSettings,
  type AudiobookshelfSettings,
  type ReadarrSettings,
} from '@server/lib/settings';
import { isUserMediaCategoryEnabled } from '@server/lib/userMediaCategories';
import logger from '@server/logger';
import { isAuthenticated } from '@server/middleware/auth';
import { parseAuthorName } from '@server/utils/bookshelfLookup';
import {
  getReadarrServiceFormats,
  isReadarrBackend,
} from '@server/utils/readarrService';
import axios from 'axios';
import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { In } from 'typeorm';

const myBooks = Router();
const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9_-]{1,128}$/i.test(value);
const validSourceId = (value: unknown): value is string =>
  value === 'auto' ||
  value === 'audiobookshelf' ||
  (typeof value === 'string' && /^service:(?:0|[1-9]\d{0,9})$/.test(value));
const pageSize = 48;
type BookFormat = 'ebook' | 'audiobook';
interface MyBooksSource {
  id: string;
  name: string;
  formats: BookFormat[];
  isDefault: boolean;
  connected: boolean;
  service?: ReadarrSettings;
}
interface PersonalBook {
  id: string;
  sourceId: string;
  title: string;
  author: string;
  audio: boolean;
  ebook: boolean;
  catalogId?: string;
  cover?: string;
  url?: string;
}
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

const configuredSources = (req: Request): MyBooksSource[] => {
  const settings = getSettings();
  const sources: MyBooksSource[] = settings.readarr.map((service) => ({
    id: `service:${service.id}`,
    name: service.name,
    formats: getReadarrServiceFormats(service),
    isDefault: service.isDefault,
    connected: true,
    service,
  }));
  if (settings.audiobookshelf) {
    sources.push({
      id: 'audiobookshelf',
      name: settings.audiobookshelf.name || 'Audiobookshelf',
      formats: ['ebook', 'audiobook'],
      isDefault: false,
      connected: !!current(req),
    });
  }
  return sources;
};

const chooseSource = (
  sources: MyBooksSource[],
  preferredId: string,
  format: BookFormat
): MyBooksSource | undefined => {
  const preferred = sources.find((source) => source.id === preferredId);
  const canServe = (source: MyBooksSource) =>
    source.formats.includes(format) &&
    (source.id !== 'audiobookshelf' || source.connected);
  if (preferred && canServe(preferred)) return preferred;
  return (
    sources.find((source) => source.isDefault && canServe(source)) ??
    sources.find(canServe)
  );
};

const defaultSourceId = (sources: MyBooksSource[]): string | undefined =>
  sources.find((source) => source.isDefault)?.id ?? sources[0]?.id;

const readarrApi = (service: ReadarrSettings) =>
  new ReadarrAPI({
    apiKey: service.apiKey,
    url: ReadarrAPI.buildUrl(service, '/api/v1'),
    mediaType: service.serviceType === 'audiobook' ? 'audiobook' : 'ebook',
  });

const readarrItem = (
  book: ReadarrBook,
  sourceId: string,
  format: BookFormat
): PersonalBook => ({
  id: String(book.id),
  sourceId,
  title: book.title,
  // authorTitle is a sort key: the author as "last, first", then the title.
  author: book.author?.authorName?.trim() || parseAuthorName(book) || '',
  audio: format === 'audiobook',
  ebook: format === 'ebook',
  catalogId: book.editions?.find((edition) => edition.isbn13)?.isbn13,
  cover: `/api/v1/my-books/sources/${sourceId}/items/${book.id}/cover`,
});

const serviceItems = async (
  source: MyBooksSource,
  format: BookFormat
): Promise<PersonalBook[]> => {
  const service = source.service;
  if (!service) return [];
  if (service.backend === 'bookorbit') {
    const books = await new BookOrbitAPI(service).getImportedBooks(format);
    return books.map((book) => ({
      id: String(book.id),
      sourceId: source.id,
      title: book.title,
      author: book.authors.join(', '),
      audio: format === 'audiobook',
      ebook: format === 'ebook',
      catalogId: book.isbn13 ?? undefined,
    }));
  }
  if (service.backend === 'bindery') {
    const books = await new BinderyAPI(service).getImportedBooks(format);
    return books.map((book) => ({
      id: String(book.id),
      sourceId: source.id,
      title: book.title,
      author: book.authorName ?? book.author?.name ?? '',
      audio: format === 'audiobook',
      ebook: format === 'ebook',
      catalogId: book.isbns?.[0] ?? book.isbn,
    }));
  }
  if (service.backend === 'lazylibrarian') {
    const books = await LazyLibrarianAPI.forBooks(service).getBooks();
    return books
      .filter((book) => hasLazyBookFile(book[format]))
      .map((book) => ({
        id: book.id,
        sourceId: source.id,
        title: book.title,
        author: book.author ?? '',
        audio: format === 'audiobook',
        ebook: format === 'ebook',
        catalogId: book.isbn,
      }));
  }

  const books = await readarrApi(service).getBooks({
    includeUnmonitored: false,
  });
  return books
    .filter((book) => {
      const fileCount =
        (format === 'ebook'
          ? book.statistics?.ebookFileCount
          : book.statistics?.audiobookFileCount) ??
        book.statistics?.bookFileCount;
      return !!book.foreignBookId && (fileCount == null || fileCount > 0);
    })
    .map((book) => readarrItem(book, source.id, format));
};

const serviceItemsPage = async (
  source: MyBooksSource,
  format: BookFormat,
  page: number
): Promise<{ items: PersonalBook[]; hasMore: boolean }> => {
  const service = source.service;
  if (!service) return { items: [], hasMore: false };
  const offset = page * pageSize;
  if (service.backend === 'bookorbit') {
    const response = await new BookOrbitAPI(service).getImportedBooksPage(
      format,
      page,
      pageSize
    );
    return {
      items: response.items.map((book) => ({
        id: String(book.id),
        sourceId: source.id,
        title: book.title,
        author: book.authors.join(', '),
        audio: format === 'audiobook',
        ebook: format === 'ebook',
        catalogId: book.isbn13 ?? undefined,
      })),
      hasMore: offset + pageSize < response.total,
    };
  }
  if (service.backend === 'bindery') {
    const response = await new BinderyAPI(service).getImportedBooksPage(
      format,
      offset,
      pageSize
    );
    return {
      items: response.items.map((book) => ({
        id: String(book.id),
        sourceId: source.id,
        title: book.title,
        author: book.authorName ?? book.author?.name ?? '',
        audio: format === 'audiobook',
        ebook: format === 'ebook',
        catalogId: book.isbns?.[0] ?? book.isbn,
      })),
      hasMore: offset + response.items.length < response.total,
    };
  }
  if (service.backend !== 'lazylibrarian') {
    const response = await readarrApi(service).getBooksPage(offset, pageSize);
    const items = response.books
      .filter((book) => {
        const fileCount =
          (format === 'ebook'
            ? book.statistics?.ebookFileCount
            : book.statistics?.audiobookFileCount) ??
          book.statistics?.bookFileCount;
        return !!book.foreignBookId && (fileCount == null || fileCount > 0);
      })
      .map((book) => readarrItem(book, source.id, format));
    return {
      items,
      hasMore: offset + response.books.length < response.totalCount,
    };
  }

  const inventory = await serviceItems(source, format);
  return {
    items: inventory.slice(offset, offset + pageSize),
    hasMore: offset + pageSize < inventory.length,
  };
};

const audiobookShelfItems = async (
  req: Request,
  source: AudiobookshelfSettings,
  libraryId: string,
  format: BookFormat,
  page: number,
  query: string
): Promise<{ items: PersonalBook[]; hasMore: boolean }> => {
  const api = new AudiobookshelfAPI(source);
  const response = query
    ? await api.searchLibrary(libraryId, query)
    : await api.getLibraryItems(libraryId, page, pageSize);
  const items = response.results
    .filter((item) => item?.mediaType === 'book' && validId(item.id))
    .map((item) => book(item, source))
    .map((item) => ({
      ...item,
      sourceId: 'audiobookshelf',
      audio: item.audio && isUserMediaCategoryEnabled(req.user, 'audiobook'),
      ebook: item.ebook && isUserMediaCategoryEnabled(req.user, 'ebook'),
    }))
    .filter((item) => (format === 'audiobook' ? item.audio : item.ebook))
    .filter((item) =>
      query
        ? `${item.title} ${item.author}`
            .toLocaleLowerCase()
            .includes(query.toLocaleLowerCase())
        : true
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
  return {
    items: visible,
    hasMore:
      page < 1000 &&
      (query
        ? (page + 1) * pageSize < items.length
        : (page + 1) * pageSize < response.total),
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

myBooks.get('/sources', (req, res) => {
  const sources = configuredSources(req);
  const preferred = req.user?.settings?.lumenPreferences?.bookLibrarySource;
  const preferredSourceId =
    typeof preferred === 'string' && sources.some(({ id }) => id === preferred)
      ? preferred
      : 'auto';
  return res.json({
    sources: sources.map((source) => ({
      id: source.id,
      name: source.name,
      formats: source.formats,
      isDefault: source.isDefault,
      connected: source.connected,
    })),
    preferredSourceId,
    defaultSourceId: defaultSourceId(sources),
  });
});

myBooks.put('/source', async (req, res, next) => {
  if (!req.is('application/json')) return res.sendStatus(415);
  const sourceId = req.body?.sourceId;
  if (!validSourceId(sourceId)) return res.sendStatus(400);
  if (
    sourceId !== 'auto' &&
    !configuredSources(req).some((source) => source.id === sourceId)
  )
    return res.sendStatus(400);
  try {
    const user = await getRepository(User).findOne({
      where: { id: req.user!.id },
      relations: { settings: true },
    });
    if (!user) return res.sendStatus(404);
    const settings = user.settings ?? new UserSettings({ user });
    settings.lumenPreferences = {
      ...(settings.lumenPreferences ?? {}),
      bookLibrarySource: sourceId,
    };
    await getRepository(UserSettings).save(settings);
    return res.sendStatus(204);
  } catch (error) {
    return next(error);
  }
});

myBooks.get('/sources/:sourceId/items', async (req, res) => {
  const page = Number(req.query.page ?? 0);
  const format = req.query.format ?? 'all';
  const query = req.query.query ?? '';
  const libraryId = req.query.library;
  if (
    !validSourceId(req.params.sourceId) ||
    !Number.isSafeInteger(page) ||
    page < 0 ||
    page > 1000 ||
    (format !== 'all' && format !== 'ebook' && format !== 'audiobook') ||
    typeof query !== 'string' ||
    query.length > 160 ||
    (libraryId !== undefined && !validId(libraryId))
  )
    return res.sendStatus(400);

  const sources = configuredSources(req);
  const requested = req.params.sourceId;
  if (requested !== 'auto' && !sources.some(({ id }) => id === requested))
    return res.sendStatus(404);
  const preference =
    requested === 'auto'
      ? (req.user?.settings?.lumenPreferences?.bookLibrarySource ?? 'auto')
      : requested;
  const preferredId =
    preference === 'auto' || !sources.some(({ id }) => id === preference)
      ? (defaultSourceId(sources) ?? 'auto')
      : preference;
  const requestedFormats: BookFormat[] =
    format === 'all' ? ['ebook', 'audiobook'] : [format];

  try {
    const resolved = requestedFormats.flatMap((itemFormat) => {
      const source = chooseSource(sources, preferredId, itemFormat);
      return source ? [{ source, format: itemFormat }] : [];
    });
    const resolvedNames = resolved.map(({ source, format: itemFormat }) => ({
      format: itemFormat,
      sourceId: source.id,
      name: source.name,
    }));
    const pages = await Promise.all(
      resolved.map(async ({ source, format: itemFormat }) => {
        if (source.id === 'audiobookshelf') {
          const personalSource = current(req);
          if (!personalSource) throw new Error('Audiobookshelf needs sign-in.');
          if (!libraryId) throw new Error('Select an Audiobookshelf library.');
          const result = await audiobookShelfItems(
            req,
            personalSource,
            libraryId,
            itemFormat,
            page,
            query
          );
          return result;
        }
        const pageResult = query
          ? undefined
          : await serviceItemsPage(source, itemFormat, page);
        const rawItems = query
          ? await serviceItems(source, itemFormat)
          : (pageResult?.items ?? []);
        const inventory = rawItems
          .filter((item) =>
            itemFormat === 'audiobook' ? item.audio : item.ebook
          )
          .filter(() =>
            isUserMediaCategoryEnabled(
              req.user,
              itemFormat === 'audiobook' ? 'audiobook' : 'ebook'
            )
          )
          .filter((item) =>
            query
              ? `${item.title} ${item.author}`
                  .toLocaleLowerCase()
                  .includes(query.toLocaleLowerCase())
              : true
          )
          .sort((a, b) => a.title.localeCompare(b.title));
        const items = query
          ? inventory.slice(page * pageSize, (page + 1) * pageSize)
          : inventory;
        return {
          items,
          hasMore: query
            ? (page + 1) * pageSize < inventory.length
            : (pageResult?.hasMore ?? false),
        };
      })
    );
    const merged = new Map<string, PersonalBook>();
    for (const item of pages.flatMap((result) => result.items)) {
      const key = `${item.sourceId}:${item.id}`;
      const previous = merged.get(key);
      merged.set(
        key,
        previous
          ? {
              ...previous,
              ...item,
              audio: previous.audio || item.audio,
              ebook: previous.ebook || item.ebook,
            }
          : item
      );
    }
    return res.json({
      items: [...merged.values()],
      hasMore: page < 1000 && pages.some(({ hasMore }) => hasMore),
      resolvedSources: resolvedNames,
    });
  } catch (error) {
    if (current(req) === undefined && preference === 'audiobookshelf')
      return res.status(401).json({ message: 'Connect to Audiobookshelf.' });
    if (
      error instanceof Error &&
      error.message === 'Select an Audiobookshelf library.'
    )
      return res.status(400).json({ message: error.message });
    return res.status(502).json({
      message: 'The selected book library could not complete this request.',
    });
  }
});

myBooks.get('/sources/:sourceId/items/:bookId/cover', async (req, res) => {
  const bookId = Number(req.params.bookId);
  if (
    !validSourceId(req.params.sourceId) ||
    !Number.isSafeInteger(bookId) ||
    bookId < 1
  )
    return res.sendStatus(400);
  const source = configuredSources(req).find(
    ({ id }) => id === req.params.sourceId
  );
  if (
    !source?.service ||
    !isReadarrBackend(source.service) ||
    !source.formats.some((format) =>
      isUserMediaCategoryEnabled(req.user, format)
    )
  )
    return res.sendStatus(404);
  try {
    const cover = await readarrApi(source.service).getBookCover(bookId);
    return res
      .set('Cache-Control', 'private, max-age=3600')
      .set('X-Content-Type-Options', 'nosniff')
      .type(cover.contentType)
      .send(cover.imageBuffer);
  } catch (error) {
    logger.debug('No cover for a book in My Books', {
      label: 'My Books',
      sourceId: source.id,
      bookId,
      errorMessage: error instanceof Error ? error.message : 'Unknown error',
    });
    return res.sendStatus(404);
  }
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
