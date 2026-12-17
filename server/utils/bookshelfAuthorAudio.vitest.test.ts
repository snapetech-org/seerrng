import ReadarrAPI from '@server/api/servarr/readarr';
import { getSettings, type ReadarrSettings } from '@server/lib/settings';
import { afterEach, expect, it, vi } from 'vitest';
import {
  getBookshelfAuthorDetails,
  getBookshelfBookDetails,
  makeBookshelfAuthorId,
  makeBookshelfBookId,
  mapBookshelfBook,
} from './bookshelfCatalog';
const server = {
  id: 823,
  hostname: 'books.local',
  port: 8787,
  useSsl: false,
  apiKey: 'fixture',
  serviceType: 'ebook',
} as ReadarrSettings;
const audio = { ...server, id: 824, serviceType: 'audiobook' as const };
const work = { foreignBookId: 'hc:9001', title: 'Volume One' };
const author = {
  authorName: 'Jane Writer',
  foreignAuthorId: 'hc:123',
  overview: 'The biography',
  links: [
    { name: 'Hardcover', url: 'https://hardcover.app/authors/jane' },
    { name: 'Bad', url: 'javascript:alert(1)' },
  ],
};
const id = makeBookshelfAuthorId(
  server.id,
  author.foreignAuthorId,
  author.authorName
);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('maps Chaptarr minutes, time spans and narrator aliases', () => {
  expect(
    mapBookshelfBook(
      {
        ...work,
        narrators: [],
        narratorNames: [' A ', 'A'],
        durationMinutes: 1210,
      },
      0
    )
  ).toMatchObject({ narrators: ['A'], audiobookDuration: 72600 });
  expect(
    mapBookshelfBook(
      { ...work, duration: '1.02:10:00', availableNarrators: ['B'] },
      0
    )
  ).toMatchObject({ narrators: ['B'], audiobookDuration: 94200 });
  expect(
    mapBookshelfBook({ ...work, duration: '20:10:00' }, 0).audiobookDuration
  ).toBe(72600);
  expect(
    mapBookshelfBook({ ...work, duration: '01:90:00' }, 0).audiobookDuration
  ).toBeUndefined();
});
it('prefers monitored narration but falls back to unmonitored recordings', () => {
  const edition = {
    title: 'Audio',
    foreignEditionId: 'e1',
    monitored: false,
    narratorNames: ['Reader'],
    durationMinutes: 60,
  };
  expect(mapBookshelfBook({ ...work, editions: [edition] }, 0)).toMatchObject({
    narrators: ['Reader'],
    audiobookDuration: 3600,
  });
  expect(
    mapBookshelfBook(
      {
        ...work,
        editions: [
          edition,
          {
            ...edition,
            monitored: true,
            narrators: ['Selected'],
            durationSeconds: 7200,
          },
        ],
      },
      0
    )
  ).toMatchObject({ narrators: ['Selected'], audiobookDuration: 7200 });
});
it('fills missing audio from the same work on the audio server', async () => {
  const primary = {
    ...work,
    remoteCover: 'https://example.org/book.jpg',
    overview: 'Story',
  };
  vi.spyOn(ReadarrAPI.prototype, 'lookupBookByProviderIdentity')
    .mockResolvedValueOnce(primary)
    .mockResolvedValueOnce({
      ...work,
      narratorNames: ['Reader'],
      durationMinutes: 123,
    });
  const details = await getBookshelfBookDetails(
    [server, audio],
    makeBookshelfBookId(server.id, work.foreignBookId)
  );
  expect(details).toMatchObject({
    id: makeBookshelfBookId(server.id, work.foreignBookId),
    narrators: ['Reader'],
    audiobookDuration: 7380,
  });
});
it('uses exact author identity, safe links and matching sibling audio without namesake works', async () => {
  const lookup = vi
    .spyOn(ReadarrAPI.prototype, 'lookupAuthor')
    .mockResolvedValue([author]);
  vi.spyOn(ReadarrAPI.prototype, 'lookupBook')
    .mockResolvedValueOnce([
      { ...work, author },
      {
        ...work,
        foreignBookId: 'hc:9002',
        author: { ...author, foreignAuthorId: 'hc:999' },
      },
    ])
    .mockResolvedValueOnce([{ ...work, author, durationMinutes: 88 }]);
  const result = await getBookshelfAuthorDetails([server, audio], id);
  expect(lookup).toHaveBeenCalledWith('hc:123');
  expect(result).toMatchObject({
    biography: author.overview,
    links: [author.links[0]],
    works: [{ title: 'Volume One', audiobookDuration: 5280 }],
  });
});
it('loads more than a keyword page using a stable Hardcover author ID and offset', async () => {
  const metadata = getSettings().metadataSettings;
  const original = metadata.hardcoverToken;
  try {
    metadata.hardcoverToken = 'fixture';
    vi.spyOn(ReadarrAPI.prototype, 'lookupAuthor').mockResolvedValue([author]);
    vi.spyOn(ReadarrAPI.prototype, 'lookupBook').mockResolvedValue([]);
    const fetcher = vi.fn(async (_url: string, options: RequestInit) => {
      const body = JSON.parse(String(options.body));
      expect(body.variables.authorId).toBe(123);
      const { limit, offset } = body.variables;
      return Response.json({
        data: {
          books: Array.from(
            { length: Math.min(limit, 105 - offset) },
            (_, i) => ({
              id: offset + i + 1,
              title: 'Book ' + (offset + i + 1),
            })
          ),
        },
      });
    });
    vi.stubGlobal('fetch', fetcher);
    const result = await getBookshelfAuthorDetails([server], id, 20, 100);
    expect(result?.works.map((item) => item.title)).toEqual([
      'Book 101',
      'Book 102',
      'Book 103',
      'Book 104',
      'Book 105',
    ]);
    expect(result?.pagination.totalItems).toBe(105);
  } finally {
    metadata.hardcoverToken = original;
  }
});
