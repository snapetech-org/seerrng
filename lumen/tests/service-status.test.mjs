import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { resolveAdminSection } from '../src/settings/adminNavigation.ts';
import {
  clearServiceStatusCache,
  loadServiceStatusCached,
  probeServiceStatus,
  SERVICE_CARD_CATALOG,
} from '../src/settings/serviceStatus.ts';

beforeEach(() => {
  clearServiceStatusCache();
});

test('service card catalog paths align cleanly with section layout', () => {
  assert.ok(SERVICE_CARD_CATALOG.length >= 20);
  for (const card of SERVICE_CARD_CATALOG) {
    assert.equal(resolveAdminSection(card.path), card.section);
  }
});

test('probeServiceStatus evaluates connected, needs-attention, and off states safely', async () => {
  const connectedRadarr = await probeServiceStatus(
    'radarr',
    async () => [
      {
        id: 1,
        name: 'Radarr 4K',
        hostname: 'radarr.local',
        apiKey: '[REDACTED]',
      },
    ],
    () => 1_000
  );
  assert.deepEqual(connectedRadarr, {
    id: 'radarr',
    state: 'connected',
    noteKey: 'instancesConfigured',
    count: 1,
    lastCheckedAt: 1_000,
  });

  const offSonarr = await probeServiceStatus(
    'sonarr',
    async () => [],
    () => 2_000
  );
  assert.deepEqual(offSonarr, {
    id: 'sonarr',
    state: 'off',
    noteKey: 'notSetUp',
    lastCheckedAt: 2_000,
  });

  const failingClients = await probeServiceStatus(
    'download-clients',
    async (path) => {
      if (path === '/settings/download-clients') {
        return { clients: [{ id: 7, enabled: true }] };
      }
      return { clients: [{ clientId: 7, ok: false }] };
    },
    () => 3_000
  );
  assert.deepEqual(failingClients, {
    id: 'download-clients',
    state: 'needs-attention',
    noteKey: 'clientFailing',
    count: 1,
    lastCheckedAt: 3_000,
  });

  const unconsentedRecognition = await probeServiceStatus(
    'recognition',
    async () => ({
      enabled: true,
      visionProvider: 'openai',
      externalConsent: false,
    }),
    () => 4_000
  );
  assert.equal(unconsentedRecognition.state, 'needs-attention');
  assert.equal(unconsentedRecognition.noteKey, 'needsConfig');
});

test('probeServiceStatus redacts errors and never stores secrets, URLs, or hostnames', async () => {
  const result = await probeServiceStatus(
    'prowlarr',
    async () => {
      throw new Error(
        'ECONNREFUSED https://admin:supersecret@prowlarr.internal:9696/api?apikey=abc123'
      );
    },
    () => 5_000
  );
  assert.deepEqual(result, {
    id: 'prowlarr',
    state: 'needs-attention',
    noteKey: 'unreachable',
    lastCheckedAt: 5_000,
  });
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('supersecret'), false);
  assert.equal(serialized.includes('prowlarr.internal'), false);
  assert.equal(serialized.includes('abc123'), false);
});

test('loadServiceStatusCached caches within TTL and supports force refresh', async () => {
  let calls = 0;
  let clock = 10_000;
  const fetcher = async () => {
    calls++;
    return [{ id: 1, hostname: 'radarr.local', apiKey: '[REDACTED]' }];
  };

  const first = await loadServiceStatusCached('radarr', {
    fetcher,
    ttlMs: 30_000,
    now: () => clock,
  });
  assert.equal(first.state, 'connected');
  assert.equal(calls, 1);

  clock += 5_000;
  const cachedHit = await loadServiceStatusCached('radarr', {
    fetcher,
    ttlMs: 30_000,
    now: () => clock,
  });
  assert.equal(cachedHit.lastCheckedAt, 10_000);
  assert.equal(calls, 1);

  const forced = await loadServiceStatusCached('radarr', {
    force: true,
    fetcher,
    ttlMs: 30_000,
    now: () => clock,
  });
  assert.equal(forced.lastCheckedAt, 15_000);
  assert.equal(calls, 2);
});
