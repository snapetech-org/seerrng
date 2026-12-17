import ExternalAPI from '@server/api/externalapi';
import { normalizeValidIsbn } from '@server/lib/isbn';
import { normalizeMagazineTitle } from '@server/lib/magazineIdentity';
import type {
  LazyLibrarianSettings,
  ReadarrSettings,
} from '@server/lib/settings';
import type { BookServiceFormat } from '@server/utils/readarrService';
import {
  MAX_SAFE_REMOTE_IMAGE_BYTES,
  normalizeSafeRasterImage,
  type SafeRemoteImage,
} from '@server/utils/safeRemoteImage';
import { buildServiceUrl } from '@server/utils/serviceUrl';
import type { AxiosRequestConfig } from 'axios';

export interface LazyLibrarianMagazine {
  title: string;
  status?: string;
  issueStatus?: string;
  issueDate?: string;
  lastAcquired?: string;
  latestCover?: string;
}

export interface LazyLibrarianIssue {
  issueId?: string;
  title: string;
  issueDate?: string;
  issueFile?: string;
  cover?: string;
  issueNumber?: string;
}

export interface LazyLibrarianMagazineDetail {
  magazine?: LazyLibrarianMagazine;
  issues: LazyLibrarianIssue[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const readString = (
  record: Record<string, unknown>,
  ...keys: string[]
): string | undefined => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) {
      return value.slice(0, 2048);
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
  }
  return undefined;
};

const sanitizeMagazine = (
  value: unknown
): LazyLibrarianMagazine | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const title = readString(value, 'Title', 'title');
  if (!title) {
    return undefined;
  }
  return {
    title,
    status: readString(value, 'Status', 'status'),
    issueStatus: readString(value, 'IssueStatus', 'issueStatus'),
    issueDate: readString(value, 'IssueDate', 'issueDate'),
    lastAcquired: readString(value, 'LastAcquired', 'lastAcquired'),
    latestCover: readString(value, 'LatestCover', 'latestCover'),
  };
};

const sanitizeIssue = (value: unknown): LazyLibrarianIssue | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }
  const title = readString(value, 'Title', 'title');
  if (!title) {
    return undefined;
  }
  return {
    issueId: readString(value, 'IssueID', 'IssueId', 'id'),
    title,
    issueDate: readString(value, 'IssueDate', 'issueDate'),
    issueFile:
      typeof (value.IssueFile ?? value.issueFile) === 'string'
        ? readString(value, 'IssueFile', 'issueFile')
        : undefined,
    cover: readString(value, 'Cover', 'cover'),
    issueNumber: readString(value, 'IssueNum', 'IssueNumber', 'issueNumber'),
  };
};

const assertApiResponse = (response: unknown, command: string): unknown => {
  if (isRecord(response) && response.Success === false) {
    const error = isRecord(response.Error)
      ? readString(response.Error, 'Message', 'message')
      : undefined;
    throw new Error(
      `LazyLibrarian command "${command}" failed${error ? `: ${error}` : '.'}`
    );
  }

  if (
    typeof response === 'string' &&
    /^(error|invalid api key|unknown api command|missing parameter|no search methods set)/i.test(
      response.trim()
    )
  ) {
    throw new Error(`LazyLibrarian command "${command}" failed: ${response}`);
  }
  if (isRecord(response) && response.Success === true && 'Data' in response) {
    return response.Data;
  }
  return response;
};

export interface LazyBook {
  id: string;
  title: string;
  author?: string;
  isbn?: string;
  ebook: string;
  audiobook: string;
}

const parseBooks = (response: unknown): LazyBook[] => {
  if (!Array.isArray(response))
    throw new Error('Invalid LazyLibrarian book response.');
  return response.flatMap((row): LazyBook[] => {
    if (!isRecord(row)) throw new Error('Invalid LazyLibrarian book record.');
    const id = readString(row, 'BookID', 'bookid');
    const title = readString(row, 'BookName', 'bookname');
    if (!id || !title || !/^[\w:-]{1,200}$/.test(id)) return [];
    return [
      {
        id,
        title,
        author: readString(row, 'AuthorName', 'authorname'),
        isbn: normalizeValidIsbn(readString(row, 'BookIsbn', 'bookisbn')),
        ebook: readString(row, 'Status', 'status')?.trim().toLowerCase() ?? '',
        // The Open Library adapter inserts an empty AudioStatus on addBook.
        // It can be queued, unlike a response that omits the field entirely.
        audiobook:
          row.AudioStatus === '' || row.audiostatus === ''
            ? 'skipped'
            : (readString(row, 'AudioStatus', 'audiostatus')
                ?.trim()
                .toLowerCase() ?? ''),
      },
    ];
  });
};

