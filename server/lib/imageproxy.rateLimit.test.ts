import { waitForBackgroundTasks } from '@server/utils/backgroundTasks';
import axios, {
  type AxiosInstance,
  type InternalAxiosRequestConfig,
} from 'axios';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, describe, it } from 'node:test';
import sharp from 'sharp';
import ImageProxy, { ImageProviderRateLimitError } from './imageproxy';

const nowAtStart = Date.UTC(2026, 10, 29);
let nextOriginPort = 7200;
let image: Buffer;

before(async () => {
  image = await sharp({
    create: { width: 2, height: 2, channels: 3, background: '#123456' },
  })
    .png()
    .toBuffer();
});

// A public IP literal avoids DNS during URL validation. Every HTTP request is
// handled by an Axios adapter below; no socket or external provider is used.
const nextOrigin = () => `https://8.8.8.8:${nextOriginPort++}`;
const makeProxy = (
  origin = nextOrigin(),
  options: ConstructorParameters<typeof ImageProxy>[2] = {},
  key = `test-image-cooldown-${randomUUID()}`
) => new ImageProxy(key, origin, options);
const clientFor = (proxy: ImageProxy) =>
  (proxy as unknown as { axios: AxiosInstance }).axios;
const success = (config: InternalAxiosRequestConfig) => ({
  config,
  status: 200,
  statusText: 'OK',
  data: image,
  headers: { 'content-type': 'image/png', 'cache-control': 'max-age=1' },
});
const rateLimited = (config: InternalAxiosRequestConfig, retryAfter?: string) =>
  new axios.AxiosError(
    'Request failed with status code 429',
    undefined,
    config,
    undefined,
    {
      config,
      status: 429,
      statusText: 'Too Many Requests',
      data: '',
      headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter },
    }
  );
const expectPaused = (promise: Promise<unknown>, retryAt: number) =>
  assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof ImageProviderRateLimitError);
    assert.equal(error.retryAt, retryAt);
    return true;
  });

