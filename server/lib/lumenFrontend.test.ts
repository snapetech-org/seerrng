import { User } from '@server/entity/User';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import cookieParser from 'cookie-parser';
import express from 'express';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import request from 'supertest';
import {
  mountLumenFrontend,
  redirectLockedNativeFrontend,
  shouldCheckLumenLock,
} from './lumenFrontend';

test('selected frontend, explicit native access, and setup stay reachable', async () => {
  const root = await fs.mkdtemp(
    path.join(os.tmpdir(), '.seerrng-lumen-entry-test-')
  );
  try {
    await fs.writeFile(path.join(root, 'index.html'), '<html>Lumen</html>');
    await fs.writeFile(path.join(root, 'app.js'), '/* shipped Lumen bundle */');
    let initialized = true;
    let frontend: 'native' | 'lumen' | 'external' = 'lumen';
    let enforceFrontend = false;
    let companionUrl = 'http://companion.example:5080';
    const app = express();
    app.use(cookieParser());
    mountLumenFrontend(app, {
      directory: root,
      isInitialized: () => initialized,
      frontend: () => frontend,
      enforceFrontend: () => enforceFrontend,
      companionUrl: () => companionUrl,
    });
    app.get(
      [
        '/',
        '/resetpassword/:guid',
        '/requests/status',
        '/watch-sessions/:id',
        '/movie/:id',
        '/discover/movies',
        '/profile/settings/linked-accounts',
        '/calendar',
        '/settings/:page',
      ],
      (_req, res) => res.send('Native interface')
    );
    for (const [bookmark, destination] of [
      ['/settings', '/admin/general'],
      ['/settings/main', '/admin/general'],
      ['/settings/about', '/admin/about'],
      ['/settings/categories', '/admin/categories'],
      ['/settings/discovery', '/admin/discovery'],
      ['/settings/jobs', '/admin/jobs'],
      ['/settings/library-migration', '/admin/library-migration'],
      ['/settings/logs', '/admin/logs'],
      ['/settings/metadata', '/admin/metadata'],
      ['/settings/network', '/admin/network'],
      ['/settings/plex', '/admin/media-libraries'],
      ['/settings/jellyfin', '/admin/media-libraries'],
      ['/settings/prowlarr', '/admin/prowlarr'],
      ['/settings/services', '/admin'],
      ['/settings/users', '/admin/requests#default-request-quotas'],
      ['/settings/notifications', '/admin/notifications'],
      ...[
        'apprise',
        'discord',
        'email',
        'gotify',
        'ntfy',
        'pushbullet',
        'pushover',
        'slack',
        'telegram',
        'webhook',
        'webpush',
      ].map((channel) => [
        `/settings/notifications/${channel}`,
        `/admin/notifications/${channel}`,
      ]),
    ] as const) {
      for (const prefix of ['', '/lumen']) {
        const response = await request(app).get(`${prefix}${bookmark}`);
        assert.equal(response.status, 302, bookmark);
        assert.equal(
          response.headers.location,
          `/lumen${destination}`,
          bookmark
        );
        assert.equal(response.headers['cache-control'], 'no-store');
      }
    }
    for (const [bookmark, destination] of [
      ['/discover/movies?libraryView=missing', '/movies?show=not'],
      [
        '/discover/tv/network/213?availability=4k',
        '/series?network=213&show=have&quality=4k',
      ],
      ['/discover/list/12345/?page=2', '/list/12345?page=2'],
      ['/discover/watchlist?page=3', '/watchlist/discover?page=3'],
    ]) {
      const response = await request(app).get(`/lumen${bookmark}`);
      assert.equal(response.status, 302);
      assert.equal(response.headers.location, `/lumen${destination}`);
      assert.equal(response.headers['cache-control'], 'no-store');
    }
    const legacySeries = await request(app).get(
      '/lumen/series/bookshelf-series%3A1%3AU2VyaWVz%3A42/'
    );
    assert.equal(legacySeries.status, 302);
    assert.equal(
      legacySeries.headers.location,
      '/lumen/book-series/bookshelf-series%3A1%3AU2VyaWVz%3A42'
    );
    assert.equal(legacySeries.headers['cache-control'], 'no-store');
    assert.equal((await request(app).get('/lumen/series/genres')).status, 200);
    for (const bookmark of [
      '/lumen/profile?from=native',
      '/lumen/profile/settings/password?from=native',
      '/lumen/profile/settings/notifications/telegram?from=native',
      '/lumen/users/?sort=displayName#user-list',
      '/lumen/users/19?from=native',
      '/lumen/users/19/requests?filter=pending',
    ]) {
      const lumenProfile = await request(app).get(bookmark);
      assert.equal(lumenProfile.status, 200);
      assert.match(lumenProfile.text, /Lumen/);
    }
    const userDirectory = await request(app).get('/lumen/users/');
    const general = await request(app).get('/lumen/settings/main/');
    assert.equal(general.headers.location, '/lumen/admin/general');
    for (const prefix of ['', '/lumen']) {
      for (const [query, destination] of [
        ['?page=2&search=private', '/lumen/admin/logs?page=2'],
        ['?page=10001', '/lumen/admin/logs?page=10001'],
        ['?page=0', '/lumen/admin/logs'],
        ['?page=2&page=3', '/lumen/admin/logs'],
      ]) {
        const logs = await request(app).get(`${prefix}/settings/logs${query}`);
        assert.equal(logs.headers.location, destination);
      }
      for (const target of ['spotifyClientId', 'apiKey', 'enable4k']) {
        const response = await request(app).get(
          `${prefix}/settings/main?settingsSearch=API&settingsSearchTarget=${target}`
        );
        assert.equal(
          response.headers.location,
          target === 'enable4k'
            ? `/lumen/admin/requests?settingsSearch=API&settingsSearchTarget=${target}#enable4k`
            : `/lumen/admin/general?settingsSearch=API&settingsSearchTarget=${target}#${target}`
        );
        assert.equal(response.headers['cache-control'], 'no-store');
      }
    }
    const userDefaults = await request(app).get('/lumen/settings/users/');
    assert.equal(
      userDefaults.headers.location,
      '/lumen/admin/requests#default-request-quotas'
    );
    const services = await request(app).get('/lumen/settings/services/');
    assert.equal(services.status, 302);
    assert.equal(services.headers.location, '/lumen/admin');
    assert.equal(services.headers['cache-control'], 'no-store');
    for (const [section, expected] of [
      ['password', '/lumen/me/account?from=native#password'],
      ['permissions', '/lumen/me/account?from=native#account-permissions'],
      ['maturity', '/lumen/me/account?from=native#maturity-controls'],
      ['client-tokens', '/lumen/me/account/client-tokens?from=native'],
      ['linked-accounts', '/lumen/me/account/linked-accounts?from=native'],
      ['tv-request-access', '/lumen/me/account/tv-requests?from=native'],
      [
        'episode-queue',
        '/lumen/me/account/tv-requests?from=native#episode-queue',
      ],
    ]) {
      for (const prefix of ['', '/lumen']) {
        const bookmark = await request(app).get(
          `${prefix}/settings/${section}?from=native`
        );
        assert.equal(bookmark.status, 302);
        assert.equal(bookmark.headers.location, expected);
        assert.equal(bookmark.headers['cache-control'], 'no-store');
      }
    }
    for (const provider of ['plex', 'jellyfin']) {
      const bookmark = await request(app).get(`/lumen/settings/${provider}/`);
      assert.equal(bookmark.status, 302);
      assert.equal(bookmark.headers.location, '/lumen/admin/media-libraries');
      assert.equal(bookmark.headers['cache-control'], 'no-store');
    }
    for (const prefix of ['', '/lumen']) {
      const legacyProwlarr = await request(app).get(
        `${prefix}/settings/services?settingsSearch=Indexers&settingsSearchTarget=prowlarr`
      );
      assert.equal(legacyProwlarr.status, 302);
      assert.equal(
        legacyProwlarr.headers.location,
        '/lumen/admin/prowlarr?settingsSearch=Indexers&settingsSearchTarget=prowlarr'
      );
    }
    const invalidSearchTarget = await request(app).get(
      `/settings/services?settingsSearch=${'x'.repeat(250)}&settingsSearchTarget=prowlarr%2F..`
    );
    assert.equal(
      invalidSearchTarget.headers.location,
      `/lumen/admin?settingsSearch=${'x'.repeat(200)}`
    );
    for (const [target, service] of [
      ['download-clients-settings-title', 'download-clients'],
      [
        'download-clients-interval',
        'download-clients#download-clients-interval',
      ],
      ['slskdn-settings-title', 'soulseek'],
      ['tunerr-settings-title', 'tunerr'],
      ['reader-settings-title', 'reader-delivery'],
      ['readmeabook-settings-title', 'readmeabook'],
      ['steamApiKey', 'software-acquisition#steam-library-import'],
    ]) {
      const bookmark = await request(app).get(
        `/lumen/settings/services?settingsSearchTarget=${target}`
      );
      assert.equal(bookmark.status, 302);
      const [servicePath, fragment] = service.split('#');
      assert.equal(
        bookmark.headers.location,
        `/lumen/admin/${servicePath}?settingsSearchTarget=${target}${fragment ? `#${fragment}` : ''}`
      );
    }
    const musicServices = await request(app).get(
      '/lumen/settings/services?serviceCategory=music'
    );
    assert.equal(
      musicServices.headers.location,
      '/lumen/admin?serviceCategory=music'
    );
    const admin = await request(app).get('/lumen/admin');
    assert.equal(admin.status, 200);
    assert.match(admin.text, /Lumen/);
    assert.equal(admin.headers['ratelimit-limit'], '600');
    assert.equal(userDirectory.status, 200);
    assert.match(userDirectory.text, /Lumen/);
    for (const userSettings of [
      '/lumen/users/19/settings/maturity',
      '/lumen/users/19/settings/tv-request-access',
      '/lumen/users/19/settings/notifications/telegram',
    ]) {
      const response = await request(app).get(userSettings);
      assert.equal(response.status, 200);
      assert.match(response.text, /<html>Lumen<\/html>/);
    }
    const shareFallback = await request(app).post('/lumen/share-target');
    assert.equal(shareFallback.status, 303);
    assert.equal(
      shareFallback.headers.location,
      '/lumen/share#share=unavailable'
    );
    assert.equal(shareFallback.headers['cache-control'], 'no-store');
    assert.equal(
      (await request(app).get('/lumen/share')).text,
      '<html>Lumen</html>'
    );
    const recovery = await request(app).get('/resetpassword/example');
    assert.equal(recovery.headers.location, '/lumen/resetpassword/example');
    assert.equal(recovery.headers['cache-control'], 'no-store');
    for (const cookie of ['', 'theme=seerrNGJ', 'theme=seerrOrig']) {
      const response = await request(app).get('/').set('Cookie', cookie);
      assert.equal(response.status, 302);
      assert.equal(response.headers.location, '/lumen/');
      assert.equal(response.headers['cache-control'], 'no-store');
    }
    const requestLink = await request(app).get('/requests/status?requestId=21');
    assert.equal(requestLink.headers.location, '/lumen/requests?requestId=21');
    assert.equal(requestLink.headers['cache-control'], 'no-store');
    const filteredRequests = await request(app).get(
      '/requests/status?userId=19&filter=pending&mediaType=audiobook&timeFrame=7d&sort=added&sortDirection=asc&requestId=21&extra=1'
    );
    assert.equal(
      filteredRequests.headers.location,
      '/lumen/requests?requestedBy=19&show=pending&mediaType=book&bookFormat=audiobook&timeFrame=7d&order=oldest&requestId=21'
    );
    const filteredBooks = await request(app).get(
      '/requests/status?mediaType=audiobook&bookFormat=ebook&search=Night+%26+Day'
    );
    assert.equal(
      filteredBooks.headers.location,
      '/lumen/requests?mediaType=book&bookFormat=ebook&search=Night+%26+Day'
    );
    const softwareList = await request(app).get(
      '/requests?mediaType=retro&filter=downloading&userId=19'
    );
    assert.equal(
      softwareList.headers.location,
      '/lumen/requests?requestedBy=19&show=software&category=retro&softwareStatus=downloading'
    );
    const modernFilters = await request(app).get(
      '/requests/status?requestedBy=19&userId=11&show=software&filter=pending&category=modern&softwareStatus=failed&tab=everyone&order=oldest&sort=title&sortDirection=desc'
    );
    const modernLocation = new URL(
      modernFilters.headers.location,
      'http://localhost'
    );
    assert.equal(modernLocation.pathname, '/lumen/requests');
    assert.deepEqual(Object.fromEntries(modernLocation.searchParams), {
      requestedBy: '19',
      show: 'software',
      category: 'modern',
      softwareStatus: 'failed',
      tab: 'everyone',
      order: 'oldest',
    });
    const softwareLink = await request(app).get(
      '/requests/status?softwareRequestId=42'
    );
    assert.equal(
      softwareLink.headers.location,
      '/lumen/requests?softwareRequestId=42'
    );

    assert.equal(
      (await request(app).get('/requests/status?requestId=21&requestId=22'))
        .text,
      'Native interface'
    );
    for (const suffix of ['', '/join', '/42']) {
      const response = await request(app).get(
        `/watch-sessions${suffix}?token=ignored`
      );
      assert.equal(response.status, 302);
      assert.equal(response.headers.location, `/lumen/watch-sessions${suffix}`);
      assert.equal(response.headers['cache-control'], 'no-store');
    }
    assert.equal(
      (await request(app).get('/watch-sessions/9007199254740992')).text,
      'Native interface'
    );
    for (const [bookmark, destination] of [
      ['/settings/network', '/lumen/admin/network'],
      [
        '/settings/services?settingsSearchTarget=prowlarr',
        '/lumen/admin/prowlarr?settingsSearchTarget=prowlarr',
      ],
      ['/settings/notifications/webhook', '/lumen/admin/notifications/webhook'],
      ['/settings/plex', '/lumen/admin/media-libraries'],
      ['/calendar', '/lumen/calendar'],
      [
        '/profile/settings/linked-accounts',
        '/lumen/me/account/linked-accounts',
      ],
      ['/users/19/settings/maturity', '/lumen/admin/users/19/maturity'],
      [
        '/profile/watchlist?search=example&page=2',
        '/lumen/watchlist?search=example&page=2',
      ],
      [
        '/users/19/requests?filter=pending',
        '/lumen/requests?requestedBy=19&show=pending',
      ],
      ['/search?query=Example&type=book', '/lumen/search?q=Example&f=ebook'],
      ['/book-series?format=audiobook', '/lumen/book-series?format=audiobook'],
      ['/movie/550', '/lumen/movie/550'],
      ['/tv/12/crew', '/lumen/tv/12/crew'],
      ['/magazine/Science%20Vol.%202', '/lumen/magazine/Science%20Vol.%202'],
      ['/discover/movies?libraryView=missing', '/lumen/movies?show=not'],
      [
        '/discover/audiobooks?search=Fixture+Series&author=Author&narrator=Reader&firstPublishYear=before-1970&language=eng&minRating=3.5',
        '/lumen/audiobooks?search=Fixture+Series&author=Author&narrator=Reader&firstPublishYear=before-1970&language=eng&minRating=3.5',
      ],
      [
        '/discover/books?format=audiobook&sortBy=oldest&narrator=Reader',
        '/lumen/audiobooks?narrator=Reader&sortBy=oldest',
      ],
      ['/discover/books?subject=History', '/lumen/books?subject=History'],
      [
        '/discover/books?libraryView=available&subject=History',
        '/lumen/books?subject=History&show=have',
      ],
      [
        '/discover/books?format=audiobook&libraryView=missing&narrator=Reader',
        '/lumen/audiobooks?narrator=Reader&show=not',
      ],
      ['/discover/audiobooks?libraryView=all', '/lumen/audiobooks'],
    ]) {
      const response = await request(app).get(bookmark);
      assert.equal(response.status, 302);
      assert.equal(response.headers.location, destination);
      assert.equal(response.headers['cache-control'], 'no-store');
    }
    assert.equal(
      (await request(app).get('/movie/about')).text,
      'Native interface'
    );
    const companion = request.agent(app);
    assert.equal(
      (await companion.get('/?interface=classic')).text,
      'Native interface'
    );
    assert.equal((await companion.get('/')).text, 'Native interface');
    assert.equal(
      (await companion.get('/resetpassword/example')).text,
      'Native interface'
    );
    assert.equal(
      (await companion.get('/requests/status?requestId=21')).text,
      'Native interface'
    );
    assert.equal(
      (await companion.get('/watch-sessions/join')).text,
      'Native interface'
    );
    assert.equal((await companion.get('/movie/550')).text, 'Native interface');
    assert.equal(
      (await companion.get('/discover/movies')).text,
      'Native interface'
    );
    assert.equal((await companion.get('/calendar')).text, 'Native interface');
    assert.equal(
      (await companion.get('/profile/settings/linked-accounts')).text,
      'Native interface'
    );
    assert.equal(
      (await companion.get('/settings/network')).text,
      'Native interface'
    );
    assert.equal(
      (await request(app).get('/settings/unknown')).text,
      'Native interface'
    );
    const browser = request.agent(app);
    assert.equal((await browser.get('/seerrng')).headers.location, '/');
    assert.equal((await browser.get('/')).text, 'Native interface');
    enforceFrontend = true;
    assert.equal((await browser.get('/')).headers.location, '/lumen/');
    assert.equal(
      (await browser.get('/seerrng')).headers.location,
      '/?interface=classic'
    );
    assert.equal(
      (await browser.get('/?interface=classic')).text,
      'Native interface'
    );
    assert.equal((await browser.get('/')).headers.location, '/lumen/');
    enforceFrontend = false;
    assert.equal((await browser.get('/')).text, 'Native interface');
    assert.equal(
      (await browser.get('/lumen/movie/550')).text,
      '<html>Lumen</html>'
    );
    assert.equal((await browser.get('/')).headers.location, '/lumen/');
    assert.equal(
      (await request(app).get('/').set('Cookie', 'seerrng-frontend=classic'))
        .headers.location,
      '/lumen/'
    );
    const asset = await request(app).get('/lumen/app.js');
    assert.equal(asset.status, 200);
    assert.equal(asset.headers['ratelimit-limit'], undefined);
    const missingAsset = await request(app).get('/lumen/missing.js');
    assert.equal(missingAsset.status, 404);
    assert.equal(missingAsset.headers['ratelimit-limit'], undefined);
    assert.equal(
      (await request(app).get('/lumen/magazine/Science%20Vol.%202')).status,
      200
    );
    frontend = 'native';
    assert.equal((await request(app).get('/')).text, 'Native interface');
    frontend = 'external';
    assert.equal(
      (await request(app).get('/resetpassword/example')).text,
      'Native interface'
    );
    assert.equal(
      (await request(app).get('/')).headers.location,
      'http://companion.example:5080/'
    );
    assert.equal((await browser.get('/seerrng')).headers.location, '/');
    assert.equal((await browser.get('/')).text, 'Native interface');
    assert.equal(
      (await browser.get('/?interface=default')).headers.location,
      'http://companion.example:5080/'
    );
    for (const invalid of [
      'javascript:alert(1)',
      'https://user:secret@example.com',
      'https://example.com/?token=secret',
      'not a URL',
    ]) {
      companionUrl = invalid;
      assert.equal((await request(app).get('/')).text, 'Native interface');
    }
    const sameHost = request(app);
    companionUrl = 'http://same.example';
    assert.equal(
      (await sameHost.get('/').set('Host', 'same.example')).text,
      'Native interface'
    );
    companionUrl = 'http://same.example/requests/';
    assert.equal(
      (await request(app).get('/').set('Host', 'same.example')).headers
        .location,
      companionUrl
    );
    initialized = false;
    assert.equal((await request(app).get('/')).text, 'Native interface');
    frontend = 'lumen';
    const firstRun = await request(app).get('/');
    assert.equal(firstRun.status, 302);
    assert.equal(firstRun.headers.location, '/lumen/setup');
    assert.equal(firstRun.headers['cache-control'], 'no-store');
    assert.equal(
      (await request(app).get('/?interface=classic')).text,
      'Native interface'
    );
    const classicFirstRun = request.agent(app);
    await classicFirstRun.get('/seerrng');
    assert.equal((await classicFirstRun.get('/')).text, 'Native interface');
    assert.equal(
      (await classicFirstRun.get('/?interface=default')).headers.location,
      '/lumen/setup'
    );
    assert.equal(
      (await request(app).get('/lumen')).headers.location,
      '/lumen/'
    );
    for (const url of ['/lumen/', '/lumen/movie/123']) {
      const response = await request(app).get(url);
      assert.equal(response.status, 302, url);
      assert.equal(response.headers.location, '/lumen/setup', url);
      assert.equal(response.headers['cache-control'], 'no-store', url);
    }
    assert.equal((await request(app).get('/lumen/app.js')).status, 200);
    assert.equal((await request(app).get('/lumen/missing.js')).status, 404);
    assert.equal((await request(app).get('/lumen/setup')).status, 200);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('optional Lumen lock redirects non-admin native pages but preserves admin access', async () => {
  const settings = getSettings();
  const previous = {
    defaultFrontend: settings.main.defaultFrontend,
    lockLumenForNonAdmins: settings.main.lockLumenForNonAdmins,
  };
  settings.main.defaultFrontend = 'lumen';
  settings.main.lockLumenForNonAdmins = true;
  const app = express();
  app.use((req, _res, next) => {
    if (!shouldCheckLumenLock(req)) return next();
    const role = req.header('X-Test-Role');
    if (role)
      req.user = new User({
        id: role === 'admin' ? 1 : 2,
        permissions: role === 'admin' ? Permission.ADMIN : 0,
      });
    next();
  });
  app.use(redirectLockedNativeFrontend);
  app.get('*path', (_req, res) => res.send('Native interface'));
  try {
    for (const route of [
      '/',
      '/seerrng',
      '/movie/123/cast/extra',
      '/person/123/crew',
      '/discover/list/2147483648',
      '/issues/9007199254740992',
      '/tv/1000000001/cast',
      '/?interface=classic',
    ]) {
      const response = await request(app).get(route).set('X-Test-Role', 'user');
      assert.equal(response.status, 302, route);
      assert.equal(response.headers.location, '/lumen/', route);
    }
    const asset = await request(app)
      .get('/favicon.ico')
      .set('X-Test-Role', 'user');
    assert.equal(asset.text, 'Native interface');
    const recovery = await request(app)
      .get('/resetpassword/example')
      .set('X-Test-Role', 'user');
    assert.equal(recovery.headers.location, '/lumen/resetpassword/example');
    const requestLink = await request(app)
      .get('/requests/status?requestId=21')
      .set('X-Test-Role', 'user');
    assert.equal(requestLink.headers.location, '/lumen/requests?requestId=21');
    for (const [route, destination] of [
      ['/watch-sessions', '/lumen/watch-sessions'],
      ['/watch-sessions/join?token=ignored', '/lumen/watch-sessions/join'],
      ['/watch-sessions/42', '/lumen/watch-sessions/42'],
      [
        '/requests?userId=19&filter=pending&mediaType=movie&extra=1',
        '/lumen/requests?requestedBy=19&show=pending&mediaType=movie',
      ],
      [
        '/requests/status?requestedBy=19&show=processing&mediaType=tv',
        '/lumen/requests?requestedBy=19&show=processing&mediaType=tv',
      ],
      [
        '/requests?userId=19&userId=20&filter=pending&filter=failed',
        '/lumen/requests',
      ],
      [
        '/requests?mediaType=modern&filter=all',
        '/lumen/requests?show=software&category=modern',
      ],
      ['/requests', '/lumen/requests'],
      ['/following/', '/lumen/following'],
      ['/library', '/lumen/library'],
      [
        '/library?source=plex&shelf=watched&libraryId=2&cursor=42',
        '/lumen/library?source=plex&shelf=watched&libraryId=2',
      ],
      [
        '/issues?filter=open&mediaType=book&issueType=audio&timeFrame=7d&page=2&sort=modified&releaseYear=2020&genre=fiction',
        '/lumen/issues?filter=open&mediaType=book&issueType=audio&timeFrame=7d&page=2&sort=modified&releaseYear=2020&genre=fiction',
      ],
      ['/author/OL42A/', '/lumen/author/OL42A'],
      [
        '/series/bookshelf-series%3A1%3AU2VyaWVz%3A42/',
        '/lumen/book-series/bookshelf-series%3A1%3AU2VyaWVz%3A42',
      ],
      ['/book-series/requests', '/lumen/book-series/requests'],
      ['/book-series/42', '/lumen/book-series/42'],
      [
        '/book-series?query=Fixture+Series&format=ebook',
        '/lumen/book-series?query=Fixture+Series&format=ebook',
      ],
      [
        '/book-series/catalog?serverId=0&scope=audio%3Amain&providerId=hc%3A42&ignored=1',
        '/lumen/book-series/catalog?serverId=0&scope=audio%3Amain&providerId=hc%3A42',
      ],
      [
        '/book-series/bookshelf-series%3A1%3AU2VyaWVz',
        '/lumen/book-series/bookshelf-series%3A1%3AU2VyaWVz',
      ],
      ['/book/OL123W?format=audiobook', '/lumen/book/OL123W?f=audio'],
      ['/tv/42?quality=4k&extra=discard', '/lumen/tv/42?quality=4k'],
      [
        '/tv/42?quality=4k&episode=3&extra=discard',
        '/lumen/tv/42?quality=4k&episode=3',
      ],
      ['/tv/42?episode=3&episode=4', '/lumen/tv/42'],
      ['/tv/42?episode=0', '/lumen/tv/42'],
      ['/tv/42?quality=4k&quality=hd', '/lumen/tv/42'],
      ['/movie/42?quality=4k', '/lumen/movie/42?quality=4k'],
      [
        '/book/bookshelf%3A1%3AaGM6MTIz?format=audiobook&lookupTitle=Fixture+Book',
        '/lumen/book/bookshelf%3A1%3AaGM6MTIz?f=audio&lookupTitle=Fixture+Book',
      ],
      [
        '/book/bookshelf%3A1%3AaGM6MTE5NzMyOA%3D%3D?format=audiobook&lookupTitle=Padded+Book',
        '/lumen/book/bookshelf%3A1%3AaGM6MTE5NzMyOA?f=audio&lookupTitle=Padded+Book',
      ],
      ['/magazine/Science%20Vol.%202', '/lumen/magazine/Science%20Vol.%202'],
      [
        '/music/5b36cb67-befa-41ca-a91d-a6dcf1f68062/',
        '/lumen/music/5b36cb67-befa-41ca-a91d-a6dcf1f68062',
      ],
      ['/artist/artist-42', '/lumen/artist/artist-42'],
      ['/comic/4050-12345', '/lumen/comic/4050-12345'],
      ['/sportarr/lg-000123/', '/lumen/sportarr/lg-000123'],
      [
        '/sportarr/lg-123456?eventPage=2&extra=discard',
        '/lumen/sportarr/lg-123456?eventPage=2',
      ],
      [
        '/adult/12345678-1234-4123-8123-123456789abc?serverId=0',
        '/lumen/adult/12345678-1234-4123-8123-123456789abc?serverId=0',
      ],
      ['/users/', '/lumen/admin/users'],
      ['/games', '/lumen/game-library'],
      [
        '/software?category=retro&game=42&q=Zelda&extra=1',
        '/lumen/software?category=retro&q=Zelda&game=42',
      ],
      ['/games?steam=connected', '/lumen/game-library?steam=connected'],
      ['/calendar', '/lumen/calendar'],
      ['/swipe/', '/lumen/swipe'],
      ['/recordings/', '/lumen/recordings'],
      [
        '/calendar?month=2026-02&mediaType=tv&scope=all&includeUnmonitored=true&extra=discard',
        '/lumen/calendar?month=2026-02&mediaType=tv&scope=all&includeUnmonitored=true',
      ],
      ['/calendar?month=2026-02&month=2026-03', '/lumen/calendar'],
      ['/collections/tv/19/', '/lumen/collections/tv/19'],
      [
        '/collections/music/artist-42?view=discography&extra=1',
        '/lumen/collections/music/artist-42?view=discography',
      ],
      ['/coming-soon', '/lumen/soon'],
      ['/coming-soon/?media=tv&extra=1', '/lumen/soon?media=tv'],
      ['/discover/movies/upcoming/', '/lumen/soon?media=movie'],
      ['/discover/tv/upcoming', '/lumen/soon?media=tv'],
      ['/profile', '/lumen/household/me'],
      ['/profile/settings/password', '/lumen/me/account#password'],
      ['/profile/advanced-theme/', '/lumen/me/account#advanced-theme'],
      [
        '/profile/settings/notifications/webpush',
        '/lumen/me/account/notifications#notification-webpush',
      ],
      [
        '/profile/settings/notifications/discord',
        '/lumen/me/account/notifications#notification-discord',
      ],
      [
        '/profile/settings/episode-queue',
        '/lumen/me/account/tv-requests#episode-queue',
      ],
      ['/profile/settings/client-tokens', '/lumen/me/account/client-tokens'],
      [
        '/profile/watchlist?search=A%26B&mediaType=movie&page=2&userId=17',
        '/lumen/watchlist?search=A%26B&mediaType=movie&page=2',
      ],
      [
        '/discover/watchlist?search=Example&mediaType=book&page=2&userId=17',
        '/lumen/watchlist/discover?search=Example&mediaType=book&page=2',
      ],
      ['/issues/71', '/lumen/issues/71'],
      [
        '/issues/71/?search=A%26B&mediaType=book&page=2&issue=72&ignored=1',
        '/lumen/issues/71?mediaType=book&search=A%26B&page=2',
      ],
      ['/issues?issue=71', '/lumen/issues?issue=71'],
      [
        `/issues/71?search=${'a'.repeat(512)}`,
        `/lumen/issues/71?search=${'a'.repeat(512)}`,
      ],
      [`/issues/71?search=${'a'.repeat(513)}`, '/lumen/issues/71'],
      ['/downloads', '/lumen/downloads'],
      [
        '/indexer-search?query=A%26B&category=movie',
        '/lumen/indexer-search?query=A%26B&category=movie',
      ],
      [
        '/search?query=A%2FB&type=book&format=audiobook',
        '/lumen/search?q=A%2FB&f=audio',
      ],
      [
        '/search?query=Test&type=tv&genre=18&language=fr&page=2&ignored=1',
        '/lumen/search?q=Test&f=tv&language=fr&genre=18&page=2',
      ],
      [
        '/search?query=Fixture&type=author&page=2',
        '/lumen/search?q=Fixture&f=author&page=2',
      ],
      [
        '/search?query=Fixture&type=music&genre=jazz',
        '/lumen/search?q=Fixture&f=music&genre=jazz',
      ],
      [
        '/search?query=Fixture&type=music&sort=artist&order=desc',
        '/lumen/search?q=Fixture&sort=artist&order=desc&f=music',
      ],
      [
        '/search?query=Fixture&type=book&format=audiobook&sort=author',
        '/lumen/search?q=Fixture&sort=author&f=audio',
      ],
      [
        '/search?query=Fixture&type=book&format=audiobook&sort=publisher&order=desc',
        '/lumen/search?q=Fixture&sort=publisher&order=desc&f=audio',
      ],
      [
        '/search?type=music&genre=jazz&page=2',
        '/lumen/search?f=music&genre=jazz&page=2',
      ],
      [
        '/search?query=Fixture&type=magazine&page=2',
        '/lumen/search?q=Fixture&f=magazine&page=2',
      ],
      [
        '/search?query=Fixture&type=sports&page=2',
        '/lumen/search?q=Fixture&f=sports&page=2',
      ],
      [
        '/search?query=Fixture+Game&type=software&category=retro',
        '/lumen/software?q=Fixture+Game&category=retro',
      ],
      ['/search?query=Test&page=2', '/lumen/search?q=Test&page=2'],
      [
        '/search?q=A%26B&f=tv&query=ignored&type=movie&genre=18&page=2',
        '/lumen/search?q=A%26B&f=tv&genre=18&page=2',
      ],
      ['/search?q=Fixture&f=audio', '/lumen/search?q=Fixture&f=audio'],
      [
        '/search?query=Test&type=movie&page=2',
        '/lumen/search?q=Test&f=movie&page=2',
      ],
      ['/search?query=a&query=b&type=movie', '/lumen/search?f=movie'],
      [
        '/search?query=Test&type=tv&sort=title&order=desc',
        '/lumen/search?q=Test&sort=title&order=desc&f=tv',
      ],
      [
        '/search?query=Test&type=tv&sort=date&order=asc',
        '/lumen/search?q=Test&sort=date&order=asc&f=tv',
      ],
      [
        '/search?query=Test&type=movie&sort=rating&order=desc',
        '/lumen/search?q=Test&sort=rating&order=desc&f=movie',
      ],
      [
        '/search?query=Test&type=tv&sort=director&order=asc',
        '/lumen/search?q=Test&sort=director&order=asc&f=tv',
      ],
      [
        '/discover/trending?mediaType=tv&timeWindow=week',
        '/lumen/trending?mediaType=tv&timeWindow=week',
      ],
      ['/discover/trending?mediaType=book', '/lumen/books'],
      [
        '/discover/trending?mediaType=audiobook&libraryView=missing&narrator=Reader',
        '/lumen/audiobooks?narrator=Reader&show=not',
      ],
      [
        '/discover/trending?mediaType=music&releaseType=ep&availability=flac',
        '/lumen/music?releaseType=ep&availability=flac',
      ],
      [
        '/discover/books?subject=local+history',
        '/lumen/books?subject=local+history',
      ],
      [
        '/discover/music?genre=folk&sortBy=popular.year',
        '/lumen/music?genre=folk&sortBy=popular.year',
      ],
      ['/discover/book-recommendations/', '/lumen/books/recommendations'],
      [
        '/discover/book-recommendations?feed=11&format=audiobook&extra=1',
        '/lumen/books/recommendations?feed=11&format=audiobook',
      ],
      [
        '/discover/music?genre=jazz&sortBy=release_date.asc&search=Jazz&releaseType=ep&artist=Artist&artistId=fixture&availability=flac&primaryReleaseDateGte=1990-01-01&primaryReleaseDateLte=2000-12-31&extra=1',
        '/lumen/music?genre=jazz&sortBy=release_date.asc&search=Jazz&releaseType=ep&artist=Artist&artistId=fixture&availability=flac&primaryReleaseDateGte=1990-01-01&primaryReleaseDateLte=2000-12-31',
      ],
      [
        '/discover/comics?query=Night&publisher=Image&startYear=2010&minIssues=1&maxIssues=12&extra=1',
        '/lumen/comics?query=Night&publisher=Image&startYear=2010&minIssues=1&maxIssues=12',
      ],
      [
        '/discover/magazines?query=Garden&catalog=public&extra=1',
        '/lumen/magazines?query=Garden&catalog=public',
      ],
      [
        '/discover/sports?query=Premier+League&extra=1',
        '/lumen/sports?query=Premier+League',
      ],
      [
        '/discover/adult?query=Fixture&serverId=2&extra=1',
        '/lumen/adult?query=Fixture&serverId=2',
      ],
      ['/discover/collectors/', '/lumen/music/collectors'],
      ['/discover/providers', '/lumen/providers'],
      ['/discover/movies/genres', '/lumen/movies/genres'],
      ['/discover/tv/genres/', '/lumen/series/genres'],
      [
        '/discover/providers?feed=mdblist%2Flist&page=2&list=https%3A%2F%2Fmdblist.com%2Flists%2Fsample%2Flist&unmatched=1&ignored=1',
        '/lumen/providers?feed=mdblist%2Flist&page=2&list=https%3A%2F%2Fmdblist.com%2Flists%2Fsample%2Flist&unmatched=1',
      ],
      [
        '/share?title=A%26B&text=Example%0ATitle&url=https%3A%2F%2Fexample.com&ignored=1',
        '/lumen/share?title=A%26B&text=Example%0ATitle&url=https%3A%2F%2Fexample.com',
      ],
      ['/track-requests', '/lumen/track-requests'],
      ['/identify?source=A%26B&ignored=1', '/lumen/identify?source=A%26B'],
      ['/share?text=Example&image=1', '/lumen/share?text=Example&image=1'],
      ['/share?title=one&title=two&text=three', '/lumen/share?text=three'],

      ['/discover/games', '/lumen/games/discovery'],
      ['/discover/patches?kind=hack', '/lumen/patches?kind=hack'],
      [
        '/discover/patches?catalogKey=42&category=modern&platform=switch&language=&completeOnly=false&ignored=1',
        '/lumen/patches?language=&completeOnly=false&catalogKey=42&platform=switch&category=modern',
      ],
      ['/discover/audiobooks', '/lumen/audiobooks'],
      ['/discover/list/12345/?page=2&ignored=1', '/lumen/list/12345?page=2'],
      ['/franchise/anime/123/', '/lumen/franchise/anime/123'],
      ['/associations/movie/123/', '/lumen/associations/movie/123'],
      [
        '/associations/book/OL123W?view=graph&f=audio&type=shared-person&ignored=1',
        '/lumen/associations/book/OL123W?view=graph&f=audio&type=shared-person',
      ],
      [
        '/associations/movie/123?view=graph&view=list&f=audio&type=unrecognized',
        '/lumen/associations/movie/123',
      ],
      ['/movie/123/cast', '/lumen/movie/123/cast'],
      ['/movie/123/crew/', '/lumen/movie/123/crew'],
      ['/tv/456/cast/', '/lumen/tv/456/cast'],
      ['/tv/456/crew', '/lumen/tv/456/crew'],
      ['/movie/123/recommendations', '/lumen/movie/123/recommendations'],
      ['/movie/123/similar', '/lumen/movie/123/similar'],
      ['/tv/456/recommendations', '/lumen/tv/456/recommendations'],
      ['/tv/456/similar', '/lumen/tv/456/similar'],
      [
        '/discover/movies/studio/42?excludeStudio=true&sortBy=vote_average.desc&ignored=1',
        '/lumen/movies?excludeStudio=true&sort=vote_average.desc&studio=42',
      ],
      [
        '/discover/movies/studio/34?sort=popularity.desc&show=plex',
        '/lumen/movies?sort=popularity.desc&show=have&studio=34',
      ],
      [
        '/discover/tv/network/213?availability=4k',
        '/lumen/series?network=213&show=have&quality=4k',
      ],
      [
        '/discover/movies?genre=18%7C35&keywords=73',
        '/lumen/movies?keywords=73&genre=18%2C35',
      ],
      [
        '/discover/tv?search=The+Show&genre=18',
        '/lumen/series?search=The+Show&genre=18',
      ],
      [
        '/discover/movies?libraryView=missing&genre=18',
        '/lumen/movies?genre=18&show=not',
      ],
      [
        '/discover/tv?certification=TV-PG&certificationCountry=US&certificationMode=exact',
        '/lumen/series?certification=TV-PG&certificationCountry=US&certificationMode=exact',
      ],
      ['/discover/tv?libraryView=available', '/lumen/series?show=have'],
      [
        '/discover/tv?libraryView=missing&availability=4k',
        '/lumen/series?show=have&quality=4k',
      ],
      ['/discover/tv?genre=18,35', '/lumen/series?genre=18%2C35&match=all'],
      ['/movie/123', '/lumen/movie/123'],
      ['/tv/456/?ignored=1', '/lumen/tv/456'],
      ['/collection/78', '/lumen/collection/78'],
      ['/person/90', '/lumen/person/90'],
      ['/person/1000000001', '/lumen/'],
      ['/discover/movies/studio/nope', '/lumen/'],
    ]) {
      const response = await request(app).get(route).set('X-Test-Role', 'user');
      assert.equal(response.headers.location, destination, route);
      assert.equal(response.headers['cache-control'], 'no-store');
    }
    const nonHtmlRequest = await request(app)
      .get('/movie/123')
      .set('X-Test-Role', 'user')
      .set('Accept', 'application/json');
    assert.equal(nonHtmlRequest.status, 302);
    assert.equal(nonHtmlRequest.headers.location, '/lumen/movie/123');
    assert.equal(
      (await request(app).get('/movie/123').set('X-Test-Role', 'admin')).text,
      'Native interface'
    );
    assert.equal(
      (await request(app).get('/').set('X-Test-Role', 'admin')).text,
      'Native interface'
    );
    assert.equal(
      (await request(app).get('/login').set('X-Test-Role', 'admin')).text,
      'Native interface'
    );
    for (const [signedOutPath, expectedLocation] of [
      ['/login', '/lumen/'],
      ['/login?returnTo=%2Ftv%2F42%3Fquality%3D4k', '/lumen/tv/42?quality=4k'],
      ['/login?returnTo=%2F%2Fexample.com%2F', '/lumen/'],
      ['/login?code=openid-code', '/lumen/'],
      ['/', '/lumen/'],
      ['/seerrng', '/lumen/'],
      ['/?interface=classic', '/lumen/'],
      ['/movie/123', '/lumen/movie/123'],
      ['/resetpassword', '/lumen/resetpassword'],
      ['/resetpassword/recovery-token', '/lumen/resetpassword/recovery-token'],
    ]) {
      const signedOutResponse = await request(app).get(signedOutPath);
      assert.equal(signedOutResponse.status, 302);
      assert.equal(signedOutResponse.headers['cache-control'], 'no-store');
      assert.equal(signedOutResponse.headers.location, expectedLocation);
    }
    for (const passthroughPath of [
      '/login?code=openid-code&state=openid-correlation-state',
      '/login/plex/loading?complete=1',
      '/api/v1/settings/public',
      '/_next/static/chunk.js',
      '/favicon.ico',
    ]) {
      assert.equal(
        (await request(app).get(passthroughPath)).text,
        'Native interface'
      );
    }
    assert.equal(
      (await request(app).get('/lumen/').set('X-Test-Role', 'user')).text,
      'Native interface'
    );
    settings.main.lockLumenForNonAdmins = false;
    assert.equal((await request(app).get('/login')).text, 'Native interface');
    assert.equal(
      (await request(app).get('/seerrng').set('X-Test-Role', 'user')).text,
      'Native interface'
    );
  } finally {
    settings.main.defaultFrontend = previous.defaultFrontend;
    settings.main.lockLumenForNonAdmins = previous.lockLumenForNonAdmins;
  }
});