const identity = (value?: string) =>
  value?.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

interface BookLookup {
  title?: string;
  author?: string;
  isbn?: string;
}

const matchBook = (books: LazyBook[], lookup: BookLookup) => {
  const matches = books.filter((book) =>
    lookup.isbn
      ? book.isbn === lookup.isbn
      : !!lookup.author &&
        identity(book.title) === identity(lookup.title) &&
        identity(book.author) === identity(lookup.author)
  );
  if (new Set(matches.map((book) => book.id)).size > 1)
    throw new Error('Multiple LazyLibrarian matches. Select a specific ISBN.');
  return matches[0];
};

export const hasLazyBookFile = (status: string) =>
  status === 'open' || status === 'have';

class LazyLibrarianAPI extends ExternalAPI {
  static buildUrl(
    settings: Pick<
      LazyLibrarianSettings,
      'useSsl' | 'hostname' | 'port' | 'baseUrl'
    >,
    path?: string
  ): string {
    return buildServiceUrl({
      useSsl: settings.useSsl,
      hostname: settings.hostname,
      port: settings.port,
      urlBase: settings.baseUrl,
      path,
    });
  }

  private readonly serviceUrl: string;
  private readonly apiKey: string;

  constructor({ url, apiKey }: { url: string; apiKey: string }) {
    super(url, {}, { allowPrivateAddresses: true });
    this.serviceUrl = url;
    this.apiKey = apiKey;
  }

  private async runCommand<T>(
    command: string,
    params: Record<string, string | number | boolean> = {},
    ttl = 0,
    requestConfig: Pick<AxiosRequestConfig, 'signal'> = {}
  ): Promise<T> {
    const response = await this.get<unknown>(
      '/api',
      {
        ...requestConfig,
        params: {
          apikey: this.apiKey,
          cmd: command,
          ...params,
        },
      },
      ttl
    );
    return assertApiResponse(response, command) as T;
  }

  static forBooks(
    settings: Pick<
      ReadarrSettings,
      'apiKey' | 'hostname' | 'port' | 'baseUrl' | 'useSsl'
    >
  ) {
    return new LazyLibrarianAPI({
      url: this.buildUrl(settings),
      apiKey: settings.apiKey,
    });
  }

  // LazyLibrarian lists only commands the supplied key can execute.
  public async canRequestBooks(): Promise<boolean> {
    const help = await this.runCommand<unknown>('help');
    return (
      typeof help === 'string' &&
      ['findBook', 'addBook', 'queueBook', 'searchBook'].every((command) =>
        help.includes('<td>' + command + '</td>')
      )
    );
  }

  public async getBooks(limit?: number): Promise<LazyBook[]> {
    const rows = await this.runCommand<unknown>(
      'getAllBooks',
      limit ? { limit } : {}
    );
    const books = parseBooks(rows);
    // An incomplete snapshot must never withdraw existing file evidence.
    if (
      !Array.isArray(rows) ||
      books.length !== rows.length ||
      books.some((book) => !book.ebook && !book.audiobook)
    )
      throw new Error('Invalid LazyLibrarian book record.');
    return books;
  }

  public async requestBook(
    lookup: BookLookup,
    format: BookServiceFormat
  ): Promise<LazyBook> {
    const name = lookup.isbn || (lookup.title && lookup.author && lookup.title);
    if (!name)
      throw new Error('LazyLibrarian needs an ISBN or a title and author.');
    const library = await this.getBooks();
    let book = matchBook(library, lookup);
    if (!book) {
      const result = matchBook(
        parseBooks(await this.runCommand('findBook', { name })),
        lookup
      );
      if (!result) throw new Error('No matching LazyLibrarian book found.');
      if (library.some((existing) => existing.id === result.id))
        throw new Error('LazyLibrarian returned a conflicting book identity.');
      // Providers return different add responses. Verify the actual stored identity.
      await this.runCommand('addBook', { id: result.id, wait: 1 });
      book = matchBook(await this.getBooks(), lookup);
      if (!book || book.id !== result.id)
        throw new Error('LazyLibrarian could not confirm the added book.');
    }
    const status = book[format];
    if (hasLazyBookFile(status) || ['snatched', 'processing'].includes(status))
      return book;
    if (!status) throw new Error('Missing LazyLibrarian format status.');
    const params = {
      id: book.id,
      type: format === 'ebook' ? 'eBook' : 'AudioBook',
    };
    if (
      status !== 'wanted' &&
      (await this.runCommand('queueBook', params)) !== 'OK'
    )
      throw new Error('LazyLibrarian did not queue the book.');
    if ((await this.runCommand('searchBook', params)) !== 'OK')
      throw new Error('LazyLibrarian did not accept the search.');
    return book;
  }

