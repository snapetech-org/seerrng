import SonarrAPI from '@server/api/servarr/sonarr';
import { getRepository } from '@server/datasource';
import DownloadRecoveryState from '@server/entity/DownloadRecoveryState';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { it, type TestContext } from 'node:test';
import downloadRecovery from './downloadRecovery';

setupTestDb();

const missing =
  'Unable to mark download as failed, no grabbed history available';
async function setup(t: TestContext, version = '5.0.0.3119') {
  const calls: string[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname.endsWith('/system/status'))
      return res.end(JSON.stringify({ version, appName: 'Sonarr' }));
    calls.push(url.pathname + url.search);
    const fail = (message: string, status = 400) =>
      res.writeHead(status).end(JSON.stringify({ message }));
    if (url.pathname.startsWith('/api/v5/queue/')) {
      if (!url.searchParams.has('removalMethod'))
        return fail('removalMethod must be provided');
      if (!url.searchParams.has('blocklistMethod'))
        return fail('blocklistMethod must be provided');
      if (url.pathname.endsWith('/1'))
        return fail('Unrelated validation error');
      if (url.pathname.endsWith('/4')) return fail(missing, 500);
      if (url.pathname.endsWith('/5')) return fail('Missing item', 404);
      if (
        url.pathname.endsWith('/2') &&
        url.searchParams.get('blocklistMethod') !== 'doNotBlocklist'
      )
        return fail(missing);
    }
    res.writeHead(204).end();
  });
  server.listen(0, '127.0.0.1');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const api = new SonarrAPI({
    url: 'http://127.0.0.1:' + address.port + '/api/v3',
    apiKey: 'fixture',
  });
  const queue = [1, 2, 3].map((id) => ({
    id,
    seriesId: 32,
    size: 1,
    sizeleft: 0,
    title: 'Episode ' + id,
    timeleft: '',
    estimatedCompletionTime: '',
    status: 'failed',
    trackedDownloadState: 'downloading',
    trackedDownloadStatus: 'error',
    downloadId: 'sonarr-' + id,
    protocol: 'torrent',
    downloadClient: 'Fixture',
    indexer: 'Test',
  }));
  const search = t.mock.fn(async () => undefined);
  t.mock.method(api, 'getQueue', async () => queue);
  t.mock.method(api, 'refreshMonitoredDownloads', async () => undefined);
  const service = {
    serviceType: 'sonarr' as const,
    label: 'Sonarr',
    server: { ...getSettings().sonarr[0], id: 77, name: 'Sonarr fixture' },
    api,
    getExternalId: () => 32,
    search,
  };
  return { calls, api, service, queue, search };
}
const del = (
  id: number,
  method = 'blocklistAndSearch',
  removal = 'removeFromClient'
) =>
  '/api/v5/queue/' +
  id +
  '?removalMethod=' +
  removal +
  '&blocklistMethod=' +
  method;
it('uses v5 removal enums and never changes an explicit blocklist request on error', async (t) => {
  const { api, calls } = await setup(t);
  await api.deleteQueueItem(3);
  await api.deleteQueueItem(3, { blocklist: false, removeFromClient: false });
  await api.deleteQueueItem(3, {
    skipRedownload: true,
    removeFromClient: false,
    changeCategory: true,
  });
  await assert.rejects(api.deleteQueueItem(2));
  await assert.rejects(api.deleteQueueItem(5));
  assert.deepEqual(calls, [
    del(3),
    del(3, 'doNotBlocklist', 'ignore'),
    del(3, 'blocklistOnly', 'changeCategory'),
    del(2),
    del(5),
  ]);
});
it('keeps the legacy Sonarr v3 flags', async (t) => {
  const { api, calls } = await setup(t, '4.0.12');
  await api.deleteQueueItem(3);
  assert.deepEqual(calls, [
    '/api/v3/queue/3?removeFromClient=true&blocklist=true&skipRedownload=false&changeCategory=false',
  ]);
});
it('continues the same series after a 400 and recovers only the missing-history item without blocklisting', async (t) => {
  const { service, calls, search } = await setup(t);
  await downloadRecovery['processService'](service);
  assert.deepEqual(calls, [del(1), del(2), del(2, 'doNotBlocklist'), del(3)]);
  assert.equal(search.mock.callCount(), 1);
  const rows = await getRepository(DownloadRecoveryState).find({
    where: { serviceId: 77 },
    order: { queueId: 'ASC' },
  });
  assert.deepEqual(
    rows.map((row) => row.retryCount),
    [0, 1, 1]
  );
});
it('does not downgrade unrelated errors or replay a 404 against v3', async (t) => {
  const { service, calls, search, queue } = await setup(t);
  for (const id of [1, 4, 5])
    await assert.rejects(
      downloadRecovery['processQueueItem'](service, {
        ...queue[0],
        id,
        downloadId: 'error-' + id,
      })
    );
  assert.deepEqual(calls, [del(1), del(4), del(5)]);
  assert.equal(search.mock.callCount(), 0);
});
it('warns once per transition into either retry limit across multiple passes', async (t) => {
  const { service, queue } = await setup(t);
  const repo = getRepository(DownloadRecoveryState);
  const warn = t.mock.method(logger, 'warn', () => undefined);
  for (const id of [10, 11, 12, 13, 16])
    await repo.save(
      repo.create({
        serviceType: 'sonarr',
        serviceId: 77,
        externalServiceId: 32,
        queueId: id,
        downloadId: 'limit-' + id,
        retryCount: 3,
        lastProgressAt: new Date(),
        lastAction: id === 10 ? 'retry-limit' : 'retried',
      })
    );
  for (let pass = 0; pass < 2; pass++)
    for (const id of [10, 11, 14])
      await downloadRecovery['processQueueItem'](service, {
        ...queue[0],
        id,
        downloadId: 'limit-' + id,
      });
  const logs = warn.mock.calls.map((c) => String(c.arguments[0]));
  assert.equal(
    logs.filter((s) => s === 'Download recovery retry limit reached.').length,
    1
  );
  assert.equal(
    logs.filter((s) => s === 'Download recovery media retry limit reached.')
      .length,
    1
  );
});

it('keeps all three retries charged when the same queue snapshot returns and ages them out separately', async (t) => {
  const { service, queue, calls } = await setup(t);
  const repo = getRepository(DownloadRecoveryState);
  const attempt = (id: number) =>
    downloadRecovery['processQueueItem'](service, {
      ...queue[0],
      id,
      downloadId: 'repeat-' + id,
    });
  for (const id of [7, 7, 8, 7, 8, 9, 7, 8, 9]) await attempt(id);
  assert.deepEqual(calls, [del(7), del(7), del(8)]);
  const state = await repo.findOneByOrFail({ downloadId: 'repeat-7' });
  assert.equal(state.retryCount, 2);
  assert.equal(state.lastAction, 'media-retry-limit');
  assert.equal(state.retryTimes?.length, 2);
  const expired = Date.now() - 8 * 24 * 60 * 60 * 1000;
  state.retryTimes = [expired, Date.now()];
  await repo.save(state);
  await attempt(9);
  await attempt(10);
  assert.deepEqual(calls, [del(7), del(7), del(8), del(9)]);
});
