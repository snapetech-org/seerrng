import { User } from '@server/entity/User';
import {
  DEFAULT_LUMEN_EXPERIENCE_CONFIG,
  makeStandardFeatures,
  makeTemplateFeatures,
} from '@server/lib/lumenExperience';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, mock, test } from 'node:test';
import sharp from 'sharp';
import request from 'supertest';
import { createLumenRoutes } from './lumen';

afterEach(() => mock.restoreAll());

let root: string;
after(() => fs.rm(root, { recursive: true, force: true }));
setupTestDb();
const app = express();
app.use(express.json({ limit: '1mb' }));
app.use((req, _res, next) => {
  if (req.headers['x-test-role']) {
    req.user = new User({
      id: req.headers['x-test-role'] === 'admin' ? 1 : 2,
      permissions: req.headers['x-test-role'] === 'user' ? 0 : Permission.ADMIN,
    });
  }
  next();
});
app.use(
  OpenApiValidator.middleware({
    apiSpec: path.resolve('seerr-api.yml'),
    validateRequests: true,
    validateSecurity: false,
  })
);
before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'seerrng-lumen-config-test-'));
  app.use('/api/v1/lumen', createLumenRoutes(root));
});

test('embedded Lumen configuration is public, bounded, and administrator-write-only', async () => {
  const url = '/api/v1/lumen/config';
  assert.equal((await request(app).get(url)).status, 403);
  assert.equal((await request(app).put(url).send({})).status, 403);
  assert.equal(
    (await request(app).put(url).set('x-test-role', 'user').send({})).status,
    403
  );
  assert.equal(
    (await request(app).put(url).set('x-test-role', 'stale-admin').send({}))
      .status,
    403
  );
  assert.equal(
    (await request(app).get('/api/v1/lumen/configuration')).status,
    200
  );
  assert.deepEqual(
    (await request(app).get(url).set('x-test-role', 'admin')).body,
    {
      canSave: true,
      folder: 'ok',
      ...(process.geteuid ? { uid: process.geteuid() } : {}),
      ...(process.getegid ? { gid: process.getegid() } : {}),
    }
  );
  const config = {
    defaults: { theme: 'dark', showBooks: false },
    branding: { name: 'Household' },
  };
  assert.equal(
    (await request(app).put(url).set('x-test-role', 'admin').send(config))
      .status,
    200
  );
  const read = await request(app).get('/api/v1/lumen/configuration');
  assert.deepEqual(read.body, config);
  assert.equal(read.headers['cache-control'], 'no-store');
  assert.equal(
    (
      await request(app)
        .put(url)
        .set('x-test-role', 'admin')
        .send({ long: 'x'.repeat(65536) })
    ).status,
    413
  );
  assert.equal(
    (await request(app).put(url).set('x-test-role', 'admin').send([])).status,
    400
  );
  assert.deepEqual(
    JSON.parse(await fs.readFile(path.join(root, 'config.json'), 'utf8')),
    config
  );
  assert.deepEqual((await fs.readdir(root)).sort(), ['config.json']);
});

test('embedded Lumen reports an unusable configuration directory without changing saved settings', async () => {
  const url = '/api/v1/lumen/config';
  const saved = await fs.readFile(path.join(root, 'config.json'), 'utf8');
  const parked = `${root}-parked`;
  await fs.rename(root, parked);
  await fs.writeFile(root, 'not-a-directory');
  try {
    const check = await request(app).get(url).set('x-test-role', 'admin');
    assert.equal(check.status, 200);
    assert.equal(check.body.canSave, false);
    assert.equal(check.body.uid, process.geteuid?.());
    assert.equal(check.body.gid, process.getegid?.());
    assert.match(check.body.message, /not a usable directory/);

    const put = await request(app)
      .put(url)
      .set('x-test-role', 'admin')
      .send({ defaults: { theme: 'light' } });
    assert.equal(put.status, 503);
    assert.match(put.body.message, /not a usable directory/);
  } finally {
    await fs.unlink(root);
    await fs.rename(parked, root);
  }
  assert.equal(
    await fs.readFile(path.join(root, 'config.json'), 'utf8'),
    saved
  );
});

