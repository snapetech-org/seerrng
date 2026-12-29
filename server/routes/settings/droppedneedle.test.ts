import DroppedNeedleAPI from '@server/api/droppedneedle';
import {
  Permission,
  type PermissionCheckOptions,
} from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import { REDACTED_SECRET } from '@server/utils/security';
import express, { type Express } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import droppedneedleRoutes from './droppedneedle';

setupTestDb();

function createApp(permissions = Permission.ADMIN): Express {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = {
      id: 1,
      hasPermission: (
        required: Permission | Permission[],
        options: PermissionCheckOptions = { type: 'and' }
      ) => {
        const list = Array.isArray(required) ? required : [required];
        return options.type === 'or'
          ? list.some((perm) => Boolean(permissions & perm))
          : list.every((perm) => Boolean(permissions & perm));
      },
    } as Express.Request['user'];
    next();
  });
  app.use('/settings/droppedneedle', droppedneedleRoutes);
  app.use(
    (
      err: { status?: number; message?: string },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      void _next;
      res.status(err.status ?? 500).json({ message: err.message });
    }
  );
  return app;
}

describe('DroppedNeedle settings routes', () => {
  beforeEach(() => {
    getSettings().droppedneedle = [];
    getSettings().aurral = [];
    getSettings().lidarr = [];
  });

  afterEach(() => {
    getSettings().droppedneedle = [];
    getSettings().aurral = [];
    getSettings().lidarr = [];
    vi.restoreAllMocks();
  });

  it('creates, masks secrets, shares ID space and default exclusivity with Lidarr/Aurral, updates, and deletes', async () => {
    getSettings().lidarr = [
      {
        id: 5,
        name: 'Existing Lidarr',
        hostname: 'lidarr.local',
        port: 8686,
        apiKey: 'lidarr-key',
        baseUrl: '',
        useSsl: false,
        activeProfileId: 1,
        activeProfileName: 'Lossless',
        activeMetadataProfileId: 1,
        activeDirectory: '/music',
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        externalUrl: '',
        tags: [],
      },
    ];
    getSettings().aurral = [
      {
        id: 6,
        name: 'Existing Aurral',
        hostname: 'aurral.local',
        port: 3001,
        apiKey: 'aurral-key',
        useSsl: false,
        isDefault: false,
        syncEnabled: true,
      },
    ];

    const app = createApp();
    const createRes = await request(app)
      .post('/settings/droppedneedle')
      .send({
        name: 'Primary DroppedNeedle',
        hostname: 'dn.local',
        port: 3000,
        useSsl: false,
        apiKey: 'dnk_secret_123',
        isDefault: true,
        syncEnabled: true,
      })
      .expect(201);

    expect(createRes.body.id).toBe(7); // 5 is Lidarr, 6 is Aurral
    expect(createRes.body.apiKey).toBe(REDACTED_SECRET);
    expect(getSettings().lidarr[0].isDefault).toBe(false);
    expect(getSettings().droppedneedle[0].isDefault).toBe(true);

    // Update preserving redacted API key
    const updateRes = await request(app)
      .put('/settings/droppedneedle/7')
      .send({
        name: 'Renamed DroppedNeedle',
        hostname: 'dn.local',
        port: 3000,
        useSsl: false,
        apiKey: REDACTED_SECRET,
        isDefault: true,
        syncEnabled: false,
      })
      .expect(200);

    expect(updateRes.body.name).toBe('Renamed DroppedNeedle');
    expect(getSettings().droppedneedle[0].apiKey).toBe('dnk_secret_123');

    await request(app).delete('/settings/droppedneedle/7').expect(200);
    expect(getSettings().droppedneedle).toHaveLength(0);
  });

  it('tests connection via DroppedNeedleAPI.testConnection', async () => {
    vi.spyOn(
      DroppedNeedleAPI.prototype,
      'testConnection'
    ).mockResolvedValueOnce({
      version: '3.4.0',
      channel: 'stable',
      totalAlbums: 150,
      totalArtists: 40,
      totalTracks: 1800,
    });

    const app = createApp();
    const res = await request(app)
      .post('/settings/droppedneedle/test')
      .send({
        hostname: 'dn.local',
        port: 3000,
        useSsl: false,
        apiKey: 'dnk_secret_123',
      })
      .expect(200);

    expect(res.body).toEqual({
      version: '3.4.0',
      channel: 'stable',
      totalAlbums: 150,
      totalArtists: 40,
      totalTracks: 1800,
    });
  });
});