  public async getVersion(): Promise<string> {
    const response = await this.runCommand<unknown>('getVersion');
    if (typeof response === 'string') {
      return response.slice(0, 128);
    }
    if (isRecord(response)) {
      return (
        readString(response, 'current_version', 'currentVersion', 'version') ??
        'Connected'
      );
    }
    return 'Connected';
  }

  public async getMagazines(
    signal?: AbortSignal
  ): Promise<LazyLibrarianMagazine[]> {
    const response = await this.runCommand<unknown>('getMagazines', {}, 60, {
      signal,
    });
    return Array.isArray(response)
      ? response
          .map(sanitizeMagazine)
          .filter((magazine): magazine is LazyLibrarianMagazine => !!magazine)
      : [];
  }

  public async getIssues(
    title: string,
    signal?: AbortSignal,
    ttl = 0,
    options: { strict?: boolean } = {}
  ): Promise<LazyLibrarianMagazineDetail> {
    const response = await this.runCommand<unknown>(
      'getIssues',
      {
        name: title,
      },
      ttl,
      { signal }
    );
    if (options.strict) {
      const valid =
        isRecord(response) &&
        Array.isArray(response.issues) &&
        response.issues.length <= 10_000 &&
        response.issues.every(
          (issue) =>
            isRecord(issue) &&
            !!sanitizeIssue(issue) &&
            ((issue.IssueFile ?? issue.issueFile) == null ||
              typeof (issue.IssueFile ?? issue.issueFile) === 'string')
        );
      if (!valid)
        throw new Error(
          'LazyLibrarian returned an invalid issue inventory; file absence could not be verified.'
        );
    }
    if (!isRecord(response)) {
      return { issues: [] };
    }
    const magazineValue = Array.isArray(response.magazine)
      ? response.magazine[0]
      : response.magazine;
    const magazine = sanitizeMagazine(magazineValue);
    if (
      options.strict &&
      magazineValue != null &&
      (!magazine ||
        normalizeMagazineTitle(magazine.title) !==
          normalizeMagazineTitle(title))
    ) {
      throw new Error(
        'LazyLibrarian returned a different magazine; file absence could not be verified.'
      );
    }
    return {
      magazine,
      issues: Array.isArray(response.issues)
        ? response.issues
            .slice(0, 10_000)
            .map(sanitizeIssue)
            .filter((issue): issue is LazyLibrarianIssue => !!issue)
        : [],
    };
  }

  public async addMagazine(title: string): Promise<void> {
    await this.runCommand<unknown>('addMagazine', { name: title });
  }

  public async removeMagazine(title: string): Promise<void> {
    await this.runCommand<unknown>('removeMagazine', { name: title });
  }

  public async searchMagazine(title: string): Promise<void> {
    // LazyLibrarian accepts an optional title and scopes the search to that
    // magazine when it is already in its database.
    await this.runCommand<unknown>('forceMagSearch', { title });
  }

  public async scanMagazine(title?: string): Promise<void> {
    await this.runCommand<unknown>('forceMagazineScan', title ? { title } : {});
  }

  public async getMagazineCover(coverId: string): Promise<SafeRemoteImage> {
    if (!/^(?:[a-f\d]{32}|[a-f\d]{40})$/i.test(coverId)) {
      throw new Error('Magazine cover ID is invalid.');
    }

    const coverUrl = new URL(this.serviceUrl);
    coverUrl.pathname = `${coverUrl.pathname.replace(/\/+$/, '')}/cache/magazine/${coverId.toLowerCase()}.jpg`;
    coverUrl.search = '';
    coverUrl.hash = '';

    const response = await this.axios.get<ArrayBuffer>(coverUrl.href, {
      responseType: 'arraybuffer',
      maxContentLength: MAX_SAFE_REMOTE_IMAGE_BYTES,
      maxBodyLength: MAX_SAFE_REMOTE_IMAGE_BYTES,
      headers: { Accept: 'image/*' },
    });

    return normalizeSafeRasterImage(
      response.data,
      response.headers['content-type']
    );
  }
}

export default LazyLibrarianAPI;