test('embedded Lumen does not unlink a probe path when exclusive creation fails', async (t) => {
  const open = t.mock.method(fs, 'open', async () => {
    throw Object.assign(new Error('probe already exists'), { code: 'EEXIST' });
  });
  const unlink = t.mock.method(fs, 'unlink', async () => {});
  const check = await request(app)
    .get('/api/v1/lumen/config')
    .set('x-test-role', 'admin');

  assert.equal(check.status, 200);
  assert.equal(check.body.canSave, false);
  assert.equal(
    open.mock.calls.filter((call) => call.arguments[1] === 'wx').length,
    1
  );
  assert.equal(unlink.mock.callCount(), 0);
});

test('branding differentiates undecodable input from storage errors', async () => {
  const url = '/api/v1/lumen/branding/logo';
  const corruptedPng = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    Buffer.from('not-a-valid-png'),
  ]);
  const invalid = await request(app)
    .put(url)
    .set('x-test-role', 'admin')
    .set('Content-Type', 'image/png')
    .send(corruptedPng);
  assert.equal(invalid.status, 415);
  assert.match(invalid.body.message, /could not be decoded/);

  const validPng = await sharp({
    create: { width: 8, height: 8, channels: 4, background: '#123456' },
  })
    .png()
    .toBuffer();
  const brandingDir = path.join(root, 'branding');
  await fs.rm(brandingDir, { recursive: true, force: true });
  await fs.writeFile(brandingDir, 'not a directory');
  try {
    const blocked = await request(app)
      .put(url)
      .set('x-test-role', 'admin')
      .set('Content-Type', 'image/png')
      .send(validPng);
    assert.equal(blocked.status, 503);
    assert.match(blocked.body.message, /not a usable directory/);
  } finally {
    await fs.rm(brandingDir, { force: true });
  }
});

test('embedded Lumen reports a config target directory as unwritable', async () => {
  const configFile = path.join(root, 'config.json');
  const parked = path.join(root, 'config-parked.json');
  const saved = await fs.readFile(configFile, 'utf8');
  await fs.rename(configFile, parked);
  await fs.mkdir(configFile);
  try {
    const check = await request(app)
      .get('/api/v1/lumen/config')
      .set('x-test-role', 'admin');
    assert.equal(check.body.canSave, false);
    assert.match(check.body.message, /not a usable directory/);

    const put = await request(app)
      .put('/api/v1/lumen/config')
      .set('x-test-role', 'admin')
      .send({ defaults: { theme: 'light' } });
    assert.equal(put.status, 503);
    assert.match(put.body.message, /not a usable directory/);
    assert.deepEqual(
      (await fs.readdir(root)).filter(
        (name) => name.endsWith('.saving') || name.endsWith('.probe')
      ),
      []
    );
  } finally {
    await fs.rmdir(configFile);
    await fs.rename(parked, configFile);
  }
  assert.equal(await fs.readFile(configFile, 'utf8'), saved);
});

test('embedded Lumen does not unlink a pre-existing save path after exclusive creation fails', async (t) => {
  const open = t.mock.method(fs, 'open', async () => {
    throw Object.assign(new Error('save path already exists'), {
      code: 'EEXIST',
    });
  });
  const unlink = t.mock.method(fs, 'unlink', async () => {});
  const save = await request(app)
    .put('/api/v1/lumen/config')
    .set('x-test-role', 'admin')
    .send({ defaults: { theme: 'light' } });

  assert.equal(save.status, 503);
  assert.equal(
    open.mock.calls.filter((call) => call.arguments[1] === 'wx').length,
    1
  );
  assert.equal(unlink.mock.callCount(), 0);
});

test('branding denies non-admin writes and publishes only re-encoded, bounded images', async () => {
  const url = '/api/v1/lumen/branding/logo';
  const png = await sharp({
    create: { width: 8, height: 8, channels: 4, background: '#123456' },
  })
    .png()
    .toBuffer();
  assert.equal(
    (await request(app).put(url).set('Content-Type', 'image/png').send(png))
      .status,
    403
  );
  assert.equal(
    (
      await request(app)
        .put(url)
        .set('x-test-role', 'user')
        .set('Content-Type', 'image/png')
        .send(png)
    ).status,
    403
  );
  assert.equal(
    (
      await request(app)
        .put(url)
        .set('x-test-role', 'admin')
        .set('Content-Type', 'image/png')
        .send(Buffer.from('<script>alert(1)</script>'))
    ).status,
    415
  );
  const upload = await request(app)
    .put(url)
    .set('x-test-role', 'admin')
    .set('Content-Type', 'image/png')
    .send(png);
  assert.equal(upload.status, 200);
  assert.match(
    upload.body.url,
    /^\/api\/v1\/lumen\/branding\/logo-[a-f0-9-]{36}\.png$/
  );
  const image = await request(app).get(upload.body.url);
  assert.equal(image.status, 200);
  assert.match(image.headers['content-type'], /^image\/png/);
  assert.equal((await sharp(image.body).metadata()).width, 8);
  assert.equal(
    (await request(app).get('/api/v1/lumen/branding/config.json')).status,
    404
  );
  assert.equal(
    (await request(app).get('/api/v1/lumen/branding/..%2Fconfig.json')).status,
    404
  );
});

