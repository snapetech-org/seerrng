import AudiobookshelfAPI from '@server/api/audiobookshelf';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import { getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import express from 'express';
import type { SessionData } from 'express-session';
import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';
import request from 'supertest';
import myBooks from './myBooks';

setupTestDb();
const settings = getSettings();
const original = settings.audiobookshelf;
const sessions = new Map<string, Partial<SessionData>>();
const app = express();
app.use(express.json());
app.use(async (req, _res, next) => {
  req.user = await getRepository(User).findOneByOrFail({ id: 1 });
  const key = req.get('X-Test-Browser') ?? 'member-a';
  if (!sessions.has(key)) sessions.set(key, { userId: req.user.id });
  req.session = sessions.get(key) as typeof req.session;
  next();
});
app.use('/my-books', myBooks);
app.use(
  (
    error: unknown,
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (res.headersSent) return next(error);
    res.sendStatus(502);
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
});
after(() => {
  settings.audiobookshelf = original;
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

  await request(app).get('/my-books/libraries').expect(401);
  assert.equal(libraries.mock.callCount(), 0);
  await request(app)
    .post('/my-books/connection')
    .send({ username: 'household-member', password: 'fixture-password' })
    .expect(204);
  assert.equal(
    sessions.get('member-a')?.audiobookshelfLibrary?.token,
    'member-only-token'
  );
  await request(app)
    .get('/my-books/libraries')
    .expect(200, [{ id: 'account-books', name: 'Account Books' }]);
  const page = await request(app)
    .get('/my-books/libraries/account-books/items?format=audiobook')
    .expect(200);
  assert.equal(page.body.items[0].title, 'Personal Import');
  assert.equal(page.body.items[0].catalogId, undefined);
  const lastSupportedPage = await request(app)
    .get('/my-books/libraries/account-books/items?page=1000')
    .expect(200);
  assert.equal(lastSupportedPage.body.hasMore, false);
  await request(app)
    .get('/my-books/libraries/account-books/items?page=1001')
    .expect(400);
  assert.equal(items.mock.callCount(), 2);
  await request(app).get('/my-books/items/not-shared/cover').expect(404);
  assert.equal(cover.mock.callCount(), 0);
  await request(app)
    .get('/my-books/items/private-import/cover')
    .set('X-Test-Browser', 'member-b')
    .expect(401);
  await request(app).get('/my-books/items/private-import/cover').expect(200);
  assert.equal(cover.mock.callCount(), 1);
  await request(app).delete('/my-books/connection').expect(204);
  await request(app).get('/my-books/libraries').expect(401);
});
