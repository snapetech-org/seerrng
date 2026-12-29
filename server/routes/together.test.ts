import dataSource, { getRepository } from '@server/datasource';
import { TogetherSeat } from '@server/entity/TogetherSeat';
import { User } from '@server/entity/User';
import * as catalog from '@server/lib/videoMetadataCatalog';
import { CreateTogetherSeats1797451200000 } from '@server/migration/sqlite/1797451200000-CreateTogetherSeats';
import { setupTestDb } from '@server/test/db';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import router from './together';

setupTestDb();
afterEach(() => vi.restoreAllMocks());
const path = '/api/v1/together/42';
const app = express();
app.use(express.json());
app.use(
  OpenApiValidator.middleware({
    apiSpec: 'seerr-api.yml',
    validateRequests: true,
  })
);
app.use(
  '/api/v1/together',
  async (req, res, next) => {
    req.user = await getRepository(User).findOneByOrFail({
      email: req.header('actor') + '@seerr.dev',
    });
    next();
  },
  router
);
const read = (name: string) =>
  request(app).get(path).set('X-Api-Key', 'test').set('actor', name);
const change = (name: string, payload: object, url = path) =>
  request(app)
    .post(url)
    .set('X-Api-Key', 'test')
    .set('actor', name)
    .send(payload);
function allow() {
  vi.spyOn(catalog, 'getAggregatedTvMetadata').mockImplementation(
    async (id) => ({
      details: {
        id,
        keywords: { results: [] },
        genres: [],
        content_ratings: { results: [] },
      } as unknown as Awaited<
        ReturnType<typeof catalog.getAggregatedTvMetadata>
      >['details'],
      provenance: {
        sources: [],
        fields: {},
        expiresAt: '2099-01-01T00:00:00.000Z',
        supplemental: {
          genres: [],
          studios: [],
          networks: [],
          directors: [],
          writers: [],
        },
      },
    })
  );
}
it('applies the SQLite migration and shares only the last episode across two accounts', async () => {
  const runner = dataSource.createQueryRunner();
  const migration = new CreateTogetherSeats1797451200000();
  await migration.down(runner);
  await migration.up(runner);
  await runner.release();
  allow();
  const invite = (await change('admin', { action: 'invite' }).expect(200)).body;
  expect(invite.code).toHaveLength(32);
  expect(
    JSON.stringify(await getRepository(TogetherSeat).find())
  ).not.toContain(invite.code);
  expect((await read('admin')).body.code).toBeUndefined();
  const join = { action: 'join', code: invite.code };
  await change('admin', join).expect(409);
  await change('friend', join, path + '1').expect(409);
  const paired = (await change('friend', join).expect(200)).body;
  await change('demo', join).expect(409);
  const op = {
    action: 'checkpoint',
    season: 2,
    episode: 3,
    revision: paired.revision,
  };
  await change('demo', op).expect(409);
  const updated = (await change('friend', op).expect(200)).body;
  await change('admin', op).expect(409);
  expect((await read('admin').expect(200)).body).toEqual({
    status: 'paired',
    season: 2,
    episode: 3,
    revision: updated.revision,
  });
  expect((await read('demo')).body).toEqual({ status: 'none' });
  await change('admin', { action: 'leave', revision: updated.revision }).expect(
    200
  );
  expect((await read('friend')).body).toEqual({ status: 'none' });
});
it('expires unused invitations, rejects unexpected input and clears both seats on account deletion', async () => {
  allow();
  const { code } = (await change('admin', { action: 'invite' }).expect(200))
    .body;
  await getRepository(TogetherSeat).update(
    { series: 42 },
    { expires: new Date(Date.now() - 5000) }
  );
  await change('friend', { action: 'join', code }).expect(409);
  expect((await read('admin')).body).toEqual({ status: 'none' });
  await change('friend', { action: 'join', code, episode: 3 }).expect(400);
  const fresh = (await change('admin', { action: 'invite' }).expect(200)).body;
  await change('friend', { action: 'join', code: fresh.code }).expect(200);
  await getRepository(User).delete({ email: 'friend@seerr.dev' });
  expect(await getRepository(TogetherSeat).count()).toBe(0);
});