test('experience endpoints enforce admin writes, strict validation, and isolated /me views', async (t) => {
  getSettings().replaceSection(
    'lumenExperience',
    structuredClone(DEFAULT_LUMEN_EXPERIENCE_CONFIG)
  );
  t.mock.method(getSettings(), 'save', async () => {});

  const meUrl = '/api/v1/lumen/experience/me';
  const adminUrl = '/api/v1/lumen/experience';
  const {
    headers: { etag: initialRevision },
  } = await request(app).get(adminUrl).set('x-test-role', 'admin');
  assert.ok(initialRevision);

  // Signed-out requests must fail closed
  assert.equal((await request(app).get(meUrl)).status, 403);
  assert.equal((await request(app).get(adminUrl)).status, 403);
  assert.equal(
    (
      await request(app)
        .put(adminUrl)
        .send({ profiles: [], defaultProfileId: '', assignments: {} })
    ).status,
    403
  );

  // Members and stale admins cannot read or mutate full experience config
  assert.equal(
    (await request(app).get(adminUrl).set('x-test-role', 'user')).status,
    403
  );
  assert.equal(
    (await request(app).get(adminUrl).set('x-test-role', 'stale-admin')).status,
    403
  );
  assert.equal(
    (
      await request(app).put(adminUrl).set('x-test-role', 'user').send({
        profiles: [],
        defaultProfileId: '',
        assignments: {},
      })
    ).status,
    403
  );
  assert.equal(
    (
      await request(app).put(adminUrl).set('x-test-role', 'stale-admin').send({
        profiles: [],
        defaultProfileId: '',
        assignments: {},
      })
    ).status,
    403
  );

  const makeProfile = (id: string, name: string) => ({
    id,
    name,
    basedOn: 'standard' as const,
    features: makeStandardFeatures(),
    settings: { hidden: [] as string[], defaults: {} },
  });

  // Strict schema + server validation checks
  // Unknown top-level key
  assert.equal(
    (
      await request(app)
        .put(adminUrl)
        .set('x-test-role', 'admin')
        .set('If-Match', initialRevision)
        .send({
          profiles: [],
          defaultProfileId: '',
          assignments: {},
          unknownKey: true,
        })
    ).status,
    400
  );

  // Too many profiles (> 50)
  assert.equal(
    (
      await request(app)
        .put(adminUrl)
        .set('x-test-role', 'admin')
        .set('If-Match', initialRevision)
        .send({
          profiles: Array.from({ length: 51 }, (_, idx) =>
            makeProfile(`profile-${idx + 1}`, `Profile ${idx + 1}`)
          ),
          defaultProfileId: 'profile-1',
          assignments: {},
        })
    ).status,
    400
  );

  // Bad profile id
  assert.equal(
    (
      await request(app)
        .put(adminUrl)
        .set('x-test-role', 'admin')
        .set('If-Match', initialRevision)
        .send({
          profiles: [makeProfile('Bad ID!', 'Kids')],
          defaultProfileId: 'Bad ID!',
          assignments: {},
        })
    ).status,
    400
  );

  // Name longer than 60 chars or whitespace-only
  assert.equal(
    (
      await request(app)
        .put(adminUrl)
        .set('x-test-role', 'admin')
        .set('If-Match', initialRevision)
        .send({
          profiles: [makeProfile('kids', 'x'.repeat(61))],
          defaultProfileId: 'kids',
          assignments: {},
        })
    ).status,
    400
  );
  assert.equal(
    (
      await request(app)
        .put(adminUrl)
        .set('x-test-role', 'admin')
        .set('If-Match', initialRevision)
        .send({
          profiles: [makeProfile('kids', '   ')],
          defaultProfileId: 'kids',
          assignments: {},
        })
    ).status,
    400
  );

  // Unknown feature key
  const badFeatureProfile = makeProfile('kids', 'Kids');
  (badFeatureProfile.features.menu as Record<string, boolean>).bogusFlag = true;
  assert.equal(
    (
      await request(app)
        .put(adminUrl)
        .set('x-test-role', 'admin')
        .set('If-Match', initialRevision)
        .send({
          profiles: [badFeatureProfile],
          defaultProfileId: 'kids',
          assignments: {},
        })
    ).status,
    400
  );

  // Non-numeric assignment key
  assert.equal(
    (
      await request(app)
        .put(adminUrl)
        .set('x-test-role', 'admin')
        .set('If-Match', initialRevision)
        .send({
          profiles: [makeProfile('kids', 'Kids')],
          defaultProfileId: 'kids',
          assignments: { alice: { profileId: 'kids' } },
        })
    ).status,
    400
  );

  // Assignment referencing non-existent numeric user id
  assert.equal(
    (
      await request(app)
        .put(adminUrl)
        .set('x-test-role', 'admin')
        .set('If-Match', initialRevision)
        .send({
          profiles: [makeProfile('kids', 'Kids')],
          defaultProfileId: 'kids',
          assignments: { '999999': { profileId: 'kids' } },
        })
    ).status,
    400
  );

  // Valid admin PUT normalizes names and stores assignments for existing users (2 & 3)
  const kidsProfile = makeProfile('kids', '  Kids Club  ');
  kidsProfile.features.menu.swipe = false;
  kidsProfile.features.discover.ratingsPopover = false;
  kidsProfile.settings.hidden = ['you-discover-rows'];
  kidsProfile.settings.defaults = { theme: 'light' };

  const secretOtherProfile = makeProfile('family', 'Family Plan Secret');
  secretOtherProfile.settings.hidden = ['you-password'];

  const putRes = await request(app)
    .put(adminUrl)
    .set('x-test-role', 'admin')
    .set('If-Match', initialRevision)
    .send({
      profiles: [kidsProfile, secretOtherProfile],
      defaultProfileId: 'family',
      assignments: {
        '2': {
          profileId: 'kids',
          overrides: {
            features: { requesting: { seasonPicker: false } },
          },
        },
        '3': {
          profileId: 'family',
          overrides: {
            hidden: ['you-client-tokens'],
          },
        },
      },
    });
  assert.equal(putRes.status, 200);
  assert.equal(putRes.body.profiles[0].name, 'Kids Club');
  assert.equal(putRes.body.assignments['2'].profileId, 'kids');

  // Sending another user's id from a member account fails
  assert.equal(
    (
      await request(app)
        .put(adminUrl)
        .set('x-test-role', 'user')
        .send({
          profiles: [kidsProfile],
          defaultProfileId: 'kids',
          assignments: { '3': { profileId: 'kids' } },
        })
    ).status,
    403
  );

  // Admin GET returns full config
  const adminGet = await request(app).get(adminUrl).set('x-test-role', 'admin');
  assert.equal(adminGet.status, 200);
  assert.equal(adminGet.body.profiles.length, 2);
  assert.equal(adminGet.body.assignments['3'].profileId, 'family');

  // Member GET /me returns ONLY caller (user 2)'s effective view and leaks no other user/profile data
  const memberMe = await request(app).get(meUrl).set('x-test-role', 'user');
  assert.equal(memberMe.status, 200);
  assert.equal(memberMe.body.configured, true);
  assert.equal(memberMe.body.profileId, 'kids');
  assert.equal(memberMe.body.profileName, 'Kids Club');
  assert.equal(memberMe.body.features.menu.swipe, false);
  assert.equal(memberMe.body.features.discover.ratingsPopover, false);
  assert.equal(memberMe.body.features.requesting.seasonPicker, false);
  assert.deepEqual(memberMe.body.hiddenSettings, ['you-discover-rows']);
  assert.deepEqual(memberMe.body.defaults, { theme: 'light' });
  assert.equal('profiles' in memberMe.body, false);
  assert.equal('defaultProfileId' in memberMe.body, false);
  assert.equal('assignments' in memberMe.body, false);
  const serializedMe = JSON.stringify(memberMe.body);
  assert.equal(serializedMe.includes('Family Plan Secret'), false);
  assert.equal(serializedMe.includes('you-password'), false);
  assert.equal(serializedMe.includes('you-client-tokens'), false);

  // Admin GET /me resolves Full template regardless of member profiles
  const adminMe = await request(app).get(meUrl).set('x-test-role', 'admin');
  assert.equal(adminMe.status, 200);
  assert.equal(adminMe.body.source, 'template');
  assert.equal(adminMe.body.templateId, 'full');
  assert.equal(adminMe.body.profileName, 'Full');
  assert.deepEqual(adminMe.body.hiddenSettings, []);
});

