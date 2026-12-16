import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import path from 'node:path';
import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';

import CoverArtArchive from '@server/api/coverartarchive';
import JellyfinAPI from '@server/api/jellyfin';
import MusicBrainz from '@server/api/musicbrainz';
import PlexAPI from '@server/api/plexapi';
import PlexTvAPI, { MAX_PLEX_SHARED_USERS } from '@server/api/plextv';
import ReadarrAPI from '@server/api/servarr/readarr';
import TautulliAPI from '@server/api/tautulli';
import { OtherUserAvailabilityMode } from '@server/constants/availability';
import { MediaServerType } from '@server/constants/server';
import { UserType } from '@server/constants/user';
import { getRepository } from '@server/datasource';
import { ScheduledJobLease } from '@server/entity/ScheduledJobLease';
import { User } from '@server/entity/User';
import { UserSettings } from '@server/entity/UserSettings';
import { initI18n } from '@server/i18n';
import {
  isTrackedJobRunning,
  scheduledJobs,
  waitForActiveJobs,
} from '@server/job/schedule';
import { runWithConfigurationAdmission } from '@server/lib/configurationAdmission';
import DiscordAgent from '@server/lib/notifications/agents/discord';
import { Permission } from '@server/lib/permissions';
import requestAdmissionCoordinator, {
  RequestAdmissionCoordinator,
} from '@server/lib/requestAdmission';
import { plexFullScanner } from '@server/lib/scanners/plex';
import {
  getSettings,
  type JellyfinSettings,
  type MainSettings,
  type PlexSettings,
} from '@server/lib/settings';
import { runUserSecurityMutation } from '@server/lib/userSecurityMutation';
import { setupTestDb } from '@server/test/db';
import { FakeAdvisoryDatabase } from '@server/test/fakeAdvisoryDatabase';
import { isSafeHttpUrl } from '@server/utils/security';
import type { Express } from 'express';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import { scheduleJob, type Spec } from 'node-schedule';
import request from 'supertest';
import settingsRoutes, {
  MAX_PLEX_CONNECTION_PROBES,
  MAX_PLEX_CONNECTION_PROBES_PER_DEVICE,
  MAX_PLEX_SERVER_DEVICES,
  deepLogValueStrings,
  filteredMainSettings,
  parseJellyfinSettingsBody,
  parseLogMessages,
  parsePlexSettingsBody,
  parseTlsSettingsBody,
  preparePlexServerDevices,
} from './settings';
import { persistNotificationAgent } from './settings/notifications';

setupTestDb();

let app: Express;

function createApp(
  user: User = new User({ id: 1, permissions: Permission.ADMIN })
) {
  const app = express();
  app.use(express.json());
  if (user) {
    app.use((req, _res, next) => {
      req.user = user;
      next();
    });
  }
  app.use('/settings', settingsRoutes);
  app.use(
    (
      err: { status?: number; message?: string },
      _req: express.Request,
      res: express.Response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _next: express.NextFunction
    ) => {
      res
        .status(err.status ?? 500)
        .json({ status: err.status ?? 500, message: err.message });
    }
  );
  return app;
}

function createOpenApiValidatedApp(): Express {
  const validatedApp = express();
  validatedApp.use(express.json());
  validatedApp.use((req, _res, next) => {
    req.user = new User({ id: 1, permissions: Permission.ADMIN });
    next();
  });
  validatedApp.use(
    OpenApiValidator.middleware({
      apiSpec: path.join(process.cwd(), 'seerr-api.yml'),
      validateRequests: true,
      validateSecurity: false,
    })
  );
  validatedApp.use('/api/v1/settings', settingsRoutes);
  validatedApp.use(
    (
      err: { status?: number; message?: string; errors?: unknown[] },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      void _next;
      res.status(err.status ?? 500).json({
        status: err.status ?? 500,
        message: err.message,
        errors: err.errors,
      });
    }
  );
  return validatedApp;
}

before(() => {
  initI18n();
  app = createApp();
});

beforeEach(() => {
  // Notification transports are mocked; their explicit public URLs need DNS too.
  mock.method(dns, 'lookup', async (hostname: string, options: unknown) => {
    assert.deepStrictEqual(options, { all: true });
    if (hostname !== 'example.com') {
      throw new Error(`Unconfigured fixture DNS hostname: ${hostname}`);
    }
    return [{ address: '93.184.216.34', family: 4 }];
  });
  const settings = getSettings();
  settings.plex.libraries = [
    { id: '1', name: 'Movies', enabled: false, type: 'movie' },
  ];
  settings.jellyfin.libraries = [
    { id: '2', name: 'Shows', enabled: false, type: 'show' },
  ];
  mock.method(settings, 'save', async () => undefined);
});

afterEach(() => {
  scheduledJobs.length = 0;
  mock.restoreAll();
});

