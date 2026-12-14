import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';

import { clearHardcoverTrendingCache } from '@server/lib/hardcoverTrending';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { checkUser } from '@server/middleware/auth';
import { authorizedRouteAccess } from '@server/middleware/authorizedMutation';
import authRoutes from '@server/routes/auth';
import { setupTestDb } from '@server/test/db';
import { REDACTED_SECRET } from '@server/utils/security';
import type { Express } from 'express';
import express from 'express';
import rateLimit from 'express-rate-limit';
import session from 'express-session';
import request from 'supertest';
import metadataRoutes from './metadata';

let app: Express;
let priorMetadataSettings: ReturnType<typeof getSettings>['metadataSettings'];

function createApp() {
  const instance = express();
  instance.use(express.json());
  instance.use(
    session({
      secret: randomBytes(32).toString('hex'),
      cookie: { secure: 'auto' },
      resave: false,
      saveUninitialized: false,
    })
  );
  instance.use(rateLimit({ windowMs: 60_000, limit: 10_000 }), checkUser);
  instance.use('/auth', authRoutes);
  instance.use(
    '/settings/metadatas',
    authorizedRouteAccess(Permission.ADMIN),
    metadataRoutes
  );
  instance.use(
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
  return instance;
}

setupTestDb();

before(() => {
  app = createApp();
});

beforeEach(() => {
  priorMetadataSettings = { ...getSettings().metadataSettings };
  clearHardcoverTrendingCache();
});

afterEach(async () => {
  mock.restoreAll();
  clearHardcoverTrendingCache();
  await getSettings().persistSection(
    'metadataSettings',
    () => priorMetadataSettings
  );
});

async function login(email = 'admin@seerr.dev') {
  const settings = getSettings();
  const priorLocalLogin = settings.main.localLogin;
  settings.main.localLogin = true;

  try {
    const agent = request.agent(app);
    const res = await agent
      .post('/auth/local')
      .send({ email, password: 'test1234' });
    assert.strictEqual(res.status, 200);
    return agent;
  } finally {
    settings.main.localLogin = priorLocalLogin;
  }
}

describe('metadata settings Hardcover token', () => {
  it('persists and validates the selected book catalog', async () => {
    const agent = await login();

    const initial = await agent.get('/settings/metadatas/books');
    assert.strictEqual(initial.status, 200);
    assert.strictEqual(initial.body.bookCatalogProvider, 'openlibrary');

    const saved = await agent
      .put('/settings/metadatas/books')
      .send({ bookCatalogProvider: 'hardcover' });
    assert.strictEqual(saved.status, 200);
    assert.strictEqual(saved.body.bookCatalogProvider, 'hardcover');
    assert.strictEqual(
      getSettings().metadataSettings.bookCatalogProvider,
      'hardcover'
    );

    const invalid = await agent
      .put('/settings/metadatas/books')
      .send({ bookCatalogProvider: 'other' });
    assert.strictEqual(invalid.status, 400);
  });

  it('redacts hardcoverToken in GET responses, preserves it on redacted PUT, and clears on empty string', async () => {
    const secret = 'hc-super-secret-token-12345';
    const agent = await login();

    const initialBooks = await agent.get('/settings/metadatas/books');
    assert.strictEqual(initialBooks.status, 200);
    assert.strictEqual(initialBooks.body.hardcoverToken, '');

    const saveRes = await agent.put('/settings/metadatas/books').send({
      hardcoverToken: `  ${secret}  `,
    });
    assert.strictEqual(saveRes.status, 200);
    assert.strictEqual(saveRes.body.hardcoverToken, REDACTED_SECRET);
    assert.strictEqual(getSettings().metadataSettings.hardcoverToken, secret);

    const readBooks = await agent.get('/settings/metadatas/books');
    assert.strictEqual(readBooks.status, 200);
    assert.strictEqual(readBooks.body.hardcoverToken, REDACTED_SECRET);
    assert.doesNotMatch(JSON.stringify(readBooks.body), new RegExp(secret));

    const readRoot = await agent.get('/settings/metadatas');
    assert.strictEqual(readRoot.status, 200);
    assert.strictEqual(readRoot.body.hardcoverToken, REDACTED_SECRET);
    assert.doesNotMatch(JSON.stringify(readRoot.body), new RegExp(secret));

    // Sending back the redacted placeholder or updating languages alone keeps the secret.
    const preserveRes = await agent.put('/settings/metadatas/books').send({
      allowedLanguages: ['eng'],
      hardcoverToken: REDACTED_SECRET,
    });
    assert.strictEqual(preserveRes.status, 200);
    assert.strictEqual(preserveRes.body.hardcoverToken, REDACTED_SECRET);
    assert.deepStrictEqual(preserveRes.body.allowedLanguages, ['eng']);
    assert.strictEqual(getSettings().metadataSettings.hardcoverToken, secret);

    const clearRes = await agent.put('/settings/metadatas/books').send({
      hardcoverToken: '',
    });
    assert.strictEqual(clearRes.status, 200);
    assert.strictEqual(clearRes.body.hardcoverToken, '');
    assert.strictEqual(getSettings().metadataSettings.hardcoverToken, '');
  });

  it('never logs the hardcoverToken', async () => {
    const secret = 'hc-never-logged-token-98765';
    const logCalls: unknown[][] = [];
    for (const level of ['info', 'warn', 'error', 'debug'] as const) {
      mock.method(logger, level, (...args: unknown[]) => {
        logCalls.push(args);
        return logger;
      });
    }

    const agent = await login();

    const putBooks = await agent.put('/settings/metadatas/books').send({
      hardcoverToken: secret,
    });
    assert.strictEqual(putBooks.status, 200);

    const readBack = await agent.get('/settings/metadatas/books');
    assert.strictEqual(readBack.body.hardcoverToken, REDACTED_SECRET);
    assert.strictEqual(getSettings().metadataSettings.hardcoverToken, secret);

    assert.strictEqual(
      logCalls.some((args) => JSON.stringify(args).includes(secret)),
      false
    );
  });

  it('blocks non-admin users from reading or updating hardcoverToken', async () => {
    const agent = await login('friend@seerr.dev');
    const getRes = await agent.get('/settings/metadatas/books');
    assert.strictEqual(getRes.status, 403);

    const putRes = await agent
      .put('/settings/metadatas/books')
      .send({ hardcoverToken: 'unauthorized-token' });
    assert.strictEqual(putRes.status, 403);
    assert.notEqual(
      getSettings().metadataSettings.hardcoverToken,
      'unauthorized-token'
    );
  });
});
