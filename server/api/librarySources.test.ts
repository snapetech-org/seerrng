import {
  readLibrarySource,
  type LibrarySource,
} from '@server/api/librarySources';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const grpcFrame = (flags: number, body: Buffer) => {
  const prefix = Buffer.alloc(5);
  prefix[0] = flags;
  prefix.writeUInt32BE(body.length, 1);
  return Buffer.concat([prefix, body]);
};

test('all six library sources read through their provider protocols', async (context) => {
  const calls: {
    path: string;
    query: URLSearchParams;
    body: string;
    auth?: string;
  }[] = [];
  const server = createServer(async (request, response) => {
    const route = new URL(request.url ?? '/', 'http://localhost');
    const received = [];
    for await (const chunk of request) received.push(chunk);
    calls.push({
      path: route.pathname,
      query: route.searchParams,
      body: Buffer.concat(received).toString(),
      auth:
        request.headers.authorization ??
        String(request.headers['x-api-key'] ?? request.headers.cookie ?? ''),
    });
    const json = (value: unknown) => {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(value));
    };
    switch (route.pathname) {
      case '/api/roms':
        return json({ items: [{ id: 1, name: 'Fixture Game' }], total: 100 });
      case '/v1/games':
        return json({
          items: [{ id: 'game-2', title: 'Fixture Game' }],
          totalElements: 100,
        });
      case '/api/v1/Account/Login':
        response.setHeader(
          'Set-Cookie',
          'Gaseous.Identity=fixture; Path=/; HttpOnly'
        );
        return json({ success: true });
      case '/api/v1.1/Games':
        return json({
          games: [{ metadataMapId: 3, name: 'Fixture Game' }],
          count: 100,
        });
      case '/api/v1/series/list':
        return json({
          content: [{ id: 'series-4', metadata: { title: 'Fixture Game' } }],
          totalElements: 100,
        });
      case '/api/Plugin/authenticate':
        return json({ token: 'kavita-token' });
      case '/api/Library/libraries':
        return json([{ id: 4, name: 'Comics', type: 1 }]);
      case '/api/Series/all-v2':
        return json([{ id: 5, libraryId: 4, name: 'Fixture Game' }]);
      case '/retrom.GameService/GetGames': {
        // Game.id = 6 and GameMetadata references game 6.
        const name = Buffer.from('Fixture Game');
        const metadata = Buffer.concat([
          Buffer.from([8, 6, 18, name.length]),
          name,
        ]);
        const payload = Buffer.concat([
          Buffer.from([10, 2, 8, 6, 18, metadata.length]),
          metadata,
        ]);
        response.setHeader('Content-Type', 'application/grpc-web+proto');
        return response.end(
          Buffer.concat([
            grpcFrame(0, payload),
            grpcFrame(0x80, Buffer.from('grpc-status: 0\r\n')),
          ])
        );
      }
      default:
        response.statusCode = 404;
        return json({});
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(async () => {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  for (const provider of [
    'romm',
    'gameyfin',
    'gaseous',
    'retrom',
    'komga',
    'kavita',
  ] as const) {
    const source: LibrarySource = {
      id: provider,
      label: provider,
      provider,
      address: `http://127.0.0.1:${address.port}`,
      category:
        provider === 'komga' || provider === 'kavita' ? 'comic' : 'game',
      apiKey: 'fixture-secret',
      username: 'fixture-account',
    };
    const result = await readLibrarySource(source, 0, 'Fixture');
    if (provider === 'gaseous') {
      await readLibrarySource(source, 0, 'Fixture');
      await readLibrarySource(
        { ...source, apiKey: 'updated-fixture' },
        0,
        'Fixture'
      );
      assert.equal(
        calls.filter(({ path }) => path === '/api/v1/Account/Login').length,
        2
      );
    }
    assert.deepEqual(
      result.items.map(({ title }) => title),
      ['Fixture Game'],
      provider
    );
  }
  assert.equal(
    calls
      .find(({ path }) => path === '/api/v1.1/Games')
      ?.query.get('pageNumber'),
    '1'
  );
  assert.equal(
    calls.find(({ path }) => path === '/api/v1.1/Games')?.auth,
    'Gaseous.Identity=fixture'
  );
  assert.equal(
    calls.find(({ path }) => path === '/v1/games')?.query.get('q'),
    'Fixture'
  );
  assert.equal(
    calls.find(({ path }) => path === '/api/roms')?.auth,
    'Bearer fixture-secret'
  );
});

test('folder sources expose display titles and ignore symlinked directories', async (context) => {
  const folder = await mkdtemp(path.join(tmpdir(), 'seerrng-library-folder-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(path.join(folder, 'Library Comic.cbz'), '');
  await writeFile(path.join(folder, 'Hidden Config.json'), '');
  await symlink(path.dirname(folder), path.join(folder, 'outside'), 'dir');
  const result = await readLibrarySource(
    {
      id: 'folder',
      label: 'Comics',
      provider: 'folder',
      address: folder,
      category: 'comic',
    },
    0,
    'comic'
  );
  assert.deepEqual(
    result.items.map(({ title, url }) => ({ title, url })),
    [{ title: 'Library Comic', url: undefined }]
  );
  assert.equal(result.hasMore, false);
});

test('connected library pages stop advertising more results at page 1000', async (context) => {
  const server = createServer((_request, response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ items: [], total: 100_000 }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(async () => {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const source: LibrarySource = {
    id: 'romm',
    label: 'RomM',
    provider: 'romm',
    address: `http://127.0.0.1:${address.port}`,
    category: 'game',
    apiKey: 'fixture-secret',
  };

  assert.equal((await readLibrarySource(source, 999, '')).hasMore, true);
  assert.equal((await readLibrarySource(source, 1000, '')).hasMore, false);
});