describe('Settings route input validation', () => {
  it('saves the application URL during a Plex scan without taking its configuration lock', async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const scan = runWithConfigurationAdmission('plex', async () => {
      entered.resolve();
      await release.promise;
    });
    await entered.promise;
    const original = getSettings().main.applicationUrl;
    try {
      const response = await request(app)
        .post('/settings/main')
        .send({ applicationUrl: 'https://example.com' })
        .timeout({ response: 1500 });
      assert.equal(response.status, 200);
      assert.equal(getSettings().main.applicationUrl, 'https://example.com');
    } finally {
      release.resolve();
      await scan;
      getSettings().main.applicationUrl = original;
    }
  });

  for (const probe of ['diagnose', 'test']) {
    it(`saves main and creates Readarr while a slow Readarr ${probe} is outstanding`, async () => {
      const entered = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      mock.method(ReadarrAPI.prototype, 'getSystemStatus', async () => {
        entered.resolve();
        await release.promise;
        return { appName: 'Readarr', version: '1', urlBase: '' };
      });
      mock.method(
        ReadarrAPI.prototype,
        'getDevelopmentConfig',
        async () => ({})
      );
      mock.method(ReadarrAPI.prototype, 'getProfiles', async () => []);
      mock.method(ReadarrAPI.prototype, 'getMetadataProfiles', async () => []);
      mock.method(ReadarrAPI.prototype, 'getRootFolders', async () => []);
      mock.method(ReadarrAPI.prototype, 'lookupBook', async () => []);
      const config = {
        name: 'Bookshelf',
        hostname: 'localhost',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 1,
        activeProfileName: 'Any',
        activeDirectory: '/books',
        activeMetadataProfileId: 2,
        activeMetadataProfileName: 'Standard',
        tags: [],
        is4k: false,
        isDefault: false,
        syncEnabled: false,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      };
      const settings = getSettings();
      const previous = settings.readarr;
      const url = settings.main.applicationUrl;
      const pending = request(app)
        .post('/settings/readarr/' + probe)
        .send(config)
        .then((res) => res);
      try {
        await Promise.race([
          entered.promise,
          pending.then((res) =>
            assert.fail('probe returned early ' + res.status)
          ),
        ]);
        const responses = await Promise.allSettled([
          request(app)
            .post('/settings/main')
            .send({ applicationUrl: 'https://example.com' })
            .timeout({ response: 1500 }),
          request(app)
            .post('/settings/readarr')
            .send(config)
            .timeout({ response: 1500 }),
        ]);
        assert.deepEqual(
          responses.map((result) =>
            result.status === 'fulfilled'
              ? result.value.status
              : result.reason.message
          ),
          [200, 201]
        );
        assert.equal(settings.main.applicationUrl, 'https://example.com');
        assert.equal(settings.readarr.length, previous.length + 1);
      } finally {
        release.resolve();
        const result = await pending;
        await runUserSecurityMutation(1, async () => undefined);
        settings.readarr = previous;
        settings.main.applicationUrl = url;
        assert.equal(result.status, 200);
      }
    });
  }

  it('stores a validated default interface design', async () => {
    for (const defaultInterfaceTheme of [
      'seerrOrig',
      'seerrNGJ',
      'persiusNG',
    ]) {
      const response = await request(app)
        .post('/settings/main')
        .send({ defaultInterfaceTheme });
      assert.equal(response.status, 200);
      assert.equal(
        getSettings().main.defaultInterfaceTheme,
        defaultInterfaceTheme
      );
    }
    const invalid = await request(app)
      .post('/settings/main')
      .send({ defaultInterfaceTheme: 'unknown' });
    assert.equal(invalid.status, 400);
  });

  it('persists an explicit frontend and rejects unsafe or missing companion URLs', async () => {
    for (const defaultFrontend of ['native', 'lumen', 'external']) {
      const response = await request(app)
        .post('/settings/main')
        .send({
          defaultFrontend,
          lumenPublicUrl:
            defaultFrontend === 'external' ? 'http://server.example:5080' : '',
        });
      assert.equal(response.status, 200);
      assert.equal(getSettings().main.defaultFrontend, defaultFrontend);
    }
    for (const lumenPublicUrl of [
      '',
      'javascript:alert(1)',
      'https://user:secret@example.com',
      'https://example.com?token=secret',
      'https://example.com#fragment',
    ]) {
      const response = await request(app)
        .post('/settings/main')
        .send({ defaultFrontend: 'external', lumenPublicUrl });
      assert.equal(response.status, 400);
      assert.equal(
        getSettings().main.lumenPublicUrl,
        'http://server.example:5080'
      );
    }
    assert.equal(
      (
        await request(app)
          .post('/settings/main')
          .send({ defaultFrontend: 'unexpected' })
      ).status,
      400
    );
  });

  it('keeps the all-users interface override opt-in and validates its value', async () => {
    assert.equal(getSettings().main.enforceDefaultFrontend, false);
    assert.equal(
      (
        await request(app)
          .post('/settings/main')
          .send({ enforceDefaultFrontend: true })
      ).status,
      200
    );
    assert.equal(getSettings().main.enforceDefaultFrontend, true);
    assert.equal(
      (
        await request(app)
          .post('/settings/main')
          .send({ enforceDefaultFrontend: 'yes' })
      ).status,
      400
    );
    assert.equal(getSettings().main.enforceDefaultFrontend, true);
    assert.equal(
      (
        await request(app)
          .post('/settings/main')
          .send({ enforceDefaultFrontend: false })
      ).status,
      200
    );
    assert.equal(getSettings().main.enforceDefaultFrontend, false);
  });

  it('locks native pages only when included Lumen is selected', async () => {
    assert.equal(
      (
        await request(app).post('/settings/main').send({
          defaultFrontend: 'lumen',
          lockLumenForNonAdmins: true,
        })
      ).status,
      200
    );
    assert.equal(getSettings().main.lockLumenForNonAdmins, true);
    assert.equal(getSettings().fullPublicSettings.lockLumenForNonAdmins, true);
    assert.equal(
      (
        await request(app).post('/settings/main').send({
          lockLumenForNonAdmins: 'yes',
        })
      ).status,
      400
    );
    assert.equal(getSettings().main.lockLumenForNonAdmins, true);
    assert.equal(
      (
        await request(app).post('/settings/main').send({
          defaultFrontend: 'native',
        })
      ).status,
      200
    );
    assert.equal(getSettings().main.lockLumenForNonAdmins, false);
    assert.equal(getSettings().fullPublicSettings.lockLumenForNonAdmins, false);
  });

  it('isolates public fixture DNS without admitting unknown or private hosts', async () => {
    assert.strictEqual(await isSafeHttpUrl('https://example.com/'), true);
    assert.strictEqual(
      await isSafeHttpUrl('https://unconfigured.example.com/'),
      false
    );
    assert.strictEqual(await isSafeHttpUrl('https://127.0.0.1/'), false);
  });

  it('revalidates administrator authority before applying settings', async () => {
    const settings = getSettings();
    const originalTitle = settings.main.applicationTitle;
    const userRepository = getRepository(User);
    let revocationStarted!: () => void;
    let releaseRevocation!: () => void;
    const revocationStartedPromise = new Promise<void>((resolve) => {
      revocationStarted = resolve;
    });
    const releaseRevocationPromise = new Promise<void>((resolve) => {
      releaseRevocation = resolve;
    });
    const revocation = runUserSecurityMutation(1, async () => {
      await userRepository.update(1, { permissions: Permission.REQUEST });
      revocationStarted();
      await releaseRevocationPromise;
    });
    await revocationStartedPromise;

    const responsePromise = request(app)
      .post('/settings/main')
      .send({ applicationTitle: 'Revoked administrator change' })
      .then((response) => response);
    await new Promise<void>((resolve) => setImmediate(resolve));
    releaseRevocation();
    await revocation;

    const response = await responsePromise;
    assert.strictEqual(response.status, 403);
    assert.strictEqual(settings.main.applicationTitle, originalTitle);
  });

  it('bounds and tolerates malformed Plex server discovery candidates', () => {
    const devices = Array.from(
      { length: MAX_PLEX_SERVER_DEVICES + 1 },
      (_, i) => ({
        name: `Server ${i}`,
        product: 'Plex Media Server',
        productVersion: '1',
        platform: 'Linux',
        platformVersion: '1',
        device: 'Server',
        clientIdentifier: `server-${i}`,
        createdAt: new Date(),
        lastSeenAt: new Date(),
        provides: ['server'],
        owned: true,
        connection:
          i === 0
            ? (undefined as never)
            : Array.from(
                { length: MAX_PLEX_CONNECTION_PROBES_PER_DEVICE + 5 },
                (_, connectionIndex) => ({
                  protocol: 'https',
                  address: '192.0.2.1',
                  port: 32400,
                  uri:
                    connectionIndex === 0
                      ? 'not a URL'
                      : `https://server-${i}-${connectionIndex}.example.com:32400`,
                  local: true,
                })
              ),
      })
    );

    const prepared = preparePlexServerDevices(devices);

    assert.strictEqual(prepared.length, MAX_PLEX_SERVER_DEVICES);
    assert.deepStrictEqual(prepared[0].connection, []);
    assert.ok(
      prepared.every(
        (device) =>
          device.connection.length <= MAX_PLEX_CONNECTION_PROBES_PER_DEVICE
      )
    );
    assert.ok(
      prepared.reduce((total, device) => total + device.connection.length, 0) <=
        MAX_PLEX_CONNECTION_PROBES
    );
    assert.ok(
      prepared.slice(1).every((device) => device.connection.length >= 1)
    );
  });

  it('returns the API key only to administrators', () => {
    const main = { ...getSettings().main, apiKey: 'service-api-key' };
    const administrator = new User({ permissions: Permission.ADMIN });
    const ordinaryUser = new User({ permissions: Permission.REQUEST });

    assert.equal(
      filteredMainSettings(administrator, main).apiKey,
      'service-api-key'
    );
    assert.equal(filteredMainSettings(ordinaryUser, main).apiKey, undefined);
  });

  it('returns a controlled response when Jellyfin is not configured', async () => {
    const settings = getSettings();
    settings.jellyfin.ip = '';
    settings.jellyfin.apiKey = '';

    const res = await request(app).get('/settings/jellyfin/users');

    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.message, 'Jellyfin is not configured.');
  });

  it('returns canonical Jellyfin IDs and server-side import status', async () => {
    const settings = getSettings();
    const previousJellyfin = settings.jellyfin;
    const providerId = '66666666-6666-6666-6666-666666666666';
    const canonicalId = providerId.replaceAll('-', '');
    const userRepository = getRepository(User);
    const linkedUser = await userRepository.save(
      new User({
        email: 'linked-jellyfin-import@example.com',
        jellyfinUserId: providerId,
        jellyfinUsername: 'Linked Jellyfin User',
        permissions: Permission.REQUEST,
        userType: UserType.LOCAL,
        avatar: `/avatarproxy/${canonicalId}`,
      })
    );
    settings.jellyfin = {
      ...settings.jellyfin,
      ip: 'jellyfin.local',
      apiKey: 'stored-key',
    };
    const getUsersMock = mock.method(
      JellyfinAPI.prototype,
      'getUsers',
      async () =>
        ({
          users: [
            {
              Name: 'Linked Jellyfin User',
              Id: providerId,
            },
            {
              Name: 'New Jellyfin User',
              Id: '77777777-7777-7777-7777-777777777777',
            },
            {
              Name: 'Invalid ID',
              Id: 'not-a-guid',
            },
          ],
        }) as never
    );

    try {
      const response = await request(app).get('/settings/jellyfin/users');

      assert.strictEqual(response.status, 200);
      assert.deepStrictEqual(response.body, [
        {
          username: 'Linked Jellyfin User',
          id: canonicalId,
          thumb: `/avatarproxy/${canonicalId}`,
          email: 'Linked Jellyfin User',
          isImported: true,
        },
        {
          username: 'New Jellyfin User',
          id: '77777777777777777777777777777777',
          thumb: '/avatarproxy/77777777777777777777777777777777',
          email: 'New Jellyfin User',
          isImported: false,
        },
      ]);
    } finally {
      settings.jellyfin = previousJellyfin;
      await userRepository.delete(linkedUser.id);
      getUsersMock.mock.restore();
    }
  });

  it('does not use Jellyfin credentials removed before admission', async () => {
    const settings = getSettings();
    settings.jellyfin = {
      ...settings.jellyfin,
      ip: 'jellyfin.local',
      apiKey: 'stored-key',
    };
    const getUsersMock = mock.method(
      JellyfinAPI.prototype,
      'getUsers',
      async () => ({ users: [] })
    );
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const holder = runWithConfigurationAdmission('jellyfin', async () => {
      entered();
      await held;
    });
    await enteredPromise;

    const responsePromise = request(app)
      .get('/settings/jellyfin/users')
      .then((response) => response);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    settings.jellyfin = { ...settings.jellyfin, ip: '', apiKey: '' };
    release();

    const response = await responsePromise;
    await holder;
    assert.strictEqual(response.status, 400);
    assert.strictEqual(getUsersMock.mock.callCount(), 0);
  });

  it('filters Plex users without refetching the provider user list per user', async () => {
    const settings = getSettings();
    const priorMachineId = settings.plex.machineId;
    settings.plex.machineId = 'target-machine';

    const makeUser = (id: string, hasAccess: boolean) => ({
      $: {
        id,
        title: `User ${id}`,
        username: `user-${id}`,
        email: `plex-${id}@example.com`,
        thumb: `https://example.com/${id}.png`,
      },
      Server: hasAccess
        ? [
            {
              $: {
                id: '1',
                serverId: '1',
                machineIdentifier: 'target-machine',
                name: 'Plex',
                lastSeenAt: '0',
                numLibraries: '1',
                owned: '0',
              },
            },
          ]
        : [],
    });

    const getUsersMock = mock.method(
      PlexTvAPI.prototype,
      'getUsers',
      async () =>
        ({
          MediaContainer: {
            User: [makeUser('9001', true), makeUser('9002', false)],
          },
        }) as never
    );
    const checkUserAccessMock = mock.method(
      PlexTvAPI.prototype,
      'checkUserAccess',
      async () => {
        throw new Error('must not refetch users');
      }
    );

    try {
      const administrator = new User({
        id: 1,
        permissions: Permission.ADMIN,
      });
      const res = await request(createApp(administrator)).get(
        '/settings/plex/users'
      );

      assert.strictEqual(res.status, 200);
      assert.deepStrictEqual(
        res.body.map((user: { id: string }) => user.id),
        ['9001']
      );
      assert.strictEqual(getUsersMock.mock.callCount(), 1);
      assert.strictEqual(checkUserAccessMock.mock.callCount(), 0);
    } finally {
      settings.plex.machineId = priorMachineId;
    }
  });

  it('bounds Plex shared-user SQL fanout', async () => {
    const settings = getSettings();
    const priorMachineId = settings.plex.machineId;
    settings.plex.machineId = 'target-machine';

    mock.method(
      PlexTvAPI.prototype,
      'getUsers',
      async () =>
        ({
          MediaContainer: {
            User: Array.from(
              { length: MAX_PLEX_SHARED_USERS + 1 },
              (_, index) => ({
                $: {
                  id: String(20_000 + index),
                  title: `User ${index}`,
                  username: `user-${index}`,
                  email: `bounded-plex-${index}@example.com`,
                  thumb: `https://example.com/${index}.png`,
                },
                Server: [
                  {
                    $: {
                      id: '1',
                      serverId: '1',
                      machineIdentifier: 'target-machine',
                      name: 'Plex',
                      lastSeenAt: '0',
                      numLibraries: '1',
                      owned: '0',
                    },
                  },
                ],
              })
            ),
          },
        }) as never
    );

    try {
      const administrator = new User({
        id: 1,
        permissions: Permission.ADMIN,
      });
      const res = await request(createApp(administrator)).get(
        '/settings/plex/users'
      );

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.length, MAX_PLEX_SHARED_USERS);
    } finally {
      settings.plex.machineId = priorMachineId;
    }
  });

  it('rejects malformed persisted settings bodies before saving', async () => {
    const settings = getSettings();
    const saveMock = mock.method(settings, 'save', async () => undefined);

    const mainRes = await request(app).post('/settings/main').send([]);
    const networkRes = await request(app).post('/settings/network').send([]);
    const tautulliRes = await request(app).post('/settings/tautulli').send([]);

    assert.strictEqual(mainRes.status, 400);
    assert.match(mainRes.body.message, /Settings body must be an object/);
    assert.strictEqual(networkRes.status, 400);
    assert.match(networkRes.body.message, /Settings body must be an object/);
    assert.strictEqual(tautulliRes.status, 400);
    assert.match(tautulliRes.body.message, /Settings body must be an object/);
    assert.strictEqual(saveMock.mock.callCount(), 0);
  });

  it('stores reusable service hostnames and rejects unsafe values', async () => {
    const settings = getSettings();
    const originalHosts = settings.main.connectionHosts;
    const hosts = [
      { name: 'Docker', hostname: '192.168.1.50' },
      { name: 'Media network', hostname: 'media.internal' },
    ];

    try {
      const saved = await request(app)
        .put('/settings/connection-hosts')
        .send({ hosts });
      assert.strictEqual(saved.status, 200);
      assert.deepStrictEqual(saved.body, hosts);
      assert.deepStrictEqual(settings.main.connectionHosts, hosts);

      const apiList = await request(createOpenApiValidatedApp()).get(
        '/api/v1/settings/connection-hosts'
      );
      assert.strictEqual(apiList.status, 200);
      assert.deepStrictEqual(apiList.body, hosts);

      const apiSaved = await request(createOpenApiValidatedApp())
        .put('/api/v1/settings/connection-hosts')
        .send({ hosts });
      assert.strictEqual(apiSaved.status, 200);
      assert.deepStrictEqual(apiSaved.body, hosts);

      const withScheme = await request(app)
        .put('/settings/connection-hosts')
        .send({
          hosts: [{ name: 'Bad host', hostname: 'http://media.local' }],
        });
      const withPort = await request(app)
        .put('/settings/connection-hosts')
        .send({ hosts: [{ name: 'Bad host', hostname: 'media.local:8080' }] });
      const duplicateName = await request(app)
        .put('/settings/connection-hosts')
        .send({
          hosts: [
            { name: 'Docker', hostname: '192.168.1.50' },
            { name: 'docker', hostname: 'media.internal' },
          ],
        });
      const tooMany = await request(app)
        .put('/settings/connection-hosts')
        .send({
          hosts: Array.from({ length: 17 }, (_, index) => ({
            name: `Host ${index}`,
            hostname: `host-${index}.internal`,
          })),
        });

      assert.strictEqual(withScheme.status, 400);
      assert.strictEqual(withPort.status, 400);
      assert.strictEqual(duplicateName.status, 400);
      assert.strictEqual(tooMany.status, 400);
      assert.deepStrictEqual(settings.main.connectionHosts, hosts);

      const cleared = await request(app)
        .put('/settings/connection-hosts')
        .send({ hosts: [] });
      assert.strictEqual(cleared.status, 200);
      assert.deepStrictEqual(cleared.body, []);
      assert.deepStrictEqual(settings.main.connectionHosts, []);
    } finally {
      settings.main.connectionHosts = originalHosts;
    }
  });

  it('persists and validates the TMDB adult content setting', async () => {
    const settings = getSettings();
    const originalIncludeAdult = settings.main.includeAdult;

    try {
      const response = await request(app)
        .post('/settings/main')
        .send({ includeAdult: true });
      const invalidResponse = await request(app)
        .post('/settings/main')
        .send({ includeAdult: 'true' });

      assert.strictEqual(response.status, 200);
      assert.strictEqual(response.body.includeAdult, true);
      assert.strictEqual(settings.main.includeAdult, true);
      assert.strictEqual(invalidResponse.status, 400);
      assert.match(
        invalidResponse.body.message,
        /includeAdult must be a boolean/
      );
    } finally {
      settings.main.includeAdult = originalIncludeAdult;
    }
  });

  it('persists and validates the person-page movie bulk-request setting', async () => {
    const settings = getSettings();
    const original = settings.main.personMovieBulkRequestsEnabled;

    try {
      const response = await request(app)
        .post('/settings/main')
        .send({ personMovieBulkRequestsEnabled: true });
      const invalidResponse = await request(app)
        .post('/settings/main')
        .send({ personMovieBulkRequestsEnabled: 'true' });

      assert.strictEqual(response.status, 200);
      assert.strictEqual(response.body.personMovieBulkRequestsEnabled, true);
      assert.strictEqual(settings.main.personMovieBulkRequestsEnabled, true);
      assert.strictEqual(invalidResponse.status, 400);
      assert.match(
        invalidResponse.body.message,
        /personMovieBulkRequestsEnabled must be a boolean/
      );
    } finally {
      settings.main.personMovieBulkRequestsEnabled = original;
    }
  });

  it('persists and validates the version check setting', async () => {
    const settings = getSettings();
    const original = settings.main.versionCheck;
    try {
      const response = await request(app)
        .post('/settings/main')
        .send({ versionCheck: !original });
      assert.equal(response.status, 200);
      assert.equal(response.body.versionCheck, !original);
      assert.equal(settings.main.versionCheck, !original);

      const invalid = await request(app)
        .post('/settings/main')
        .send({ versionCheck: 'false' });
      assert.equal(invalid.status, 400);
      assert.match(invalid.body.message, /versionCheck must be a boolean/);
    } finally {
      settings.main.versionCheck = original;
    }
  });

  it('persists only supported shared-availability display modes', async () => {
    const settings = getSettings();
    const original = settings.main.otherUsersAvailability;

    try {
      const response = await request(app).post('/settings/main').send({
        otherUsersAvailability: OtherUserAvailabilityMode.DISTINGUISH,
      });
      const invalidResponse = await request(app)
        .post('/settings/main')
        .send({ otherUsersAvailability: 'private' });

      assert.strictEqual(response.status, 200);
      assert.strictEqual(
        response.body.otherUsersAvailability,
        OtherUserAvailabilityMode.DISTINGUISH
      );
      assert.strictEqual(
        settings.main.otherUsersAvailability,
        OtherUserAvailabilityMode.DISTINGUISH
      );
      assert.strictEqual(invalidResponse.status, 400);
      assert.match(invalidResponse.body.message, /otherUsersAvailability/);
    } finally {
      settings.main.otherUsersAvailability = original;
    }
  });

  it('persists and validates the TV season watch gate setting', async () => {
    const settings = getSettings();
    const original = settings.main.tvSeasonWatchGateEnabled;

    try {
      const response = await request(app)
        .post('/settings/main')
        .send({ tvSeasonWatchGateEnabled: true });
      const invalidResponse = await request(app)
        .post('/settings/main')
        .send({ tvSeasonWatchGateEnabled: 'true' });

      assert.strictEqual(response.status, 200);
      assert.strictEqual(response.body.tvSeasonWatchGateEnabled, true);
      assert.strictEqual(settings.main.tvSeasonWatchGateEnabled, true);
      assert.strictEqual(invalidResponse.status, 400);
      assert.match(
        invalidResponse.body.message,
        /tvSeasonWatchGateEnabled must be a boolean/
      );
    } finally {
      settings.main.tvSeasonWatchGateEnabled = original;
    }
  });

  it('saves category availability flags independently and validates their shape', async () => {
    const settings = getSettings();
    const original = { ...settings.main.enabledMediaCategories };

    try {
      const response = await request(app)
        .post('/settings/main')
        .send({ enabledMediaCategories: { movie: false, retro: false } });
      const invalidBoolean = await request(app)
        .post('/settings/main')
        .send({ enabledMediaCategories: { tv: 'false' } });
      const unknownCategory = await request(app)
        .post('/settings/main')
        .send({ enabledMediaCategories: { apps: false } });

      assert.strictEqual(response.status, 200);
      assert.strictEqual(response.body.enabledMediaCategories.movie, false);
      assert.strictEqual(response.body.enabledMediaCategories.retro, false);
      assert.strictEqual(response.body.enabledMediaCategories.tv, true);
      assert.strictEqual(settings.main.enabledMediaCategories.movie, false);
      assert.strictEqual(settings.main.enabledMediaCategories.retro, false);
      assert.strictEqual(settings.main.enabledMediaCategories.tv, true);
      assert.strictEqual(invalidBoolean.status, 400);
      assert.match(
        invalidBoolean.body.message,
        /enabledMediaCategories\.tv must be a boolean/
      );
      assert.strictEqual(unknownCategory.status, 400);
      assert.match(
        unknownCategory.body.message,
        /Unknown media category: apps/
      );
    } finally {
      settings.main.enabledMediaCategories = original;
    }
  });

  it('saves and validates inherited media category defaults for new users', async () => {
    const settings = getSettings();
    const original = { ...settings.main.defaultEnabledMediaCategories };

    try {
      const response = await request(app)
        .post('/settings/main')
        .send({ defaultEnabledMediaCategories: { movie: false, comic: true } });
      const invalidBoolean = await request(app)
        .post('/settings/main')
        .send({ defaultEnabledMediaCategories: { tv: 'false' } });
      const unknownCategory = await request(app)
        .post('/settings/main')
        .send({ defaultEnabledMediaCategories: { applications: true } });

      assert.strictEqual(response.status, 200);
      assert.strictEqual(
        response.body.defaultEnabledMediaCategories.movie,
        false
      );
      assert.strictEqual(
        response.body.defaultEnabledMediaCategories.comic,
        true
      );
      assert.strictEqual(
        settings.main.defaultEnabledMediaCategories.movie,
        false
      );
      assert.strictEqual(invalidBoolean.status, 400);
      assert.match(
        invalidBoolean.body.message,
        /defaultEnabledMediaCategories\.tv must be a boolean/
      );
      assert.strictEqual(unknownCategory.status, 400);
      assert.match(
        unknownCategory.body.message,
        /Unknown default media category: applications/
      );
    } finally {
      settings.main.defaultEnabledMediaCategories = original;
    }
  });

  it('rejects malformed main settings values before saving', async () => {
    const settings = getSettings();
    const saveMock = mock.method(settings, 'save', async () => undefined);

    const appUrlRes = await request(app)
      .post('/settings/main')
      .send({ applicationUrl: 'javascript:alert(1)' });
    const credentialUrlRes = await request(app)
      .post('/settings/main')
      .send({ applicationUrl: 'https://user:secret@seerr.example.com' });
    const boolRes = await request(app)
      .post('/settings/main')
      .send({ localLogin: 'true' });
    const emptyTitleRes = await request(app)
      .post('/settings/main')
      .send({ applicationTitle: '' });
    const malformedTagsRes = await request(app)
      .post('/settings/main')
      .send({ blocklistedTags: '123,nope' });
    const excessiveTagsRes = await request(app)
      .post('/settings/main')
      .send({
        blocklistedTags: Array.from(
          { length: 101 },
          (_, index) => index + 1
        ).join(','),
      });
    const tagsLimitRes = await request(app)
      .post('/settings/main')
      .send({ blocklistedTagsLimit: 251 });
    const permissionsRes = await request(app)
      .post('/settings/main')
      .send({ defaultPermissions: 536870912 });
    const oidcRes = await request(app)
      .post('/settings/main')
      .send({ oidcLogin: 'true' });
    const localeRes = await request(app)
      .post('/settings/main')
      .send({ locale: 'not-a-locale' });

    assert.strictEqual(appUrlRes.status, 400);
    assert.match(
      appUrlRes.body.message,
      /applicationUrl must be a valid HTTP URL/
    );
    assert.strictEqual(credentialUrlRes.status, 400);
    assert.match(
      credentialUrlRes.body.message,
      /must not contain credentials, a query, or a fragment/
    );
    assert.strictEqual(boolRes.status, 400);
    assert.match(boolRes.body.message, /localLogin must be a boolean/);
    assert.strictEqual(emptyTitleRes.status, 400);
    assert.match(emptyTitleRes.body.message, /applicationTitle is required/);
    assert.strictEqual(malformedTagsRes.status, 400);
    assert.match(
      malformedTagsRes.body.message,
      /blocklistedTags must contain at most 100 valid keyword IDs/
    );
    assert.strictEqual(excessiveTagsRes.status, 400);
    assert.match(
      excessiveTagsRes.body.message,
      /blocklistedTags must contain at most 100 valid keyword IDs/
    );
    assert.strictEqual(tagsLimitRes.status, 400);
    assert.match(
      tagsLimitRes.body.message,
      /blocklistedTagsLimit must be a valid number/
    );
    assert.strictEqual(permissionsRes.status, 400);
    assert.match(
      permissionsRes.body.message,
      /defaultPermissions must be valid/
    );
    assert.strictEqual(oidcRes.status, 400);
    assert.match(oidcRes.body.message, /oidcLogin must be a boolean/);
    assert.strictEqual(localeRes.status, 400);
    assert.match(localeRes.body.message, /locale must be a supported locale/);
    assert.strictEqual(saveMock.mock.callCount(), 0);
  });

  it('persists the hide-requested discovery setting', async () => {
    const settings = getSettings();
    const original = settings.main.hideRequested;
    mock.method(settings, 'save', async () => undefined);
    try {
      const updated = await request(app)
        .post('/settings/main')
        .send({ hideRequested: !original });
      assert.strictEqual(updated.status, 200);
      assert.strictEqual(updated.body.hideRequested, !original);
      assert.strictEqual(settings.main.hideRequested, !original);
    } finally {
      settings.main.hideRequested = original;
    }
  });

  it('allows trailing slashes for YouTube URLs but not the application URL', async () => {
    const settings = getSettings();
    const originalUrls = {
      applicationUrl: settings.main.applicationUrl,
      youtubeUrl: settings.main.youtubeUrl,
    };
    const saveMock = mock.method(settings, 'save', async () => undefined);

    try {
      const youtubeUrlResponse = await request(app)
        .post('/settings/main')
        .send({ youtubeUrl: 'https://youtube.com/watch/' });
      const applicationUrlResponse = await request(app)
        .post('/settings/main')
        .send({ applicationUrl: 'https://seerr.example/' });

      assert.strictEqual(youtubeUrlResponse.status, 200);
      assert.strictEqual(
        settings.main.youtubeUrl,
        'https://youtube.com/watch/'
      );
      assert.strictEqual(applicationUrlResponse.status, 400);
      assert.match(
        applicationUrlResponse.body.message,
        /applicationUrl must not end with a slash/
      );
      assert.strictEqual(saveMock.mock.callCount(), 1);
    } finally {
      settings.main.applicationUrl = originalUrls.applicationUrl;
      settings.main.youtubeUrl = originalUrls.youtubeUrl;
    }
  });

  it('serializes OIDC enablement changes with admitted callbacks', async () => {
    const settings = getSettings();
    const originalOidcLogin = settings.main.oidcLogin;
    let release!: () => void;
    let admitted!: () => void;
    const entered = new Promise<void>((resolve) => {
      admitted = resolve;
    });
    const holder = runWithConfigurationAdmission('oidc', async () => {
      admitted();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    await entered;

    try {
      let settled = false;
      const mutation = request(app)
        .post('/settings/main')
        .send({ oidcLogin: !originalOidcLogin })
        .then((response) => {
          settled = true;
          return response;
        });
      await new Promise<void>((resolve) => setImmediate(resolve));

      assert.strictEqual(settled, false);
      release();
      const response = await mutation;
      await holder;

      assert.strictEqual(response.status, 200);
      assert.strictEqual(settings.main.oidcLogin, !originalOidcLogin);
    } finally {
      release?.();
      await holder;
      settings.main.oidcLogin = originalOidcLogin;
    }
  });

  it('persists explicit clearing and canonicalizes blocklisted tags', async () => {
    const settings = getSettings();
    const original = structuredClone(settings.main);
    settings.main.applicationUrl = 'https://seerr.example';
    settings.main.youtubeUrl = 'https://youtube.example';
    settings.main.blocklistedTags = '1,2';
    const saveMock = mock.method(settings, 'save', async () => undefined);

    try {
      const res = await request(app).post('/settings/main').send({
        applicationUrl: '',
        youtubeUrl: null,
        blocklistedTags: '3, 3,4',
      });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(settings.main.applicationUrl, '');
      assert.strictEqual(settings.main.youtubeUrl, '');
      assert.strictEqual(settings.main.blocklistedTags, '3,4');

      const clearRes = await request(app)
        .post('/settings/main')
        .send({ blocklistedTags: '' });
      assert.strictEqual(clearRes.status, 200);
      assert.strictEqual(settings.main.blocklistedTags, '');
      assert.strictEqual(saveMock.mock.callCount(), 2);
    } finally {
      settings.replaceSection('main', original);
    }
  });

  it('persists playlist provider credentials without returning secrets', async () => {
    const settings = getSettings();
    const original = {
      spotifyClientId: settings.main.spotifyClientId,
      spotifyClientSecret: settings.main.spotifyClientSecret,
      youtubeApiKey: settings.main.youtubeApiKey,
      googleBooksApiKey: settings.main.googleBooksApiKey,
    };

    try {
      const res = await request(app).post('/settings/main').send({
        spotifyClientId: 'spotify-client-id',
        spotifyClientSecret: 'spotify-client-secret',
        youtubeApiKey: 'youtube-api-key',
        googleBooksApiKey: 'google-books-api-key',
      });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(settings.main.spotifyClientId, 'spotify-client-id');
      assert.strictEqual(
        settings.main.spotifyClientSecret,
        'spotify-client-secret'
      );
      assert.strictEqual(settings.main.youtubeApiKey, 'youtube-api-key');
      assert.strictEqual(
        settings.main.googleBooksApiKey,
        'google-books-api-key'
      );
      assert.strictEqual(res.body.spotifyClientId, 'spotify-client-id');
      assert.strictEqual(res.body.spotifyClientSecret, '[REDACTED]');
      assert.strictEqual(res.body.youtubeApiKey, '[REDACTED]');
      assert.strictEqual(res.body.googleBooksApiKey, '[REDACTED]');
    } finally {
      settings.main.spotifyClientId = original.spotifyClientId;
      settings.main.spotifyClientSecret = original.spotifyClientSecret;
      settings.main.youtubeApiKey = original.youtubeApiKey;
      settings.main.googleBooksApiKey = original.googleBooksApiKey;
    }
  });

  it('does not mass-assign hidden or unknown settings fields', async () => {
    const settings = getSettings();
    const originalApiKey = settings.main.apiKey;
    const originalMovieQuota = settings.main.defaultQuotas.movie.quotaLimit;

    try {
      const res = await request(app)
        .post('/settings/main')
        .send({
          apiKey: 'attacker-selected-api-key',
          unexpected: 'persisted',
          defaultQuotas: {
            movie: { quotaLimit: 1, unexpected: 'persisted' },
            unexpected: { quotaLimit: 1 },
          },
        });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(settings.main.apiKey, originalApiKey);
      assert.strictEqual(
        (settings.main as MainSettings & { unexpected?: unknown }).unexpected,
        undefined
      );
      assert.strictEqual(
        (
          settings.main.defaultQuotas.movie as {
            unexpected?: unknown;
          }
        ).unexpected,
        undefined
      );
      assert.strictEqual(
        (
          settings.main.defaultQuotas as MainSettings['defaultQuotas'] & {
            unexpected?: unknown;
          }
        ).unexpected,
        undefined
      );
    } finally {
      settings.main.apiKey = originalApiKey;
      settings.main.defaultQuotas.movie.quotaLimit = originalMovieQuota;
    }
  });

  it('allowlists media-server connection fields', () => {
    const plex: PlexSettings = {
      name: 'Stored Plex',
      machineId: 'stored-machine',
      ip: 'plex.local',
      port: 32400,
      useSsl: false,
      libraries: [{ id: '1', name: 'Movies', enabled: true, type: 'movie' }],
    };
    const parsedPlex = parsePlexSettingsBody(
      {
        analyzeOnPlayback: true,
        ip: 'new-plex.local',
        port: 32401,
        useSsl: true,
        name: 'Injected name',
        machineId: 'injected-machine',
        libraries: [],
        unexpected: 'persisted',
      },
      plex
    );
    assert.ok('value' in parsedPlex);
    assert.strictEqual(parsedPlex.value.analyzeOnPlayback, true);
    assert.ok(
      'error' in parsePlexSettingsBody({ analyzeOnPlayback: 'true' }, plex)
    );
    assert.strictEqual(parsedPlex.value.name, 'Stored Plex');
    assert.strictEqual(parsedPlex.value.machineId, 'stored-machine');
    assert.deepStrictEqual(parsedPlex.value.libraries, plex.libraries);
    assert.strictEqual(
      (parsedPlex.value as PlexSettings & { unexpected?: unknown }).unexpected,
      undefined
    );

    const jellyfin: JellyfinSettings = {
      name: 'Stored Jellyfin',
      ip: 'jellyfin.local',
      port: 8096,
      useSsl: false,
      libraries: [{ id: '2', name: 'Shows', enabled: true, type: 'show' }],
      serverId: 'stored-server',
      apiKey: 'stored-key',
      bridgeLoginEnabled: true,
    };
    const parsedJellyfin = parseJellyfinSettingsBody(
      {
        ip: 'new-jellyfin.local',
        port: 8097,
        useSsl: true,
        apiKey: 'new-key',
        name: 'Injected name',
        serverId: 'injected-server',
        bridgeLoginEnabled: false,
        libraries: [],
        unexpected: 'persisted',
      },
      jellyfin
    );
    assert.ok('value' in parsedJellyfin);
    assert.strictEqual(parsedJellyfin.value.name, 'Stored Jellyfin');
    assert.strictEqual(parsedJellyfin.value.serverId, 'stored-server');
    assert.strictEqual(parsedJellyfin.value.bridgeLoginEnabled, true);
    assert.deepStrictEqual(parsedJellyfin.value.libraries, jellyfin.libraries);
    assert.strictEqual(
      (parsedJellyfin.value as JellyfinSettings & { unexpected?: unknown })
        .unexpected,
      undefined
    );
  });

  it('can revoke Jellyfin bridge sessions while Jellyfin is unavailable', async () => {
    const settings = getSettings();
    settings.jellyfin.bridgeLoginEnabled = true;
    const getSystemInfo = mock.method(JellyfinAPI.prototype, 'getSystemInfo');

    try {
      const response = await request(app)
        .post('/settings/jellyfin/bridge-login')
        .send({ enabled: false });
      const malformed = await request(app)
        .post('/settings/jellyfin/bridge-login')
        .send({ enabled: 'false' });

      assert.strictEqual(response.status, 200);
      assert.deepStrictEqual(response.body, { bridgeLoginEnabled: false });
      assert.strictEqual(settings.jellyfin.bridgeLoginEnabled, false);
      assert.strictEqual(getSystemInfo.mock.callCount(), 0);
      assert.strictEqual(malformed.status, 400);
      assert.match(malformed.body.message, /enabled must be a boolean/i);
    } finally {
      getSystemInfo.mock.restore();
    }
  });

  it('rejects malformed media-server connection fields', () => {
    const plex = getSettings().plex;
    assert.deepStrictEqual(
      parsePlexSettingsBody({ ip: 'plex.local', port: 0 }, plex),
      { error: 'port must be a valid port.' }
    );
    assert.deepStrictEqual(
      parsePlexSettingsBody({ ip: 'plex.local', useSsl: 'true' }, plex),
      { error: 'useSsl must be a boolean.' }
    );

    const jellyfin = getSettings().jellyfin;
    assert.deepStrictEqual(
      parseJellyfinSettingsBody(
        {
          ip: 'jellyfin.local',
          apiKey: 'key',
          urlBase: 'https://attacker.test',
        },
        jellyfin
      ),
      { error: 'urlBase must be a relative URL path.' }
    );
  });

  it('does not activate rejected Tautulli connection settings in memory', async () => {
    const settings = getSettings();
    const original = {
      hostname: 'stored-tautulli.local',
      port: 8181,
      useSsl: false,
      apiKey: 'stored-key',
    };
    settings.replaceSection('tautulli', { ...original });
    mock.method(TautulliAPI.prototype, 'getInfo', async () => {
      throw new Error('Connection rejected');
    });

    const res = await request(app).post('/settings/tautulli').send({
      hostname: 'rejected-tautulli.local',
      port: 8182,
      useSsl: true,
      apiKey: 'rejected-key',
    });

    assert.strictEqual(res.status, 500);
    assert.deepStrictEqual(settings.tautulli, original);
  });

  it('persists clearing a configured Tautulli connection', async () => {
    const settings = getSettings();
    settings.tautulli = {
      hostname: 'stored-tautulli.local',
      port: 8181,
      useSsl: false,
      apiKey: 'stored-key',
    };
    const saveMock = mock.method(settings, 'save', async () => undefined);

    const res = await request(app).post('/settings/tautulli').send({
      hostname: '',
      port: 8181,
      useSsl: false,
      urlBase: '',
      apiKey: '',
      externalUrl: '',
    });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(settings.tautulli.hostname, '');
    assert.strictEqual(settings.tautulli.apiKey, '');
    assert.strictEqual(saveMock.mock.callCount(), 1);
  });

  it('restores redacted Tautulli credentials only after admission', async () => {
    const settings = getSettings();
    settings.tautulli = {
      hostname: 'tautulli.local',
      port: 8181,
      useSsl: false,
      apiKey: 'initial-key',
    };
    mock.method(TautulliAPI.prototype, 'getInfo', async () => ({
      tautulli_version: '2.15.0',
    }));
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const holder = runWithConfigurationAdmission('tautulli', async () => {
      entered();
      await held;
    });
    await enteredPromise;

    const responsePromise = request(app)
      .post('/settings/tautulli')
      .send({
        hostname: 'tautulli.local',
        port: 8181,
        useSsl: false,
        apiKey: '[REDACTED]',
      })
      .then((response) => response);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    settings.tautulli = { ...settings.tautulli, apiKey: 'rotated-key' };
    release();

    const response = await responsePromise;
    await holder;
    assert.strictEqual(response.status, 200);
    assert.strictEqual(settings.tautulli.apiKey, 'rotated-key');
  });

  it('restores redacted Jellyfin credentials only after admission', async () => {
    const settings = getSettings();
    settings.jellyfin = {
      ...settings.jellyfin,
      name: 'Jellyfin',
      ip: 'jellyfin.local',
      port: 8096,
      useSsl: false,
      serverId: 'server-id',
      apiKey: 'initial-key',
    };
    mock.method(JellyfinAPI.prototype, 'getSystemInfo', async () => ({
      Id: 'server-id',
      ServerName: 'Jellyfin',
    }));
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const holder = runWithConfigurationAdmission('jellyfin', async () => {
      entered();
      await held;
    });
    await enteredPromise;

    const responsePromise = request(app)
      .post('/settings/jellyfin')
      .send({
        ip: 'jellyfin.local',
        port: 8096,
        useSsl: false,
        apiKey: '[REDACTED]',
      })
      .then((response) => response);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    settings.jellyfin = { ...settings.jellyfin, apiKey: 'rotated-key' };
    release();

    const response = await responsePromise;
    await holder;
    assert.strictEqual(response.status, 200);
    assert.strictEqual(settings.jellyfin.apiKey, 'rotated-key');
  });

  it('clears stored Plex libraries when the connection resolves to a different server', async () => {
    const settings = getSettings();
    settings.plex = {
      ...settings.plex,
      machineId: 'old-machine',
      libraries: [
        { id: '1', name: 'Movies', enabled: true, type: 'movie' as const },
      ],
    };
    mock.method(PlexAPI.prototype, 'getStatus', async () => ({
      MediaContainer: {
        machineIdentifier: 'new-machine',
        friendlyName: 'New Plex',
      },
    }));

    const res = await request(app).post('/settings/plex').send({
      ip: 'new-plex.local',
      port: 32400,
      useSsl: false,
    });

    assert.strictEqual(res.status, 200);
    // Plex reuses small sequential library keys across independent
    // installs, so stale enabled/type state must not carry over to an
    // unrelated library id on the new server.
    assert.deepStrictEqual(settings.plex.libraries, []);
    assert.strictEqual(settings.plex.machineId, 'new-machine');
  });

  it('preserves stored Plex libraries when re-confirming the same server', async () => {
    const settings = getSettings();
    const storedLibraries = [
      { id: '1', name: 'Movies', enabled: true, type: 'movie' as const },
    ];
    settings.plex = {
      ...settings.plex,
      machineId: 'same-machine',
      libraries: storedLibraries,
    };
    mock.method(PlexAPI.prototype, 'getStatus', async () => ({
      MediaContainer: {
        machineIdentifier: 'same-machine',
        friendlyName: 'Plex',
      },
    }));

    const res = await request(app).post('/settings/plex').send({
      ip: 'plex.local',
      port: 32400,
      useSsl: false,
    });

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(settings.plex.libraries, storedLibraries);
  });

  it('clears stored Jellyfin libraries when the connection resolves to a different server', async () => {
    const settings = getSettings();
    settings.jellyfin = {
      ...settings.jellyfin,
      serverId: 'old-server',
      libraries: [
        { id: '2', name: 'Movies', enabled: true, type: 'movie' as const },
      ],
    };
    mock.method(JellyfinAPI.prototype, 'getSystemInfo', async () => ({
      Id: 'new-server',
      ServerName: 'New Jellyfin',
    }));

    const res = await request(app).post('/settings/jellyfin').send({
      ip: 'new-jellyfin.local',
      port: 8096,
      useSsl: false,
    });

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(settings.jellyfin.libraries, []);
    assert.strictEqual(settings.jellyfin.serverId, 'new-server');
  });

  it('does not overwrite a Tautulli key rotated during connection testing', async () => {
    const settings = getSettings();
    settings.tautulli = {
      hostname: 'tautulli.local',
      port: 8181,
      useSsl: false,
      apiKey: 'initial-key',
    };
    mock.method(TautulliAPI.prototype, 'getInfo', async () => {
      settings.tautulli = { ...settings.tautulli, apiKey: 'rotated-key' };
      return { tautulli_version: '2.15.0' };
    });

    const response = await request(app).post('/settings/tautulli').send({
      hostname: 'tautulli.local',
      port: 8181,
      useSsl: false,
      apiKey: '[REDACTED]',
    });

    assert.strictEqual(response.status, 200);
    assert.strictEqual(settings.tautulli.apiKey, 'rotated-key');
  });

  it('does not overwrite a Jellyfin key rotated during connection testing', async () => {
    const settings = getSettings();
    settings.jellyfin = {
      ...settings.jellyfin,
      name: 'Jellyfin',
      ip: 'jellyfin.local',
      port: 8096,
      useSsl: false,
      serverId: 'server-id',
      apiKey: 'initial-key',
    };
    mock.method(JellyfinAPI.prototype, 'getSystemInfo', async () => {
      settings.jellyfin = { ...settings.jellyfin, apiKey: 'rotated-key' };
      return { Id: 'server-id', ServerName: 'Jellyfin' };
    });

    const response = await request(app).post('/settings/jellyfin').send({
      ip: 'jellyfin.local',
      port: 8096,
      useSsl: false,
      apiKey: '[REDACTED]',
    });

    assert.strictEqual(response.status, 200);
    assert.strictEqual(settings.jellyfin.apiKey, 'rotated-key');
  });

  it('restores live Tautulli settings when persistence fails', async () => {
    const settings = getSettings();
    const original = {
      hostname: 'stored-tautulli.local',
      port: 8181,
      useSsl: false,
      apiKey: 'stored-key',
    };
    settings.replaceSection('tautulli', { ...original });
    mock.method(settings, 'save', async () => {
      throw new Error('Disk write failed');
    });

    const res = await request(app).post('/settings/tautulli').send({
      hostname: '',
      port: 8181,
      useSsl: false,
      urlBase: '',
      apiKey: '',
      externalUrl: '',
    });

    assert.strictEqual(res.status, 500);
    assert.deepStrictEqual(settings.tautulli, original);
  });

  it('rejects malformed main default quota settings before saving', async () => {
    const settings = getSettings();
    const saveMock = mock.method(settings, 'save', async () => undefined);

    const shapeRes = await request(app)
      .post('/settings/main')
      .send({ defaultQuotas: [] });
    const nestedShapeRes = await request(app)
      .post('/settings/main')
      .send({ defaultQuotas: { movie: [] } });
    const quotaLimitRes = await request(app)
      .post('/settings/main')
      .send({ defaultQuotas: { movie: { quotaLimit: 'nope' } } });
    const quotaDaysRes = await request(app)
      .post('/settings/main')
      .send({ defaultQuotas: { book: { quotaDays: 10001 } } });

    assert.strictEqual(shapeRes.status, 400);
    assert.match(shapeRes.body.message, /defaultQuotas must be an object/);
    assert.strictEqual(nestedShapeRes.status, 400);
    assert.match(
      nestedShapeRes.body.message,
      /defaultQuotas.movie must be an object/
    );
    assert.strictEqual(quotaLimitRes.status, 400);
    assert.match(
      quotaLimitRes.body.message,
      /defaultQuotas.movie.quotaLimit must be a valid number/
    );
    assert.strictEqual(quotaDaysRes.status, 400);
    assert.match(
      quotaDaysRes.body.message,
      /defaultQuotas.book.quotaDays must be a valid number/
    );
    assert.strictEqual(saveMock.mock.callCount(), 0);
  });

  it('accepts comic default quota settings', async () => {
    const settings = getSettings();
    const original = settings.main.defaultQuotas.comic.quotaLimit;

    try {
      const res = await request(app)
        .post('/settings/main')
        .send({ defaultQuotas: { comic: { quotaLimit: 3, quotaDays: 7 } } });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(settings.main.defaultQuotas.comic.quotaLimit, 3);
      assert.strictEqual(settings.main.defaultQuotas.comic.quotaDays, 7);
    } finally {
      settings.main.defaultQuotas.comic.quotaLimit = original;
    }
  });

  it('rejects unsafe Tautulli external URLs before saving', async () => {
    const settings = getSettings();
    const saveMock = mock.method(settings, 'save', async () => undefined);

    const res = await request(app).post('/settings/tautulli').send({
      externalUrl: 'javascript:alert(1)',
    });

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /externalUrl must be a valid HTTP URL/);
    assert.strictEqual(saveMock.mock.callCount(), 0);
  });

  it('rejects unsafe media server browser URLs before external work', async () => {
    const settings = getSettings();
    const saveMock = mock.method(settings, 'save', async () => undefined);

    const plexRes = await request(app).post('/settings/plex').send({
      webAppUrl: 'javascript:alert(1)',
    });
    const jellyfinRes = await request(app).post('/settings/jellyfin').send({
      externalHostname: 'javascript:alert(1)',
    });
    const jellyfinResetRes = await request(app)
      .post('/settings/jellyfin')
      .send({
        jellyfinForgotPasswordUrl: 'javascript:alert(1)',
      });

    assert.strictEqual(plexRes.status, 400);
    assert.match(plexRes.body.message, /webAppUrl must be a valid HTTP URL/);
    assert.strictEqual(jellyfinRes.status, 400);
    assert.match(
      jellyfinRes.body.message,
      /externalHostname must be a valid HTTP URL/
    );
    assert.strictEqual(jellyfinResetRes.status, 400);
    assert.match(
      jellyfinResetRes.body.message,
      /jellyfinForgotPasswordUrl must be a valid HTTP URL/
    );
    assert.strictEqual(saveMock.mock.callCount(), 0);
  });

  it('rejects malformed network proxy settings before saving', async () => {
    const settings = getSettings();
    const saveMock = mock.method(settings, 'save', async () => undefined);

    const proxyShapeRes = await request(app)
      .post('/settings/network')
      .send({ proxy: [] });
    const proxyPortRes = await request(app)
      .post('/settings/network')
      .send({ proxy: { enabled: true, hostname: 'proxy.local', port: 70000 } });
    const proxyEnabledRes = await request(app)
      .post('/settings/network')
      .send({ proxy: { enabled: 'true' } });

    assert.strictEqual(proxyShapeRes.status, 400);
    assert.match(proxyShapeRes.body.message, /proxy must be an object/);
    assert.strictEqual(proxyPortRes.status, 400);
    assert.match(
      proxyPortRes.body.message,
      /proxy.port must be a valid number/
    );
    assert.strictEqual(proxyEnabledRes.status, 400);
    assert.match(
      proxyEnabledRes.body.message,
      /proxy.enabled must be a boolean/
    );
    assert.strictEqual(saveMock.mock.callCount(), 0);
  });

  it('requires an explicit acknowledgement before enabling HTTP authentication', async () => {
    const settings = getSettings();
    const original = structuredClone(settings.network);
    const saveMock = mock.method(settings, 'save', async () => undefined);

    try {
      const missingAcknowledgement = await request(app)
        .post('/settings/network')
        .send({
          tls: {
            mode: 'disabled',
            allowHttpAuth: true,
            httpAuthAcknowledged: false,
          },
        });
      assert.strictEqual(missingAcknowledgement.status, 400);
      assert.match(
        missingAcknowledgement.body.message,
        /httpAuthAcknowledged must be true/i
      );
      assert.strictEqual(saveMock.mock.callCount(), 0);

      const enabled = await request(app)
        .post('/settings/network')
        .send({
          tls: {
            mode: 'disabled',
            allowHttpAuth: true,
            httpAuthAcknowledged: true,
          },
        });
      assert.strictEqual(enabled.status, 200);
      assert.strictEqual(enabled.body.tls.allowHttpAuth, true);
      assert.strictEqual(enabled.body.tls.httpAuthAcknowledged, true);

      const mixedModes = await request(app)
        .post('/settings/network')
        .send({
          tls: {
            mode: 'self-signed',
            allowHttpAuth: true,
            httpAuthAcknowledged: true,
          },
        });
      assert.strictEqual(mixedModes.status, 400);
      assert.match(mixedModes.body.message, /cannot be enabled/i);
    } finally {
      settings.replaceSection('network', original);
    }
  });

  it('saves the recurring transport warning visibility separately from required guidance', async () => {
    const settings = getSettings();
    const original = structuredClone(settings.network);
    try {
      const response = await request(app)
        .post('/settings/network')
        .send({ tls: { showLoginTransportWarning: false } });
      assert.equal(response.status, 200);
      assert.equal(settings.network.tls.showLoginTransportWarning, false);
      assert.equal(settings.network.tls.showProvidedCertificateNotice, true);
    } finally {
      settings.network = original;
    }
  });

  it('validates persisted HTTPS listener settings', () => {
    const settings = getSettings();
    const invalid = parseTlsSettingsBody(
      {
        tls: {
          mode: 'self-signed',
          httpsPort: 5055,
          hosts: 'not a hostname',
        },
      },
      settings.network.tls
    );

    assert.ok('error' in invalid);
    assert.match(invalid.error, /hostname|port/i);
  });

  it('preserves omitted proxy fields and persists explicit clears', async () => {
    const settings = getSettings();
    const original = structuredClone(settings.network);
    settings.network.proxy = {
      enabled: false,
      hostname: 'proxy.local',
      port: 8080,
      useSsl: true,
      user: 'stored-user',
      password: 'stored-password',
      bypassFilter: 'localhost',
      bypassLocalAddresses: true,
    };
    const saveMock = mock.method(settings, 'save', async () => undefined);

    try {
      const enableRes = await request(app)
        .post('/settings/network')
        .send({ proxy: { enabled: true } });
      assert.strictEqual(enableRes.status, 200);
      assert.strictEqual(settings.network.proxy.hostname, 'proxy.local');
      assert.strictEqual(settings.network.proxy.port, 8080);
      assert.strictEqual(settings.network.proxy.useSsl, true);

      const clearRes = await request(app)
        .post('/settings/network')
        .send({
          proxy: {
            enabled: false,
            hostname: '',
            user: '',
            password: null,
            bypassFilter: '',
          },
        });
      assert.strictEqual(clearRes.status, 200);
      assert.strictEqual(settings.network.proxy.hostname, '');
      assert.strictEqual(settings.network.proxy.user, '');
      assert.strictEqual(settings.network.proxy.password, '');
      assert.strictEqual(settings.network.proxy.bypassFilter, '');
      assert.strictEqual(settings.network.proxy.port, 8080);
      assert.strictEqual(saveMock.mock.callCount(), 2);
    } finally {
      settings.replaceSection('network', original);
    }
  });

  it('rejects malformed network DNS and timeout settings before saving', async () => {
    const settings = getSettings();
    const saveMock = mock.method(settings, 'save', async () => undefined);

    const dnsShapeRes = await request(app)
      .post('/settings/network')
      .send({ dnsCache: [] });
    const dnsTtlRes = await request(app)
      .post('/settings/network')
      .send({ dnsCache: { forceMaxTtl: 999999 } });
    const timeoutRes = await request(app)
      .post('/settings/network')
      .send({ apiRequestTimeout: 999999 });

    assert.strictEqual(dnsShapeRes.status, 400);
    assert.match(dnsShapeRes.body.message, /dnsCache must be an object/);
    assert.strictEqual(dnsTtlRes.status, 400);
    assert.match(
      dnsTtlRes.body.message,
      /dnsCache.forceMaxTtl must be a valid number/
    );
    assert.strictEqual(timeoutRes.status, 400);
    assert.match(
      timeoutRes.body.message,
      /apiRequestTimeout must be a valid number/
    );
    assert.strictEqual(saveMock.mock.callCount(), 0);
  });

  it('accepts the disabled DNS cache maximum TTL sentinel', async () => {
    const settings = getSettings();
    mock.method(settings, 'save', async () => undefined);

    const res = await request(app)
      .post('/settings/network')
      .send({ dnsCache: { enabled: false, forceMinTtl: 0, forceMaxTtl: -1 } });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.dnsCache.forceMaxTtl, -1);
  });

  it('rejects malformed media server settings bodies before external work', async () => {
    const settings = getSettings();
    const saveMock = mock.method(settings, 'save', async () => undefined);

    const plexRes = await request(app).post('/settings/plex').send([]);
    const jellyfinRes = await request(app).post('/settings/jellyfin').send([]);

    assert.strictEqual(plexRes.status, 400);
    assert.match(plexRes.body.message, /Settings body must be an object/);
    assert.strictEqual(jellyfinRes.status, 400);
    assert.match(jellyfinRes.body.message, /Settings body must be an object/);
    assert.strictEqual(saveMock.mock.callCount(), 0);
  });

  it('keeps Plex library GET requests read-only', async () => {
    const settings = getSettings();
    settings.plex.libraries[0].enabled = true;
    const saveMock = mock.method(settings, 'save', async () => undefined);

    const res = await request(app)
      .get('/settings/plex/library')
      .query({ enable: settings.plex.libraries[0].id });

    assert.strictEqual(res.status, 400);
    assert.strictEqual(settings.plex.libraries[0].enabled, true);
    assert.strictEqual(saveMock.mock.callCount(), 0);
  });

  it('rejects malformed Plex library update bodies', async () => {
    const syncMock = mock.method(
      PlexAPI.prototype,
      'syncLibraries',
      async () => []
    );
    const arrayRes = await request(app)
      .post('/settings/plex/library')
      .send({ sync: true, enable: ['1', '2'] });
    const res = await request(app)
      .post('/settings/plex/library')
      .send({ sync: 'yes' });

    assert.strictEqual(arrayRes.status, 400);
    assert.strictEqual(syncMock.mock.callCount(), 0);
    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /Sync must be a boolean/);
  });

  it('keeps Plex library reclassification reachable through the OpenAPI validator', async () => {
    const settings = getSettings();
    settings.plex.libraries = [
      { id: 'music', name: 'Music', enabled: true, type: 'music' },
    ];

    const res = await request(createOpenApiValidatedApp())
      .put('/api/v1/settings/plex/library/music/type')
      .send({ type: 'book' });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body[0].type, 'book');
  });

  it('keeps the independent Jellyfin bridge switch reachable through OpenAPI', async () => {
    const settings = getSettings();
    settings.jellyfin.serverId = 'test-jellyfin-server';
    settings.jellyfin.bridgeLoginEnabled = false;
    settings.jellyfin.bridgeLoginGeneration = 4;
    settings.main.mediaServerType = MediaServerType.PLEX;
    settings.main.mediaServerLogin = true;

    const wrongMediaServer = await request(createOpenApiValidatedApp())
      .post('/api/v1/settings/jellyfin/bridge-login')
      .send({ enabled: true });
    assert.strictEqual(wrongMediaServer.status, 400);
    assert.strictEqual(settings.jellyfin.bridgeLoginEnabled, false);
    assert.strictEqual(settings.jellyfin.bridgeLoginGeneration, 4);

    settings.main.mediaServerType = MediaServerType.JELLYFIN;
    settings.main.mediaServerLogin = false;

    const mediaServerLoginDisabled = await request(createOpenApiValidatedApp())
      .post('/api/v1/settings/jellyfin/bridge-login')
      .send({ enabled: true });
    assert.strictEqual(mediaServerLoginDisabled.status, 400);
    assert.match(
      mediaServerLoginDisabled.body.message,
      /enable media-server sign-in/i
    );
    assert.strictEqual(settings.jellyfin.bridgeLoginEnabled, false);
    assert.strictEqual(settings.jellyfin.bridgeLoginGeneration, 4);

    settings.main.mediaServerLogin = true;

    const res = await request(createOpenApiValidatedApp())
      .post('/api/v1/settings/jellyfin/bridge-login')
      .send({ enabled: true });

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, { bridgeLoginEnabled: true });
    assert.strictEqual(settings.jellyfin.bridgeLoginEnabled, true);
    assert.strictEqual(settings.jellyfin.bridgeLoginGeneration, 5);

    const unchanged = await request(createOpenApiValidatedApp())
      .post('/api/v1/settings/jellyfin/bridge-login')
      .send({ enabled: true });
    assert.strictEqual(unchanged.status, 200);
    assert.strictEqual(settings.jellyfin.bridgeLoginGeneration, 5);

    const disabled = await request(createOpenApiValidatedApp())
      .post('/api/v1/settings/jellyfin/bridge-login')
      .send({ enabled: false });
    assert.strictEqual(disabled.status, 200);
    assert.strictEqual(settings.jellyfin.bridgeLoginGeneration, 6);

    const jellyfinSettings = await request(app).get('/settings/jellyfin');
    assert.strictEqual(jellyfinSettings.status, 200);
    assert.strictEqual(jellyfinSettings.body.bridgeLoginGeneration, undefined);
  });

  it('supports switching an audiobook library back to Music', async () => {
    const settings = getSettings();
    settings.plex.libraries = [
      { id: 'audiobooks', name: 'Audiobooks', enabled: true, type: 'book' },
    ];

    const res = await request(createOpenApiValidatedApp())
      .put('/api/v1/settings/plex/library/audiobooks/type')
      .send({ type: 'music' });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body[0].type, 'music');
  });

  it('keeps Jellyfin library GET requests read-only', async () => {
    const settings = getSettings();
    settings.jellyfin.libraries[0].enabled = true;
    const saveMock = mock.method(settings, 'save', async () => undefined);

    const res = await request(app)
      .get('/settings/jellyfin/library')
      .query({ enable: settings.jellyfin.libraries[0].id });

    assert.strictEqual(res.status, 400);
    assert.strictEqual(settings.jellyfin.libraries[0].enabled, true);
    assert.strictEqual(saveMock.mock.callCount(), 0);
  });

  it('rejects malformed Jellyfin library update bodies', async () => {
    const libraryMock = mock.method(
      JellyfinAPI.prototype,
      'getLibraries',
      async () => []
    );
    const arrayRes = await request(app)
      .post('/settings/jellyfin/library')
      .send({ sync: true, enable: ['1', '2'] });
    const res = await request(app)
      .post('/settings/jellyfin/library')
      .send({ sync: 'yes' });

    assert.strictEqual(arrayRes.status, 400);
    assert.strictEqual(libraryMock.mock.callCount(), 0);
    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /Sync must be a boolean/);
  });

  it('preserves enabled Jellyfin libraries when the provider renames them', async () => {
    const settings = getSettings();
    settings.jellyfin.libraries = [
      {
        id: '2',
        name: 'Previous Shows',
        enabled: true,
        type: 'show',
        lastScan: 1790000000000,
      },
    ];
    mock.method(JellyfinAPI.prototype, 'getLibraries', async () => [
      {
        key: '2',
        title: 'Renamed Shows',
        type: 'show',
        agent: 'jellyfin',
      },
    ]);

    const res = await request(app)
      .post('/settings/jellyfin/library')
      .send({ sync: true, enable: '2' });

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, [
      {
        id: '2',
        name: 'Renamed Shows',
        enabled: true,
        type: 'show',
        lastScan: 1790000000000,
      },
    ]);
  });

  it('rejects string scanner commands', async () => {
    const plexRes = await request(app)
      .post('/settings/plex/sync')
      .send({ start: 'true' });
    const jellyfinRes = await request(app)
      .post('/settings/jellyfin/sync')
      .send({ cancel: 'true' });

    assert.strictEqual(plexRes.status, 400);
    assert.match(plexRes.body.message, /Start must be a boolean/);
    assert.strictEqual(jellyfinRes.status, 400);
    assert.match(jellyfinRes.body.message, /Cancel must be a boolean/);
  });

  it('rejects malformed scanner command bodies', async () => {
    const plexRes = await request(app).post('/settings/plex/sync').send([]);
    const jellyfinRes = await request(app)
      .post('/settings/jellyfin/sync')
      .send([]);

    assert.strictEqual(plexRes.status, 400);
    assert.match(plexRes.body.message, /Settings body must be an object/);
    assert.strictEqual(jellyfinRes.status, 400);
    assert.match(jellyfinRes.body.message, /Settings body must be an object/);
  });

  it('coalesces and tracks manual scanner starts through completion', async () => {
    let releaseScan!: () => void;
    let markEntered!: () => void;
    const heldScan = new Promise<void>((resolve) => {
      releaseScan = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const runMock = mock.method(plexFullScanner, 'run', () => {
      markEntered();
      return heldScan;
    });

    try {
      const [first, second] = await Promise.all([
        request(app).post('/settings/plex/sync').send({ start: true }),
        request(app).post('/settings/plex/sync').send({ start: true }),
      ]);
      await entered;

      assert.strictEqual(first.status, 200);
      assert.strictEqual(second.status, 200);
      assert.strictEqual(runMock.mock.callCount(), 1);
      assert.strictEqual(isTrackedJobRunning('Plex Full Library Scan'), true);

      let drained = false;
      const drain = waitForActiveJobs().then(() => {
        drained = true;
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      assert.strictEqual(drained, false);

      releaseScan();
      await drain;
      assert.strictEqual(isTrackedJobRunning('Plex Full Library Scan'), false);
    } finally {
      releaseScan();
      await waitForActiveJobs();
    }
  });

  it('rejects malformed metadata test bodies before provider calls', async () => {
    const arrayRes = await request(app)
      .post('/settings/metadatas/test')
      .send([]);
    const flagRes = await request(app)
      .post('/settings/metadatas/test')
      .send({ tmdb: 'true' });
    const musicFlagRes = await request(app)
      .post('/settings/metadatas/test')
      .send({ coverartarchive: 'true' });

    assert.strictEqual(arrayRes.status, 400);
    assert.match(arrayRes.body.error, /Invalid metadata test settings/);
    assert.strictEqual(flagRes.status, 400);
    assert.match(flagRes.body.error, /Metadata test flags must be booleans/);
    assert.strictEqual(musicFlagRes.status, 400);
    assert.match(
      musicFlagRes.body.error,
      /Metadata test flags must be booleans/
    );
  });

  it('persists bounded Cover Art Archive limits', async () => {
    const settings = getSettings();
    const originalSettings = structuredClone(settings.musicMetadataSettings);

    try {
      const invalid = await request(app)
        .put('/settings/metadatas/music')
        .send({ maxConcurrentRequests: 6, maxRequestsPerSecond: 10 });
      assert.strictEqual(invalid.status, 400);

      const saved = await request(app)
        .put('/settings/metadatas/music')
        .send({ maxConcurrentRequests: 2, maxRequestsPerSecond: 10 });
      assert.strictEqual(saved.status, 200);
      assert.deepStrictEqual(saved.body, {
        success: true,
        maxConcurrentRequests: 2,
        maxRequestsPerSecond: 10,
      });

      const loaded = await request(app).get('/settings/metadatas/music');
      assert.strictEqual(loaded.status, 200);
      assert.deepStrictEqual(loaded.body, {
        maxConcurrentRequests: 2,
        maxRequestsPerSecond: 10,
      });
    } finally {
      await settings.persistSection('musicMetadataSettings', originalSettings);
    }
  });

  it('tests MusicBrainz and Cover Art Archive without testing other providers', async () => {
    const musicBrainzTest = mock.method(
      MusicBrainz.prototype,
      'testConnection',
      async () => undefined
    );
    const coverArtArchiveTest = mock.method(
      CoverArtArchive.prototype,
      'testConnection',
      async () => undefined
    );

    const response = await request(app)
      .post('/settings/metadatas/test')
      .send({ musicbrainz: true, coverartarchive: true });

    assert.strictEqual(response.status, 200);
    assert.deepStrictEqual(response.body.tests, {
      tmdb: 'not tested',
      tvdb: 'not tested',
      musicbrainz: 'ok',
      coverartarchive: 'ok',
    });
    assert.strictEqual(musicBrainzTest.mock.callCount(), 1);
    assert.strictEqual(coverArtArchiveTest.mock.callCount(), 1);
  });

  it('keeps music metadata settings and provider tests aligned with OpenAPI', async () => {
    const validatedApp = createOpenApiValidatedApp();
    const settings = getSettings();
    const originalSettings = structuredClone(settings.musicMetadataSettings);
    const musicBrainzTest = mock.method(
      MusicBrainz.prototype,
      'testConnection',
      async () => undefined
    );
    const coverArtArchiveTest = mock.method(
      CoverArtArchive.prototype,
      'testConnection',
      async () => undefined
    );

    try {
      const current = await request(validatedApp).get(
        '/api/v1/settings/metadatas/music'
      );
      assert.strictEqual(current.status, 200);
      assert.deepStrictEqual(current.body, originalSettings.coverArtArchive);

      const updated = await request(validatedApp)
        .put('/api/v1/settings/metadatas/music')
        .send({ maxConcurrentRequests: 3, maxRequestsPerSecond: 12 });
      assert.strictEqual(updated.status, 200);
      assert.strictEqual(updated.body.success, true);

      const tested = await request(validatedApp)
        .post('/api/v1/settings/metadatas/test')
        .send({ musicbrainz: true, coverartarchive: true });
      assert.strictEqual(tested.status, 200);
      assert.strictEqual(tested.body.tests.musicbrainz, 'ok');
      assert.strictEqual(tested.body.tests.coverartarchive, 'ok');
      assert.strictEqual(musicBrainzTest.mock.callCount(), 1);
      assert.strictEqual(coverArtArchiveTest.mock.callCount(), 1);
    } finally {
      await settings.persistSection('musicMetadataSettings', originalSettings);
    }
  });

  it('rejects malformed log search values before reading logs', async () => {
    const res = await request(app).get(
      '/settings/logs?search=error&search=warn'
    );

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /Search must be a string/);
  });

  it('rejects unknown log filters before reading logs', async () => {
    const res = await request(app).get('/settings/logs?filter=trace');

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /Filter must be valid/);
  });

  it('bounds and redacts parsed log records', () => {
    const validLine = JSON.stringify({
      timestamp: '2026-01-01T00:00:00.000Z',
      level: 'error',
      message: 'failed with token',
      apiKey: 'super-secret',
    });
    const oversizedLine = JSON.stringify({
      level: 'error',
      message: 'x'.repeat(70 * 1024),
    });
    const malformedShape = JSON.stringify({
      level: 'error',
      message: { nested: 'not a string' },
    });

    const logs = parseLogMessages(
      [validLine, oversizedLine, malformedShape, 'not-json'].join('\n'),
      ['error']
    );

    assert.strictEqual(logs.length, 1);
    assert.deepStrictEqual(logs[0].data, { apiKey: '[REDACTED]' });
  });

  it('bounds deep log search traversal', () => {
    let nested: Record<string, unknown> = { value: 'too-deep' };
    for (let i = 0; i < 20; i += 1) {
      nested = { nested };
    }

    const values = deepLogValueStrings(nested, 8, 5);

    assert.deepStrictEqual(values, []);
  });

  it('rejects malformed webhook notification bodies before persistence', async () => {
    const missingOptions = await request(app)
      .post('/settings/notifications/webhook')
      .send({ enabled: false, types: 0 });
    const stringEnabled = await request(app)
      .post('/settings/notifications/webhook')
      .send({
        enabled: 'false',
        types: 0,
        options: {
          webhookUrl: 'https://example.com/webhook',
          jsonPayload: '{}',
        },
      });
    const scalarPayload = await request(app)
      .post('/settings/notifications/webhook')
      .send({
        enabled: false,
        types: 0,
        options: {
          webhookUrl: 'https://example.com/webhook',
          jsonPayload: 'null',
        },
      });
    const oversizedAuthHeader = await request(app)
      .post('/settings/notifications/webhook')
      .send({
        enabled: false,
        types: 0,
        options: {
          webhookUrl: 'https://example.com/webhook',
          jsonPayload: '{}',
          authHeader: 'x'.repeat(4097),
        },
      });

    assert.strictEqual(missingOptions.status, 400);
    assert.match(
      missingOptions.body.message,
      /Webhook options must be an object/
    );
    assert.strictEqual(stringEnabled.status, 400);
    assert.match(stringEnabled.body.message, /Enabled must be a boolean/);
    assert.strictEqual(scalarPayload.status, 400);
    assert.match(scalarPayload.body.message, /root must be an object or array/);
    assert.strictEqual(oversizedAuthHeader.status, 400);
    assert.match(oversizedAuthHeader.body.message, /Auth header must be 4096/);
  });

  it('returns a recoverable payload when persisted webhook JSON is corrupt', async () => {
    const settings = getSettings();
    const originalPayload =
      settings.notifications.agents.webhook.options.jsonPayload;
    settings.notifications.agents.webhook.options.jsonPayload = 'corrupt';

    try {
      const res = await request(app).get('/settings/notifications/webhook');

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.options.jsonPayload, '{}');
    } finally {
      settings.notifications.agents.webhook.options.jsonPayload =
        originalPayload;
    }
  });

  it('persists normalized webhook notification bodies', async () => {
    const res = await request(app)
      .post('/settings/notifications/webhook')
      .send({
        enabled: false,
        embedPoster: true,
        types: 7,
        options: {
          webhookUrl: 'https://example.com/webhook',
          jsonPayload: '{}',
          authHeader: 'Bearer test',
          customHeaders: [{ key: 'X-Test', value: 'ok' }],
          supportVariables: true,
        },
      });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(
      getSettings().notifications.agents.webhook.enabled,
      false
    );
    assert.strictEqual(getSettings().notifications.agents.webhook.types, 7);
    assert.deepStrictEqual(
      getSettings().notifications.agents.webhook.options.customHeaders,
      [{ key: 'X-Test', value: 'ok' }]
    );
  });

  it('redacts and preserves webhook custom header values by header name', async () => {
    const settings = getSettings();
    settings.notifications.agents.webhook = {
      enabled: true,
      embedPoster: false,
      types: 1,
      options: {
        webhookUrl: 'https://example.com/webhook',
        jsonPayload: Buffer.from(JSON.stringify('{}')).toString('base64'),
        authHeader: 'Bearer stored-auth',
        customHeaders: [
          { key: 'X-First', value: 'first-secret' },
          { key: 'X-Second', value: 'second-secret' },
        ],
        supportVariables: false,
      },
    };

    const getRes = await request(app).get('/settings/notifications/webhook');
    assert.strictEqual(getRes.status, 200);
    assert.strictEqual(getRes.body.options.webhookUrl, '[REDACTED]');
    assert.strictEqual(getRes.body.options.authHeader, '[REDACTED]');
    assert.deepStrictEqual(getRes.body.options.customHeaders, [
      { key: 'X-First', value: '[REDACTED]' },
      { key: 'X-Second', value: '[REDACTED]' },
    ]);

    const saveRes = await request(app)
      .post('/settings/notifications/webhook')
      .send({
        enabled: true,
        embedPoster: false,
        types: 1,
        options: {
          webhookUrl: '[REDACTED]',
          jsonPayload: '{}',
          authHeader: '[REDACTED]',
          customHeaders: [
            { key: 'X-Second', value: '[REDACTED]' },
            { key: 'X-First', value: '[REDACTED]' },
          ],
          supportVariables: false,
        },
      });

    assert.strictEqual(saveRes.status, 200);
    assert.strictEqual(
      settings.notifications.agents.webhook.options.webhookUrl,
      'https://example.com/webhook'
    );
    assert.deepStrictEqual(
      settings.notifications.agents.webhook.options.customHeaders,
      [
        { key: 'X-Second', value: 'second-secret' },
        { key: 'X-First', value: 'first-secret' },
      ]
    );
  });

  it('rejects malformed Gotify and ntfy notification bodies before persistence', async () => {
    const gotifyRes = await request(app)
      .post('/settings/notifications/gotify')
      .send({
        enabled: 'false',
        types: 0,
        options: { url: 'https://example.com/gotify' },
      });
    const ntfyRes = await request(app)
      .post('/settings/notifications/ntfy')
      .send({
        enabled: false,
        types: '1',
        options: { url: 'https://example.com/ntfy' },
      });

    assert.strictEqual(gotifyRes.status, 400);
    assert.match(gotifyRes.body.message, /Enabled must be a boolean/);
    assert.strictEqual(ntfyRes.status, 400);
    assert.match(ntfyRes.body.message, /Notification types must be valid/);
  });

  it('rejects malformed Gotify and ntfy notification options before persistence', async () => {
    const gotifyTokenRes = await request(app)
      .post('/settings/notifications/gotify')
      .send({
        enabled: false,
        types: 0,
        options: {
          url: 'https://example.com/gotify',
          token: 123,
          priority: 5,
        },
      });
    const gotifyPriorityRes = await request(app)
      .post('/settings/notifications/gotify')
      .send({
        enabled: false,
        types: 0,
        options: {
          url: 'https://example.com/gotify',
          token: 'token',
          priority: 1001,
        },
      });
    const ntfyAuthRes = await request(app)
      .post('/settings/notifications/ntfy')
      .send({
        enabled: false,
        types: 0,
        options: {
          url: 'https://example.com/ntfy',
          topic: 'topic',
          authMethodToken: 'true',
        },
      });
    const gotifyLocaleRes = await request(app)
      .post('/settings/notifications/gotify')
      .send({
        enabled: false,
        types: 0,
        options: {
          url: 'https://example.com/gotify',
          locale: 'not-a-locale',
        },
      });

    assert.strictEqual(gotifyTokenRes.status, 400);
    assert.match(gotifyTokenRes.body.message, /Gotify token must be a string/);
    assert.strictEqual(gotifyPriorityRes.status, 400);
    assert.match(
      gotifyPriorityRes.body.message,
      /Gotify priority must be an integer/
    );
    assert.strictEqual(ntfyAuthRes.status, 400);
    assert.match(
      ntfyAuthRes.body.message,
      /ntfy authMethodToken must be a boolean/
    );
    assert.strictEqual(gotifyLocaleRes.status, 400);
    assert.match(gotifyLocaleRes.body.message, /locale must be a supported/);
  });

  it('persists normalized Gotify and ntfy notification bodies', async () => {
    const gotifyRes = await request(app)
      .post('/settings/notifications/gotify')
      .send({
        enabled: false,
        embedPoster: true,
        types: 3,
        options: {
          url: 'https://example.com/gotify',
          token: 'token',
          priority: 5,
          locale: 'en',
          unexpected: { retained: false },
        },
      });
    const ntfyRes = await request(app)
      .post('/settings/notifications/ntfy')
      .send({
        enabled: false,
        embedPoster: false,
        types: 4,
        options: {
          url: 'https://example.com/ntfy',
          topic: 'topic',
          tags: 'bell,house',
          locale: 'en',
          unexpected: { retained: false },
        },
      });

    assert.strictEqual(gotifyRes.status, 200);
    assert.strictEqual(ntfyRes.status, 200);
    assert.strictEqual(
      getSettings().notifications.agents.gotify.enabled,
      false
    );
    assert.strictEqual(getSettings().notifications.agents.gotify.types, 3);
    assert.strictEqual(getSettings().notifications.agents.ntfy.enabled, false);
    assert.strictEqual(getSettings().notifications.agents.ntfy.types, 4);
    assert.deepStrictEqual(getSettings().notifications.agents.gotify.options, {
      url: 'https://example.com/gotify',
      token: 'token',
      priority: 5,
      locale: 'en',
    });
    assert.deepStrictEqual(getSettings().notifications.agents.ntfy.options, {
      url: 'https://example.com/ntfy',
      topic: 'topic',
      tags: 'bell,house',
      locale: 'en',
    });
  });

  it('rejects malformed Discord and Slack notification bodies before persistence', async () => {
    const discordRes = await request(app)
      .post('/settings/notifications/discord')
      .send({
        enabled: 'false',
        types: 0,
        options: { webhookUrl: 'https://example.com/discord' },
      });
    const slackRes = await request(app)
      .post('/settings/notifications/slack')
      .send({
        enabled: false,
        types: 0,
        options: { webhookUrl: 123 },
      });
    const discordOptionRes = await request(app)
      .post('/settings/notifications/discord')
      .send({
        enabled: false,
        types: 0,
        options: {
          webhookUrl: 'https://example.com/discord',
          botUsername: 123,
        },
      });

    assert.strictEqual(discordRes.status, 400);
    assert.match(discordRes.body.message, /Enabled must be a boolean/);
    assert.strictEqual(slackRes.status, 400);
    assert.match(slackRes.body.message, /Slack webhook URL must be a string/);
    assert.strictEqual(discordOptionRes.status, 400);
    assert.match(discordOptionRes.body.message, /botUsername must be a string/);
  });

  it('persists normalized Discord and Slack notification bodies', async () => {
    const discordRes = await request(app)
      .post('/settings/notifications/discord')
      .send({
        enabled: false,
        embedPoster: true,
        types: 5,
        options: {
          webhookUrl: 'https://example.com/discord',
          botUsername: 'Seerr',
          webhookThreadId: '123456789',
          enableMentions: false,
          locale: 'en',
          useUserLocale: false,
          unexpected: { retained: false },
        },
      });
    const slackRes = await request(app)
      .post('/settings/notifications/slack')
      .send({
        enabled: false,
        embedPoster: false,
        types: 6,
        options: {
          webhookUrl: 'https://example.com/slack',
          locale: 'en',
          unexpected: { retained: false },
        },
      });

    assert.strictEqual(discordRes.status, 200);
    assert.strictEqual(slackRes.status, 200);
    assert.strictEqual(
      getSettings().notifications.agents.discord.enabled,
      false
    );
    assert.strictEqual(getSettings().notifications.agents.discord.types, 5);
    assert.strictEqual(getSettings().notifications.agents.slack.enabled, false);
    assert.strictEqual(getSettings().notifications.agents.slack.types, 6);
    assert.deepStrictEqual(getSettings().notifications.agents.discord.options, {
      webhookUrl: 'https://example.com/discord',
      botUsername: 'Seerr',
      webhookThreadId: '123456789',
      enableMentions: false,
      locale: 'en',
      useUserLocale: false,
    });
    assert.deepStrictEqual(getSettings().notifications.agents.slack.options, {
      webhookUrl: 'https://example.com/slack',
      locale: 'en',
      requestActionsEnabled: false,
      workspaceId: '',
      signingSecret: '',
      requestManagerMappings: '',
    });
  });

  it('validates, redacts, and preserves Slack request action settings', async () => {
    const settings = getSettings();
    const original = structuredClone(settings.notifications.agents.slack);

    try {
      const configured = await request(app)
        .post('/settings/notifications/slack')
        .send({
          enabled: false,
          embedPoster: true,
          types: 0,
          options: {
            webhookUrl: '',
            locale: 'en',
            requestActionsEnabled: true,
            workspaceId: 'T123456',
            signingSecret: 'slack-signing-secret-value-123456',
            requestManagerMappings: 'U123456=1',
          },
        });
      const getResponse = await request(app).get(
        '/settings/notifications/slack'
      );
      const legacyClientSave = await request(app)
        .post('/settings/notifications/slack')
        .send({
          enabled: false,
          embedPoster: true,
          types: 0,
          options: { webhookUrl: '', locale: 'en' },
        });
      const nonManager = await request(app)
        .post('/settings/notifications/slack')
        .send({
          enabled: false,
          embedPoster: true,
          types: 0,
          options: {
            webhookUrl: '',
            locale: 'en',
            requestActionsEnabled: true,
            workspaceId: 'T123456',
            signingSecret: 'slack-signing-secret-value-123456',
            requestManagerMappings: 'U123456=2',
          },
        });

      assert.strictEqual(configured.status, 200);
      assert.strictEqual(getResponse.status, 200);
      assert.strictEqual(getResponse.body.options.signingSecret, '[REDACTED]');
      assert.notEqual(
        JSON.stringify(getResponse.body),
        JSON.stringify(settings.notifications.agents.slack)
      );
      assert.strictEqual(legacyClientSave.status, 200);
      assert.strictEqual(
        settings.notifications.agents.slack.options.requestActionsEnabled,
        true
      );
      assert.strictEqual(
        settings.notifications.agents.slack.options.signingSecret,
        'slack-signing-secret-value-123456'
      );
      assert.strictEqual(nonManager.status, 400);
      assert.match(nonManager.body.message, /request management permission/);
    } finally {
      settings.notifications.agents.slack = original;
    }
  });

  it('restores notification settings when persistence fails', async () => {
    const settings = getSettings();
    const original = settings.notifications;
    mock.method(settings, 'save', async () => {
      throw new Error('Disk write failed');
    });

    const res = await request(app)
      .post('/settings/notifications/discord')
      .send({
        enabled: false,
        embedPoster: false,
        types: 5,
        options: {
          webhookUrl: 'https://example.com/discord',
          enableMentions: false,
          locale: 'en',
          useUserLocale: false,
        },
      });

    assert.strictEqual(res.status, 500);
    assert.strictEqual(settings.notifications, original);
  });

  it('restores redacted Discord and Slack URLs before validation', async () => {
    const settings = getSettings();
    settings.notifications.agents.discord.options.webhookUrl =
      'https://example.com/discord';
    settings.notifications.agents.slack.options.webhookUrl =
      'https://example.com/slack';

    const discordRes = await request(app)
      .post('/settings/notifications/discord')
      .send({
        enabled: true,
        embedPoster: false,
        types: 1,
        options: { webhookUrl: '[REDACTED]' },
      });
    const slackRes = await request(app)
      .post('/settings/notifications/slack')
      .send({
        enabled: true,
        embedPoster: false,
        types: 1,
        options: { webhookUrl: '[REDACTED]' },
      });

    assert.strictEqual(discordRes.status, 200);
    assert.strictEqual(slackRes.status, 200);
    assert.strictEqual(
      settings.notifications.agents.discord.options.webhookUrl,
      'https://example.com/discord'
    );
    assert.strictEqual(
      settings.notifications.agents.slack.options.webhookUrl,
      'https://example.com/slack'
    );
  });

  it('resolves redacted notification credentials from the persistence snapshot', async () => {
    const settings = getSettings();
    settings.notifications.agents.telegram.options.botAPI = 'rotated-token';

    await persistNotificationAgent('telegram', {
      enabled: false,
      embedPoster: false,
      types: 1,
      options: {
        botAPI: '[REDACTED]',
        chatId: 'chat',
        messageThreadId: '',
        sendSilently: false,
      },
    });

    assert.strictEqual(
      settings.notifications.agents.telegram.options.botAPI,
      'rotated-token'
    );
  });

  it('restores redacted notification credentials for test sends', async () => {
    const settings = getSettings();
    settings.notifications.agents.discord.options.webhookUrl =
      'https://example.com/discord';
    const sendMock = mock.method(
      DiscordAgent.prototype,
      'send',
      async () => true
    );
    const authenticatedApp = createApp(
      new User({
        id: 1,
        email: 'admin@seerr.dev',
        username: 'admin',
        permissions: Permission.ADMIN,
        settings: new UserSettings({ locale: 'en' }),
      })
    );

    const res = await request(authenticatedApp)
      .post('/settings/notifications/discord/test')
      .send({
        enabled: true,
        embedPoster: false,
        types: 1,
        options: { webhookUrl: '[REDACTED]' },
      });

    assert.strictEqual(res.status, 204, JSON.stringify(res.body));
    assert.strictEqual(sendMock.mock.callCount(), 1);
  });

  it('rejects malformed remaining notification bodies before persistence', async () => {
    const telegramRes = await request(app)
      .post('/settings/notifications/telegram')
      .send({
        enabled: 'false',
        types: 0,
        options: {
          botAPI: 'token',
          chatId: 'chat',
          messageThreadId: '',
          sendSilently: false,
        },
      });
    const pushbulletRes = await request(app)
      .post('/settings/notifications/pushbullet')
      .send({
        enabled: false,
        types: 0,
        options: { accessToken: 123 },
      });
    const pushoverRes = await request(app)
      .post('/settings/notifications/pushover')
      .send({
        enabled: false,
        types: '0',
        options: {
          accessToken: 'token',
          userToken: 'user',
          sound: 'pushover',
        },
      });
    const emailRes = await request(app)
      .post('/settings/notifications/email')
      .send({
        enabled: false,
        types: 0,
        options: {
          userEmailRequired: false,
          emailFrom: 'test@example.com',
          smtpHost: 'smtp.example.com',
          smtpPort: '587',
          secure: false,
          ignoreTls: false,
          requireTls: false,
          allowSelfSigned: false,
          senderName: 'Seerr',
        },
      });
    const webpushRes = await request(app)
      .post('/settings/notifications/webpush')
      .send({ enabled: false, types: 0 });

    assert.strictEqual(telegramRes.status, 400);
    assert.match(telegramRes.body.message, /Enabled must be a boolean/);
    assert.strictEqual(pushbulletRes.status, 400);
    assert.match(pushbulletRes.body.message, /accessToken must be a string/);
    assert.strictEqual(pushoverRes.status, 400);
    assert.match(pushoverRes.body.message, /Notification types must be valid/);
    assert.strictEqual(emailRes.status, 400);
    assert.match(
      emailRes.body.message,
      /smtpPort must be an integer between 1 and 65535/
    );
    assert.strictEqual(webpushRes.status, 400);
    assert.match(webpushRes.body.message, /Web push options must be an object/);
  });

  it('rejects oversized generic notification option values before saving', async () => {
    const tokenRes = await request(app)
      .post('/settings/notifications/pushbullet')
      .send({
        enabled: false,
        types: 0,
        options: { accessToken: 'x'.repeat(4097) },
      });
    const portRes = await request(app)
      .post('/settings/notifications/email')
      .send({
        enabled: false,
        types: 0,
        options: {
          userEmailRequired: false,
          emailFrom: 'test@example.com',
          smtpHost: 'smtp.example.com',
          smtpPort: 70000,
          secure: false,
          ignoreTls: false,
          requireTls: false,
          allowSelfSigned: false,
          senderName: 'Seerr',
        },
      });

    assert.strictEqual(tokenRes.status, 400);
    assert.match(tokenRes.body.message, /accessToken must be 4096 characters/);
    assert.strictEqual(portRes.status, 400);
    assert.match(
      portRes.body.message,
      /smtpPort must be an integer between 1 and 65535/
    );
  });

  it('allowlists and bounds optional generic notification options', async () => {
    const accepted = await request(app)
      .post('/settings/notifications/telegram')
      .send({
        enabled: false,
        types: 0,
        options: {
          botAPI: 'token',
          botUsername: 'seerr_bot',
          chatId: '',
          messageThreadId: '',
          sendSilently: false,
          unexpected: { retained: false },
        },
      });
    const invalidUsername = await request(app)
      .post('/settings/notifications/telegram')
      .send({
        enabled: false,
        types: 0,
        options: {
          botAPI: 'token',
          botUsername: 123,
          chatId: '',
          messageThreadId: '',
          sendSilently: false,
        },
      });
    const oversizedChannel = await request(app)
      .post('/settings/notifications/pushbullet')
      .send({
        enabled: false,
        types: 0,
        options: {
          accessToken: 'token',
          channelTag: 'x'.repeat(4097),
        },
      });

    assert.strictEqual(accepted.status, 200);
    assert.strictEqual(invalidUsername.status, 400);
    assert.match(invalidUsername.body.message, /botUsername must be a string/);
    assert.strictEqual(oversizedChannel.status, 400);
    assert.match(oversizedChannel.body.message, /channelTag must be 4096/);
    assert.deepStrictEqual(
      getSettings().notifications.agents.telegram.options,
      {
        botAPI: 'token',
        botUsername: 'seerr_bot',
        chatId: '',
        messageThreadId: '',
        sendSilently: false,
      }
    );
  });

  it('accepts the email UI payload without notification types', async () => {
    const accepted = await request(app)
      .post('/settings/notifications/email')
      .send({
        enabled: false,
        embedPoster: false,
        options: {
          userEmailRequired: false,
          emailFrom: 'test@example.com',
          smtpHost: 'smtp.example.com',
          smtpPort: 587,
          secure: false,
          ignoreTls: false,
          requireTls: false,
          authUser: 'smtp-user',
          authPass: 'smtp-password',
          allowSelfSigned: false,
          senderName: 'Seerr',
          usePublicLogo: true,
          pgpPrivateKey: '',
          pgpPassword: '',
        },
      });
    const invalidTypes = await request(app)
      .post('/settings/notifications/email')
      .send({
        enabled: false,
        types: 'all',
        options: {
          userEmailRequired: false,
          emailFrom: 'test@example.com',
          smtpHost: 'smtp.example.com',
          smtpPort: 587,
          secure: false,
          ignoreTls: false,
          requireTls: false,
          allowSelfSigned: false,
          senderName: 'Seerr',
        },
      });

    assert.strictEqual(accepted.status, 200);
    assert.strictEqual(accepted.body.options.usePublicLogo, true);
    assert.strictEqual(invalidTypes.status, 400);
    assert.match(invalidTypes.body.message, /Notification types must be valid/);
    assert.strictEqual(
      getSettings().notifications.agents.email.options.authUser,
      'smtp-user'
    );
    assert.strictEqual(
      getSettings().notifications.agents.email.options.authPass,
      'smtp-password'
    );
  });

  it('persists normalized remaining notification bodies', async () => {
    const telegramRes = await request(app)
      .post('/settings/notifications/telegram')
      .send({
        enabled: false,
        embedPoster: true,
        types: 8,
        options: {
          botAPI: 'token',
          chatId: 'chat',
          messageThreadId: '',
          sendSilently: false,
        },
      });
    const pushbulletRes = await request(app)
      .post('/settings/notifications/pushbullet')
      .send({
        enabled: false,
        embedPoster: false,
        types: 9,
        options: { accessToken: 'token' },
      });
    const pushoverRes = await request(app)
      .post('/settings/notifications/pushover')
      .send({
        enabled: false,
        embedPoster: true,
        types: 10,
        options: {
          accessToken: 'token',
          userToken: 'user',
          sound: 'pushover',
        },
      });
    const emailRes = await request(app)
      .post('/settings/notifications/email')
      .send({
        enabled: false,
        embedPoster: false,
        types: 11,
        options: {
          userEmailRequired: false,
          emailFrom: 'test@example.com',
          smtpHost: 'smtp.example.com',
          smtpPort: 587,
          secure: false,
          ignoreTls: false,
          requireTls: false,
          allowSelfSigned: false,
          senderName: 'Seerr',
        },
      });
    const webpushRes = await request(app)
      .post('/settings/notifications/webpush')
      .send({
        enabled: false,
        embedPoster: true,
        types: 12,
        options: {},
      });

    assert.strictEqual(telegramRes.status, 200);
    assert.strictEqual(pushbulletRes.status, 200);
    assert.strictEqual(pushoverRes.status, 200);
    assert.strictEqual(emailRes.status, 200);
    assert.strictEqual(webpushRes.status, 200);
    assert.strictEqual(getSettings().notifications.agents.telegram.types, 8);
    assert.strictEqual(getSettings().notifications.agents.pushbullet.types, 9);
    assert.strictEqual(getSettings().notifications.agents.pushover.types, 10);
    assert.strictEqual(getSettings().notifications.agents.email.types, 11);
    assert.strictEqual(getSettings().notifications.agents.webpush.types, 12);
  });

  it('saves the Web Push form without an unused notification type mask', async () => {
    const response = await request(app)
      .post('/settings/notifications/webpush')
      .send({ enabled: false, embedPoster: false, options: {} });
    assert.strictEqual(response.status, 200);
    assert.strictEqual(
      getSettings().notifications.agents.webpush.embedPoster,
      false
    );

    for (const types of ['all', -1, 1.5]) {
      const invalid = await request(app)
        .post('/settings/notifications/webpush')
        .send({ enabled: false, embedPoster: true, types, options: {} });
      assert.strictEqual(invalid.status, 400);
      assert.match(invalid.body.message, /Notification types must be valid/);
    }
  });

  it('rejects oversized job IDs before lookup', async () => {
    const res = await request(app).post(
      `/settings/jobs/${'x'.repeat(129)}/run`
    );

    assert.strictEqual(res.status, 404);
  });

  it('lists and manually starts the BackIssue collection scan through the API', async () => {
    let invoked = false;
    scheduledJobs.push({
      id: 'backissue-scan',
      name: 'BackIssue Comics Scan',
      type: 'process',
      interval: 'hours',
      cronSchedule: '0 30 5 * * *',
      job: {
        invoke: () => {
          invoked = true;
        },
        nextInvocation: () => null,
      } as never,
    });

    const validatedApp = createOpenApiValidatedApp();
    const jobs = await request(validatedApp).get('/api/v1/settings/jobs');
    const run = await request(validatedApp).post(
      '/api/v1/settings/jobs/backissue-scan/run'
    );

    assert.strictEqual(jobs.status, 200);
    assert.ok(
      jobs.body.some(
        (job: { id: string; name: string }) =>
          job.id === 'backissue-scan' && job.name === 'BackIssue Comics Scan'
      )
    );
    assert.strictEqual(run.status, 200);
    assert.strictEqual(invoked, true);
  });

  it('detaches manually invoked jobs from the authorized route admission', async () => {
    const database = new FakeAdvisoryDatabase();
    const coordinator = new RequestAdmissionCoordinator(
      database.createDataSource(),
      true,
      1
    );
    mock.method(
      requestAdmissionCoordinator,
      'run',
      coordinator.run.bind(coordinator)
    );
    mock.method(
      requestAdmissionCoordinator,
      'runOutsideContext',
      coordinator.runOutsideContext.bind(coordinator)
    );
    let resume!: () => void;
    const paused = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let jobRun: Promise<void> | undefined;
    let completed = false;
    scheduledJobs.push({
      id: 'download-recovery',
      name: 'Download Recovery',
      type: 'process',
      interval: 'minutes',
      cronSchedule: '* * * * *',
      job: {
        invoke: () => {
          jobRun = (async () => {
            await paused;
            await requestAdmissionCoordinator.run(['scan-item'], async () => {
              completed = true;
            });
          })();
        },
        nextInvocation: () => null,
      } as never,
    });

    const response = await request(app).post(
      '/settings/jobs/download-recovery/run'
    );
    resume();
    await jobRun;

    assert.equal(response.status, 200);
    assert.equal(completed, true);
    assert.equal(database.connections, 2);
  });

  it('does not invoke a job that already reports running', async () => {
    let invoked = false;
    scheduledJobs.push({
      id: 'radarr-scan',
      name: 'Radarr Scan',
      type: 'process',
      interval: 'hours',
      cronSchedule: '0 0 * * *',
      job: {
        invoke: () => {
          invoked = true;
        },
        nextInvocation: () => null,
      } as never,
      running: () => true,
    });

    const res = await request(app).post('/settings/jobs/radarr-scan/run');

    assert.strictEqual(res.status, 409);
    assert.match(res.body.message, /already running/);
    assert.strictEqual(invoked, false);
  });

  it('reports and rejects control of a job leased by another instance', async () => {
    let invoked = false;
    let cancelled = false;
    scheduledJobs.push({
      id: 'radarr-scan',
      name: 'Radarr Scan',
      type: 'process',
      interval: 'hours',
      cronSchedule: '0 0 * * *',
      job: {
        invoke: () => {
          invoked = true;
        },
        nextInvocation: () => null,
      } as never,
      cancelFn: () => {
        cancelled = true;
      },
    });
    await getRepository(ScheduledJobLease).save(
      new ScheduledJobLease({
        name: 'scheduled-job:Radarr Scan',
        owner: 'another-instance',
        expiresAt: new Date(Date.now() + 60_000),
      })
    );

    const statusRes = await request(app).get('/settings/jobs');
    const runRes = await request(app).post('/settings/jobs/radarr-scan/run');
    const cancelRes = await request(app).post(
      '/settings/jobs/radarr-scan/cancel'
    );

    assert.strictEqual(statusRes.status, 200);
    assert.strictEqual(statusRes.body[0].running, true);
    assert.strictEqual(statusRes.body[0].canCancel, false);
    assert.strictEqual(runRes.status, 409);
    assert.strictEqual(cancelRes.status, 409);
    assert.match(cancelRes.body.message, /another instance/);
    assert.strictEqual(invoked, false);
    assert.strictEqual(cancelled, false);
  });

  it('reports and rejects cancellation for a running job with no handler', async () => {
    scheduledJobs.push({
      id: 'radarr-scan',
      name: 'Radarr Scan',
      type: 'process',
      interval: 'hours',
      cronSchedule: '0 0 * * *',
      scope: 'instance',
      running: () => true,
      job: { nextInvocation: () => null } as never,
    });

    const status = await request(app).get('/settings/jobs');
    assert.equal(status.status, 200);
    assert.equal(status.body[0].running, true);
    assert.equal(status.body[0].canCancel, false);
    const cancel = await request(app).post('/settings/jobs/radarr-scan/cancel');
    assert.equal(cancel.status, 409);
    assert.match(cancel.body.message, /cannot be canceled/);
  });

  it('restores the active job schedule when persistence fails', async () => {
    const settings = getSettings();
    const previousSchedule = settings.jobs['radarr-scan'].schedule;
    const job = scheduleJob(previousSchedule, () => undefined);
    assert.ok(job);
    const originalReschedule = job.reschedule.bind(job);
    const rescheduleMock = mock.method(job, 'reschedule', (spec: Spec) =>
      originalReschedule(spec)
    );
    scheduledJobs.push({
      id: 'radarr-scan',
      name: 'Radarr Scan',
      type: 'process',
      interval: 'hours',
      cronSchedule: previousSchedule,
      job,
    });
    mock.method(settings, 'save', async () => {
      throw new Error('Disk write failed');
    });

    const res = await request(app)
      .post('/settings/jobs/radarr-scan/schedule')
      .send({ schedule: '0 15 * * *' });

    assert.strictEqual(res.status, 500);
    assert.strictEqual(rescheduleMock.mock.callCount(), 2);
    assert.strictEqual(settings.jobs['radarr-scan'].schedule, previousSchedule);
    assert.strictEqual(scheduledJobs[0].cronSchedule, previousSchedule);
    job.cancel();
  });

  it('toggles a scheduled job enabled setting', async () => {
    let cancelled = false;
    scheduledJobs.push({
      id: 'download-recovery',
      name: 'Download Recovery',
      type: 'process',
      interval: 'minutes',
      cronSchedule: '0 */5 * * * *',
      job: {
        cancel: () => {
          cancelled = true;
        },
        nextInvocation: () => null,
      } as never,
    });

    const res = await request(app)
      .post('/settings/jobs/download-recovery/enabled')
      .send({ enabled: false });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.enabled, false);
    assert.strictEqual(cancelled, true);
    assert.strictEqual(getSettings().jobs['download-recovery'].enabled, false);
  });

  it('edits a disabled schedule without scheduling the job', async () => {
    const settings = getSettings();
    const previous = settings.jobs['radarr-scan'];
    const schedule = '0 30 4 * * *';
    const job = scheduleJob(previous.schedule, () => undefined);
    assert.ok(job);
    job.cancel();
    settings.jobs['radarr-scan'] = { ...previous, enabled: false };
    scheduledJobs.push({
      id: 'radarr-scan',
      name: 'Radarr Scan',
      type: 'process',
      interval: 'hours',
      cronSchedule: previous.schedule,
      job,
    });
    try {
      const response = await request(app)
        .post('/settings/jobs/radarr-scan/schedule')
        .send({ schedule });
      assert.equal(response.status, 200);
      assert.equal(response.body.enabled, false);
      assert.equal(response.body.nextExecutionTime, null);
      assert.equal(settings.jobs['radarr-scan'].schedule, schedule);

      const enabled = await request(app)
        .post('/settings/jobs/radarr-scan/enabled')
        .send({ enabled: true });
      assert.equal(enabled.status, 200);
      assert.equal(enabled.body.cronSchedule, schedule);
      assert.ok(job.nextInvocation());
    } finally {
      job.cancel();
      settings.jobs['radarr-scan'] = previous;
    }
  });

  it('keeps a job disabled when enabling fails', async () => {
    const settings = getSettings();
    const id = 'radarr-scan';
    const previous = settings.jobs[id];
    const job = scheduleJob(previous.schedule, () => undefined);
    assert.ok(job);
    job.cancel();
    const reschedule = mock.method(job, 'reschedule');
    settings.jobs[id] = { ...previous, enabled: false };
    const registration = {
      id,
      name: 'Radarr Scan',
      type: 'process',
      interval: 'hours',
      cronSchedule: 'invalid cron',
      job,
    } as const;
    scheduledJobs.push(registration);
    try {
      const enable = () =>
        request(app)
          .post('/settings/jobs/radarr-scan/enabled')
          .send({ enabled: true });
      const invalid = await enable();
      assert.equal(invalid.status, 400);
      assert.equal(settings.jobs[id].enabled, false);
      assert.equal(job.nextInvocation(), null);

      scheduledJobs[0].cronSchedule = previous.schedule;
      mock.method(settings, 'save', async () => {
        throw new Error('Disk write failed');
      });
      const failedWrite = await enable();
      assert.equal(failedWrite.status, 500);
      assert.equal(reschedule.mock.callCount(), 0);
      assert.equal(settings.jobs[id].enabled, false);
      assert.equal(job.nextInvocation(), null);
    } finally {
      job.cancel();
      settings.jobs[id] = previous;
    }
  });

  it('rejects oversized cache IDs before lookup', async () => {
    const res = await request(app).post(
      `/settings/cache/${'x'.repeat(129)}/flush`
    );

    assert.strictEqual(res.status, 404);
  });

  it('rejects prototype cache IDs instead of treating them as cache objects', async () => {
    const res = await request(app).post('/settings/cache/__proto__/flush');

    assert.strictEqual(res.status, 404);
    assert.match(res.body.message, /Cache not found/);
  });
});

