import AudiobookshelfAPI from '@server/api/audiobookshelf';
import BinderyAPI from '@server/api/bindery';
import BookOrbitAPI from '@server/api/bookorbit';
import LazyLibrarianAPI from '@server/api/lazylibrarian';
import ReadarrAPI from '@server/api/servarr/readarr';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import { getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import type { SessionData } from 'express-session';
import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, mock, test } from 'node:test';
import request from 'supertest';
import myBooks from './myBooks';

setupTestDb();
const settings = getSettings();
const original = settings.audiobookshelf;
const originalReadarr = settings.readarr;
const sessions = new Map<string, Partial<SessionData>>();
const app = express();
app.use(express.json());
// The server refuses routes and parameters missing from the API description.
app.use(
  OpenApiValidator.middleware({
    apiSpec: path.join(process.cwd(), 'seerr-api.yml'),
    validateRequests: true,
    validateSecurity: false,
  })
);
app.use(async (req, _res, next) => {
  req.user = await getRepository(User).findOneOrFail({
    where: { id: 1 },
    relations: { settings: true },
  });
  const key = req.get('X-Test-Browser') ?? 'member-a';
  if (!sessions.has(key)) sessions.set(key, { userId: req.user.id });
  req.session = sessions.get(key) as typeof req.session;
  next();
});
app.use('/api/v1/my-books', myBooks);
app.use(
  (
    error: { status?: number },
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (res.headersSent) return next(error);
    res.sendStatus(error.status ?? 502);
  }
);

before(() => {
  settings.audiobookshelf = {
    id: 23,
    name: 'Fixture',
    hostname: 'abs.example.test',
    port: 443,
    apiKey: 'administrator-token',
    useSsl: true,
    libraryId: 'admin-library',
    libraryName: 'Admin Library',
    syncEnabled: true,
  };
  settings.readarr = [];
});
after(() => {
  settings.audiobookshelf = original;
  settings.readarr = originalReadarr;
  mock.restoreAll();
});

test('personal library access is scoped to the connected browser and Audiobookshelf item', async () => {
  mock.method(
    AudiobookshelfAPI.prototype,
    'signIn',
    async (login: string, password: string) => {
      assert.equal(login, 'household-member');
      assert.equal(password, 'fixture-password');
      return 'member-only-token';
    }
  );
  const libraries = mock.method(
    AudiobookshelfAPI.prototype,
    'getLibraries',
    async () => [
      { id: 'account-books', name: 'Account Books', mediaType: 'book' },
      {
        id: 'account-podcasts',
        name: 'Account Podcasts',
        mediaType: 'podcast',
      },
    ]
  );
  const items = mock.method(
    AudiobookshelfAPI.prototype,
    'getLibraryItems',
    async () => ({
      results: [
        {
          id: 'private-import',
          mediaType: 'book',
          media: {
            metadata: {
              title: 'Personal Import',
              authorName: 'Private Author',
            },
            numTracks: 1,
          },
        },
      ],
      total: 50_100,
    })
  );
  mock.method(
    AudiobookshelfAPI.prototype,
    'getLibraryItem',
    async (id: string) => ({
      id: id === 'private-import' ? id : 'not-accessible',
      mediaType: 'book',
      media: { numTracks: 1 },
    })
  );
  const cover = mock.method(
    AudiobookshelfAPI.prototype,
    'getLibraryCover',
    async () => ({
      headers: { 'content-type': 'image/png' },
      data: Buffer.from('cover'),
    })
  );

  await request(app).get('/api/v1/my-books/libraries').expect(401);
  assert.equal(libraries.mock.callCount(), 0);
  await request(app)
    .post('/api/v1/my-books/connection')
    .send({ username: 'household-member', password: 'fixture-password' })
    .expect(204);
  assert.equal(
    sessions.get('member-a')?.audiobookshelfLibrary?.token,
    'member-only-token'
  );
  await request(app)
    .get('/api/v1/my-books/libraries')
    .expect(200, [{ id: 'account-books', name: 'Account Books' }]);
  const page = await request(app)
    .get('/api/v1/my-books/libraries/account-books/items?format=audiobook')
    .expect(200);
  assert.equal(page.body.items[0].title, 'Personal Import');
  assert.equal(page.body.items[0].catalogId, undefined);
  const lastSupportedPage = await request(app)
    .get('/api/v1/my-books/libraries/account-books/items?page=1000')
    .expect(200);
  assert.equal(lastSupportedPage.body.hasMore, false);
  await request(app)
    .get('/api/v1/my-books/libraries/account-books/items?page=1001')
    .expect(400);
  assert.equal(items.mock.callCount(), 2);
  await request(app).get('/api/v1/my-books/items/not-shared/cover').expect(404);
  assert.equal(cover.mock.callCount(), 0);
  await request(app)
    .get('/api/v1/my-books/items/private-import/cover')
    .set('X-Test-Browser', 'member-b')
    .expect(401);
  await request(app)
    .get('/api/v1/my-books/items/private-import/cover')
    .expect(200);
  assert.equal(cover.mock.callCount(), 1);
  await request(app).delete('/api/v1/my-books/connection').expect(204);
  await request(app).get('/api/v1/my-books/libraries').expect(401);
});