describe('image provider cooldowns', () => {
  it('coalesces the same cover and shares the cooldown with other public proxy instances', async (t) => {
    let now = nowAtStart;
    t.mock.method(Date, 'now', () => now);
    const origin = nextOrigin();
    const key = `test-shared-cooldown-${randomUUID()}`;
    const foreground = makeProxy(origin, {}, key);
    const warmer = makeProxy(origin, {}, key);
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let calls = 0;
    const adapter = async (config: InternalAxiosRequestConfig) => {
      calls++;
      started.resolve();
      await release.promise;
      if (calls === 1) throw rateLimited(config, '45');
      return success(config);
    };
    clientFor(foreground).defaults.adapter = adapter;
    clientFor(warmer).defaults.adapter = adapter;

    const requests = Promise.all([
      expectPaused(foreground.getImage('/same-cover.png'), now + 45_000),
      expectPaused(warmer.getImage('/same-cover.png'), now + 45_000),
    ]);
    await started.promise;
    await new Promise<void>((resolve) => setImmediate(resolve));
    release.resolve();
    await requests;
    assert.equal(calls, 1);

    await expectPaused(warmer.getImage('/another-cover.png'), now + 45_000);
    assert.equal(calls, 1);
    const unrelated = makeProxy();
    clientFor(unrelated).defaults.adapter = async (config) => success(config);
    assert.ok((await unrelated.getImage('/unrelated-cover.png')).imageBuffer);

    now += 44_999;
    await expectPaused(foreground.getImage('/same-cover.png'), now + 1);
    assert.equal(calls, 1);
    now++;
    assert.ok((await warmer.getImage('/same-cover.png')).imageBuffer);
    assert.equal(calls, 2);
  });

  it('serves fresh and stale cached covers without refreshing during a cooldown', async (t) => {
    let now = nowAtStart;
    t.mock.method(Date, 'now', () => now);
    const proxy = makeProxy();
    let calls = 0;
    clientFor(proxy).defaults.adapter = async (config) => {
      calls++;
      if (config.url?.endsWith('/missing.png'))
        throw rateLimited(config, '120');
      return success(config);
    };

    const initial = await proxy.getImage('/cached.png');
    await expectPaused(proxy.getImage('/missing.png'), now + 120_000);
    const fresh = await proxy.getImage('/cached.png');
    assert.equal(fresh.meta.cacheMiss, false);
    assert.equal(fresh.meta.isStale, false);
    assert.deepEqual(fresh.imageBuffer, initial.imageBuffer);
    now += 2_000;
    const stale = await proxy.getImage('/cached.png');
    assert.equal(stale.meta.isStale, true);
    assert.deepEqual(stale.imageBuffer, initial.imageBuffer);
    assert.deepEqual(
      (await proxy.getImage('/missing.png', '/cached.png')).imageBuffer,
      initial.imageBuffer
    );
    await waitForBackgroundTasks();
    assert.equal(calls, 2);

    now = nowAtStart + 120_000;
    assert.equal(
      (await proxy.getCachedImage('/cached.png'))?.meta.isStale,
      true
    );
    await waitForBackgroundTasks();
    assert.equal(calls, 3);
    assert.equal(
      (await proxy.getCachedImage('/cached.png'))?.meta.isStale,
      false
    );
  });

  for (const [label, header, delay] of [
    ['long delay-seconds', '3600', 3_600_000],
    ['HTTP date', new Date(nowAtStart + 120_000).toUTCString(), 120_000],
    ['missing header', undefined, 60_000],
    ['malformed header', 'try again later', 60_000],
    ['overflowing header', '1e308', 60_000],
    ['unsafe deadline', '1e14', 60_000],
    ['zero delay', '0', 1_000],
  ] as const) {
    it(`honors ${label} and resumes after the deadline`, async (t) => {
      let now = nowAtStart;
      t.mock.method(Date, 'now', () => now);
      const proxy = makeProxy();
      let calls = 0;
      clientFor(proxy).defaults.adapter = async (config) => {
        calls++;
        if (calls === 1) throw rateLimited(config, header);
        return success(config);
      };
      await expectPaused(proxy.getImage('/first.png'), nowAtStart + delay);
      now += delay - 1;
      await expectPaused(proxy.getImage('/second.png'), nowAtStart + delay);
      assert.equal(calls, 1);
      now++;
      assert.ok((await proxy.getImage('/second.png')).imageBuffer);
      assert.equal(calls, 2);
    });
  }

  it('checks requests already queued by axios-rate-limit before network dispatch', async (t) => {
    t.mock.method(Date, 'now', () => nowAtStart);
    const proxy = makeProxy(nextOrigin(), {
      rateLimitOptions: { maxRequests: 1, perMilliseconds: 20 },
    });
    const client = clientFor(proxy) as AxiosInstance & {
      getQueue: () => unknown[];
    };
    let calls = 0;
    let queuedWhenLimited = 0;
    client.defaults.adapter = async (config) => {
      calls++;
      queuedWhenLimited = client.getQueue().length;
      throw rateLimited(config, '30');
    };

    const results = await Promise.allSettled([
      client.get('/first.png'),
      client.get('/queued-second.png'),
      client.get('/queued-third.png'),
    ]);
    assert.equal(queuedWhenLimited, 2);
    assert.equal(calls, 1);
    assert.equal(results[0].status, 'rejected');
    for (const result of results.slice(1)) {
      assert.equal(result.status, 'rejected');
      if (result.status === 'rejected') {
        assert.ok(result.reason instanceof ImageProviderRateLimitError);
        assert.equal(result.reason.retryAt, nowAtStart + 30_000);
      }
    }
  });

  for (const allowPrivateAddresses of [false, true]) {
    it(`isolates configured credentials with private addresses ${allowPrivateAddresses ? 'allowed' : 'disallowed'}`, async (t) => {
      t.mock.method(Date, 'now', () => nowAtStart);
      const origin = nextOrigin();
      const first = makeProxy(origin, {
        allowPrivateAddresses,
        cacheKeyScope: 'first-configuration',
        headers: { Authorization: 'Bearer first' },
      });
      const second = makeProxy(origin, {
        allowPrivateAddresses,
        cacheKeyScope: 'second-configuration',
        headers: { Authorization: 'Bearer second' },
      });
      clientFor(first).defaults.adapter = async (config) => {
        throw rateLimited(config, '30');
      };
      clientFor(second).defaults.adapter = async (config) => {
        assert.equal(config.headers.get('Authorization'), 'Bearer second');
        return success(config);
      };
      await expectPaused(first.getImage('/avatar.png'), nowAtStart + 30_000);
      assert.ok((await second.getImage('/avatar.png')).imageBuffer);
    });
  }

  it('retains invalid-URL fallback and generic failure behavior without making an invalid request', async () => {
    const proxy = makeProxy();
    const paths: string[] = [];
    clientFor(proxy).defaults.adapter = async (config) => {
      paths.push(new URL(config.url!).pathname);
      return success(config);
    };
    assert.ok((await proxy.getImage('https://[', '/fallback.png')).imageBuffer);
    await assert.rejects(proxy.getImage('https://['), /Failed to load image/);
    assert.deepEqual(paths, ['/fallback.png']);
  });

  it('can use a healthy fallback origin when a remote avatar origin is paused', async () => {
    const proxy = makeProxy('');
    const primaryOrigin = nextOrigin();
    const fallbackOrigin = nextOrigin();
    let primaryCalls = 0;
    clientFor(proxy).defaults.adapter = async (config) => {
      if (new URL(config.url!).origin === primaryOrigin) {
        primaryCalls++;
        throw rateLimited(config, '30');
      }
      return success(config);
    };
    const first = await proxy.getImage(
      `${primaryOrigin}/avatar.png`,
      `${fallbackOrigin}/default.png`
    );
    const second = await proxy.getImage(
      `${primaryOrigin}/another.png`,
      `${fallbackOrigin}/default.png`
    );
    assert.deepEqual(first.imageBuffer, second.imageBuffer);
    assert.equal(primaryCalls, 1);
  });
});