describe('administrator network policy settings', () => {
  it('rejects an enabled policy that excludes the saving client and keeps the old policy', async () => {
    const result = await request(app).post('/settings/network').send({
      restrictAdministratorSignInToNetworks: true,
      administratorSignInAllowedNetworks: '192.0.2.0/24',
    });
    assert.equal(result.status, 400);
    assert.match(result.body.message, /current client IP/);
    assert.equal(
      getSettings().network.restrictAdministratorSignInToNetworks,
      false
    );
  });

  it('saves a valid local policy and rejects empty or malformed replacements', async () => {
    const result = await request(app).post('/settings/network').send({
      restrictAdministratorSignInToNetworks: true,
      administratorSignInAllowedNetworks: '127.0.0.0/8,::1',
    });
    assert.equal(result.status, 200);
    assert.equal(
      getSettings().network.restrictAdministratorSignInToNetworks,
      true
    );
    for (const network of ['', '192.0.2.1/33', 'example.com']) {
      const invalid = await request(app)
        .post('/settings/network')
        .send({ administratorSignInAllowedNetworks: network });
      assert.equal(invalid.status, 400);
    }
    assert.equal(
      getSettings().network.administratorSignInAllowedNetworks,
      '127.0.0.0/8\n::1'
    );
  });
});