test('experience profiles validate content rating and request types and apply them only to members', async (t) => {
  getSettings().replaceSection(
    'lumenExperience',
    structuredClone(DEFAULT_LUMEN_EXPERIENCE_CONFIG)
  );
  t.mock.method(getSettings(), 'save', async () => {});
  const adminUrl = '/api/v1/lumen/experience';
  const {
    headers: { etag: initialRevision },
  } = await request(app).get(adminUrl).set('x-test-role', 'admin');
  assert.ok(initialRevision);
  const meUrl = '/api/v1/lumen/experience/me';
  const makeProfile = (
    id: string,
    name: string,
    basedOn: 'kids' | 'full' = 'kids'
  ) => ({
    id,
    name,
    basedOn,
    features: makeTemplateFeatures(basedOn),
    settings: { hidden: [] as string[], defaults: {} },
  });
  const put = (body: object) =>
    request(app)
      .put(adminUrl)
      .set('x-test-role', 'admin')
      .set('If-Match', initialRevision)
      .send(body);

  const badMovie = makeProfile('bad-movie', 'Bad Movie');
  (badMovie.features.contentRating as Record<string, string>).maxMovie =
    'NC-99';
  assert.equal(
    (
      await put({
        profiles: [badMovie],
        defaultProfileId: 'bad-movie',
        assignments: {},
      })
    ).status,
    400
  );
  const badTv = makeProfile('bad-tv', 'Bad TV');
  (badTv.features.contentRating as Record<string, string>).maxTv = 'PG';
  assert.equal(
    (
      await put({
        profiles: [badTv],
        defaultProfileId: 'bad-tv',
        assignments: {},
      })
    ).status,
    400
  );
  const badType = makeProfile('bad-type', 'Bad Type');
  (badType.features.requestTypes as Record<string, boolean>).podcasts = false;
  assert.equal(
    (
      await put({
        profiles: [badType],
        defaultProfileId: 'bad-type',
        assignments: {},
      })
    ).status,
    400
  );
  assert.equal(
    (
      await put({
        profiles: [makeProfile('kids-profile', 'Kids')],
        defaultProfileId: 'kids-profile',
        assignments: { '2': { profileId: 'kids-profile', source: 'sync' } },
      })
    ).status,
    400
  );

  const saved = await put({
    profiles: [
      makeProfile('kids-profile', 'Kids'),
      makeProfile('family-profile', 'Family', 'full'),
    ],
    defaultProfileId: 'family-profile',
    assignments: {
      '2': { profileId: 'kids-profile', source: 'invite' },
      '3': { profileId: 'family-profile' },
    },
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.profiles[0].features.contentRating, {
    maxMovie: 'PG',
    maxTv: 'TV-PG',
  });
  assert.equal(saved.body.profiles[0].features.requestTypes.adult, false);
  // The full-config PUT keeps the assignment source
  assert.equal(saved.body.assignments['2'].source, 'invite');
  assert.equal('source' in saved.body.assignments['3'], false);

  const memberMe = await request(app).get(meUrl).set('x-test-role', 'user');
  assert.equal(memberMe.status, 200);
  assert.deepEqual(memberMe.body.features.contentRating, {
    maxMovie: 'PG',
    maxTv: 'TV-PG',
  });
  assert.equal(memberMe.body.features.requestTypes.adult, false);
  assert.equal(memberMe.body.features.requestTypes.software, false);
  assert.equal(memberMe.body.features.requestTypes.movie, true);

  const adminMe = await request(app).get(meUrl).set('x-test-role', 'admin');
  assert.equal(adminMe.status, 200);
  assert.equal(adminMe.body.templateId, 'full');
  assert.deepEqual(adminMe.body.features.contentRating, {});
  assert.equal(adminMe.body.features.requestTypes.adult, true);
  assert.equal(adminMe.body.features.requestTypes.software, true);
});

test('single-user assignment API is admin-only, validates input, and never lets an invite overwrite', async (t) => {
  getSettings().replaceSection(
    'lumenExperience',
    structuredClone(DEFAULT_LUMEN_EXPERIENCE_CONFIG)
  );
  t.mock.method(getSettings(), 'save', async () => {});
  const assignUrl = '/api/v1/lumen/experience/assignments';
  const adminUrl = '/api/v1/lumen/experience';
  const {
    headers: { etag: initialRevision },
  } = await request(app).get(adminUrl).set('x-test-role', 'admin');
  assert.ok(initialRevision);
  assert.equal(
    (
      await request(app)
        .put(adminUrl)
        .set('x-test-role', 'admin')
        .set('If-Match', initialRevision)
        .send({
          profiles: [
            {
              id: 'family-profile',
              name: 'Family',
              basedOn: 'standard',
              features: makeTemplateFeatures('standard'),
              settings: { hidden: [], defaults: {} },
            },
          ],
          defaultProfileId: 'family-profile',
          assignments: {},
        })
    ).status,
    200
  );

  // Signed-out, member and stale-admin callers get 403 for PUT and DELETE
  for (const role of [undefined, 'user', 'stale-admin']) {
    const putReq = request(app).put(`${assignUrl}/3`);
    const delReq = request(app).delete(`${assignUrl}/3`);
    if (role) {
      putReq.set('x-test-role', role);
      delReq.set('x-test-role', role);
    }
    assert.equal(
      (await putReq.send({ profileId: 'kids', source: 'invite' })).status,
      403
    );
    assert.equal((await delReq).status, 403);
  }
  assert.equal('3' in getSettings().lumenExperience.assignments, false);

  const adminPut = (userKey: string, body: object) =>
    request(app)
      .put(`${assignUrl}/${userKey}`)
      .set('x-test-role', 'admin')
      .send(body);

  assert.equal((await adminPut('999999', { profileId: 'kids' })).status, 404);
  assert.equal(
    (await adminPut('3', { profileId: 'non-existent' })).status,
    400
  );
  assert.equal((await adminPut('3', { profileId: 'Bad Id!' })).status, 400);
  assert.equal(
    (await adminPut('3', { profileId: 'kids', source: 'sync' })).status,
    400
  );
  assert.equal(
    (await adminPut('3', { profileId: 'kids', extra: true })).status,
    400
  );

  // An invite can assign a template to someone without an assignment
  const inviteAssign = await adminPut('3', {
    profileId: 'kids',
    source: 'invite',
  });
  assert.equal(inviteAssign.status, 200);
  assert.equal(inviteAssign.body.userId, 3);
  assert.deepEqual(inviteAssign.body.assignment, {
    profileId: 'kids',
    source: 'invite',
  });

  const staleSave = await request(app)
    .put(adminUrl)
    .set('x-test-role', 'admin')
    .set('If-Match', initialRevision)
    .send({ profiles: [], defaultProfileId: '', assignments: {} });
  assert.equal(staleSave.status, 412);
  assert.equal(
    getSettings().lumenExperience.assignments['3']?.profileId,
    'kids'
  );

  // A second invite never overwrites
  assert.equal(
    (await adminPut('3', { profileId: 'family-profile', source: 'invite' }))
      .status,
    409
  );
  // An admin can reassign; the source becomes admin
  const adminReassign = await adminPut('3', { profileId: 'family-profile' });
  assert.equal(adminReassign.status, 200);
  assert.deepEqual(adminReassign.body.assignment, {
    profileId: 'family-profile',
    source: 'admin',
  });
  // A late invite never overwrites an admin-set assignment
  assert.equal(
    (await adminPut('3', { profileId: 'kids', source: 'invite' })).status,
    409
  );
  assert.equal(
    getSettings().lumenExperience.assignments['3'].profileId,
    'family-profile'
  );

  const deleted = await request(app)
    .delete(`${assignUrl}/3`)
    .set('x-test-role', 'admin');
  assert.equal(deleted.status, 204);
  assert.equal('3' in getSettings().lumenExperience.assignments, false);
  assert.equal(
    (
      await request(app)
        .delete(`${assignUrl}/999999`)
        .set('x-test-role', 'admin')
    ).status,
    404
  );

  // After the delete, an invite may assign again
  const again = await adminPut('3', { profileId: 'kids', source: 'invite' });
  assert.equal(again.status, 200);
  assert.equal(again.body.assignment.source, 'invite');
});