test('members can choose a preferred source and use format-capable fallbacks', async () => {
  settings.readarr = [
    {
      id: 31,
      name: 'BookOrbit Books',
      hostname: 'bookorbit.example.test',
      port: 8080,
      apiKey: 'service-password',
      useSsl: false,
      backend: 'bookorbit',
      bookorbitUsername: 'seerrng',
      serviceType: 'ebook',
      isDefault: true,
      activeProfileId: 1,
      activeProfileName: 'Standard',
      activeDirectory: '/books',
      tags: [],
      overrideRule: [],
      syncEnabled: true,
      preventSearch: false,
      tagRequests: false,
    },
    {
      id: 32,
      name: 'Bindery Audio',
      hostname: 'bindery.example.test',
      port: 8081,
      apiKey: 'bindery-key',
      useSsl: false,
      backend: 'bindery',
      serviceType: 'audiobook',
      isDefault: false,
      activeProfileId: 1,
      activeProfileName: 'Standard',
      activeDirectory: '/audio',
      tags: [],
      overrideRule: [],
      syncEnabled: true,
      preventSearch: false,
      tagRequests: false,
    },
  ];
  mock.method(
    BookOrbitAPI.prototype,
    'getImportedBooksPage',
    async (format) => {
      assert.equal(format, 'ebook');
      return {
        items: [
          {
            id: 901,
            title: 'Ebook from BookOrbit',
            authors: ['Ebook Author'],
            isbn13: '9781234567897',
            files: [],
          },
        ],
        total: 1,
      };
    }
  );
  mock.method(
    BinderyAPI.prototype,
    'getImportedBooksPage',
    async (format, offset, limit) => {
      assert.equal(format, 'audiobook');
      return {
        items: [
          {
            id: 902,
            title: 'Audio from Bindery',
            authorName: 'Audio Author',
            foreignBookId: 'fixture:audio',
            mediaType: 'audiobook',
            status: 'imported',
          },
        ],
        total: 1,
        limit,
        offset,
      };
    }
  );

  const sources = await request(app)
    .get('/api/v1/my-books/sources')
    .expect(200);
  assert.deepEqual(
    sources.body.sources.map(
      ({ id, formats }: { id: string; formats: string[] }) => ({
        id,
        formats,
      })
    ),
    [
      { id: 'service:31', formats: ['ebook'] },
      { id: 'service:32', formats: ['audiobook'] },
      { id: 'audiobookshelf', formats: ['ebook', 'audiobook'] },
    ]
  );
  assert.equal(sources.body.defaultSourceId, 'service:31');
  await request(app)
    .put('/api/v1/my-books/source')
    .send({ sourceId: 'service:31' })
    .expect(204);

  const page = await request(app)
    .get('/api/v1/my-books/sources/auto/items?format=all')
    .expect(200);
  assert.deepEqual(
    page.body.resolvedSources.map(
      ({ format, sourceId }: { format: string; sourceId: string }) => ({
        format,
        sourceId,
      })
    ),
    [
      { format: 'ebook', sourceId: 'service:31' },
      { format: 'audiobook', sourceId: 'service:32' },
    ]
  );
  assert.deepEqual(
    page.body.items.map(({ title }: { title: string }) => title),
    ['Ebook from BookOrbit', 'Audio from Bindery']
  );

  await request(app)
    .put('/api/v1/my-books/source')
    .send({ sourceId: 'auto' })
    .expect(204);
});