describe('book language settings admission', () => {
  it('saves the Hardcover token on its own and returns it redacted', async () => {
    const settings = getSettings();
    const original = structuredClone(settings.metadataSettings);
    try {
      const saved = await request(app)
        .put('/settings/metadatas/books')
        .send({ hardcoverToken: 'hc-test-token' });
      assert.equal(saved.status, 200);
      assert.notEqual(saved.body.hardcoverToken, 'hc-test-token');
      assert.equal(settings.metadataSettings.hardcoverToken, 'hc-test-token');
      assert.deepEqual(
        saved.body.allowedLanguages,
        original.allowedBookLanguages ?? []
      );
    } finally {
      settings.metadataSettings = original;
    }
  });

  it('persists normalized restrictions without changing TV providers and can clear them', async () => {
    const settings = getSettings();
    const original = structuredClone(settings.metadataSettings);
    try {
      const saved = await request(app)
        .put('/settings/metadatas/books')
        .send({ allowedLanguages: ['ENG', 'fra', 'fre'] });
      assert.equal(saved.status, 200);
      assert.deepEqual(saved.body, {
        allowedLanguages: ['eng', 'fre'],
        listingFallback: 'interface',
        bookCatalogProvider: 'openlibrary',
        hardcoverToken: '',
      });
      assert.equal(settings.metadataSettings.tv, original.tv);
      assert.equal(settings.metadataSettings.anime, original.anime);
      assert.deepEqual(
        (await request(app).get('/settings/metadatas/books')).body,
        saved.body
      );
      assert.equal(
        (
          await request(app)
            .put('/settings/metadatas/books')
            .send({ allowedLanguages: [] })
        ).status,
        200
      );
      assert.deepEqual(
        (await request(app).get('/settings/metadatas/books')).body,
        {
          allowedLanguages: [],
          listingFallback: 'interface',
          bookCatalogProvider: 'openlibrary',
          hardcoverToken: '',
        }
      );
      // Lists can show every language again; a save without the field keeps it.
      const all = await request(app)
        .put('/settings/metadatas/books')
        .send({ allowedLanguages: [], listingFallback: 'all' });
      assert.equal(all.status, 200);
      assert.equal(
        settings.metadataSettings.bookListingLanguageFallback,
        'all'
      );
      await request(app)
        .put('/settings/metadatas/books')
        .send({ allowedLanguages: ['eng'] });
      assert.equal(
        settings.metadataSettings.bookListingLanguageFallback,
        'all'
      );
      assert.equal(
        (
          await request(app)
            .put('/settings/metadatas/books')
            .send({ allowedLanguages: [], listingFallback: 'everything' })
        ).status,
        400
      );
    } finally {
      await settings.persistSection('metadataSettings', original);
    }
  });
  it('rejects malformed restrictions and nonadministrator writes', async () => {
    for (const value of ['eng', ['eng OR *:*'], ['zzz'], [null]])
      assert.equal(
        (
          await request(app)
            .put('/settings/metadatas/books')
            .send({ allowedLanguages: value })
        ).status,
        400
      );
    const denied = createApp(
      new User({ id: 2, permissions: Permission.REQUEST })
    );
    assert.equal(
      (
        await request(denied)
          .put('/settings/metadatas/books')
          .send({ allowedLanguages: ['eng'] })
      ).status,
      403
    );
  });
});