test('Readarr-compatible and LazyLibrarian sources cover their configured formats', async () => {
  settings.audiobookshelf = undefined;
  settings.readarr = [
    {
      id: 41,
      name: 'ChaptarrNG Books',
      hostname: 'chaptarr.example.test',
      port: 8082,
      apiKey: 'readarr-key',
      useSsl: false,
      backend: 'readarr',
      serviceType: 'ebook',
      isDefault: true,
      activeProfileId: 1,
      activeProfileName: 'Standard',
      activeDirectory: '/books',
      tags: [],
      overrideRule: [],
      syncEnabled: true,
      preventSearch: false,
      tagRequests: false,
    },
    {
      id: 42,
      name: 'LazyLibrarian Audio',
      hostname: 'lazy.example.test',
      port: 8083,
      apiKey: 'lazy-key',
      useSsl: false,
      backend: 'lazylibrarian',
      serviceType: 'audiobook',
      isDefault: false,
      activeProfileId: 1,
      activeProfileName: 'Standard',
      activeDirectory: '/audio',
      tags: [],
      overrideRule: [],
      syncEnabled: true,
      preventSearch: false,
      tagRequests: false,
    },
  ];
  mock.method(ReadarrAPI.prototype, 'getBooksPage', async () => ({
    books: [
      {
        id: 410,
        foreignBookId: 'fixture:readarr-ebook',
        title: 'Readarr Compatible Ebook',
        authorTitle: 'Readarr Author',
        statistics: { ebookFileCount: 1 },
      },
    ],
    totalCount: 1,
  }));
  mock.method(LazyLibrarianAPI.prototype, 'getBooks', async () => [
    {
      id: 'lazy-audio',
      title: 'LazyLibrarian Audiobook',
      author: 'Lazy Author',
      ebook: '',
      audiobook: 'have',
    },
  ]);

  const page = await request(app)
    .get('/api/v1/my-books/sources/auto/items?format=all')
    .expect(200);
  assert.deepEqual(
    page.body.resolvedSources.map(
      ({ format, sourceId }: { format: string; sourceId: string }) => ({
        format,
        sourceId,
      })
    ),
    [
      { format: 'ebook', sourceId: 'service:41' },
      { format: 'audiobook', sourceId: 'service:42' },
    ]
  );
  assert.deepEqual(
    page.body.items.map(({ title }: { title: string }) => title),
    ['Readarr Compatible Ebook', 'LazyLibrarian Audiobook']
  );
});

test('Readarr-compatible books show their author and a cover', async () => {
  settings.audiobookshelf = undefined;
  settings.readarr = [
    { ...settings.readarr[0], id: 41, backend: 'readarr' },
    { ...settings.readarr[0], id: 42, backend: 'lazylibrarian' },
  ];
  const statistics = { ebookFileCount: 1 };
  mock.method(ReadarrAPI.prototype, 'getBooksPage', async () => ({
    books: [
      {
        id: 410,
        foreignBookId: 'fixture:410',
        title: 'A Long Winter',
        authorTitle: 'writer, some a. A Long Winter',
        author: { authorName: 'Some A. Writer' },
        statistics,
      },
      {
        id: 411,
        foreignBookId: 'fixture:411',
        title: 'A Short Summer',
        authorTitle: 'Writer, Some A. A Short Summer',
        statistics,
      },
    ],
    totalCount: 2,
  }));
  const covers = mock.method(
    ReadarrAPI.prototype,
    'getBookCover',
    async (bookId: number) => {
      if (bookId !== 410) throw new Error('No cover path worked');
      return { imageBuffer: Buffer.from('cover'), contentType: 'image/jpeg' };
    }
  );

  const page = await request(app)
    .get('/api/v1/my-books/sources/service:41/items?format=ebook')
    .expect(200);
  assert.deepEqual(
    page.body.items.map(({ author, cover }: Record<string, string>) => [
      author,
      cover,
    ]),
    [
      ['Some A. Writer', '/api/v1/my-books/sources/service:41/items/410/cover'],
      ['Some A. Writer', '/api/v1/my-books/sources/service:41/items/411/cover'],
    ]
  );

  const cover = await request(app).get(page.body.items[0].cover).expect(200);
  assert.equal(cover.get('Content-Type'), 'image/jpeg');
  assert.equal(cover.get('Cache-Control'), 'private, max-age=3600');
  assert.deepEqual(cover.body, Buffer.from('cover'));
  await request(app).get(page.body.items[1].cover).expect(404);
  assert.equal(covers.mock.callCount(), 2);

  const items = '/api/v1/my-books/sources';
  await request(app).get(`${items}/service:42/items/410/cover`).expect(404);
  await request(app).get(`${items}/service:99/items/410/cover`).expect(404);
  await request(app).get(`${items}/service:41/items/0/cover`).expect(400);
  await request(app).get(`${items}/auto/items/410/cover`).expect(400);
  const enabled = settings.main.enabledMediaCategories;
  settings.main.enabledMediaCategories = { ...enabled, ebook: false };
  try {
    await request(app).get(`${items}/service:41/items/410/cover`).expect(404);
  } finally {
    settings.main.enabledMediaCategories = enabled;
  }
  assert.equal(covers.mock.callCount(), 2);
});
