import assert from 'node:assert/strict';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';

import { User } from '@server/entity/User';
import { Permission } from '@server/lib/permissions';
import { defaultMovies3dSettings, getSettings } from '@server/lib/settings';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import request from 'supertest';
import movieRoutes from './movie';
import movies3dSettingsRoutes from './settings/movies3d';

const appFor = (user?: User) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = user;
    next();
  });
  // the real app checks every request against seerr-api.yml first
  app.use(
    OpenApiValidator.middleware({
      apiSpec: path.join(process.cwd(), 'seerr-api.yml'),
      validateRequests: true,
      validateSecurity: false,
    })
  );
  app.use('/api/v1/movie', movieRoutes);
  app.use('/api/v1/settings/movies3d', movies3dSettingsRoutes);
  app.use(
    (
      err: { status?: number; message?: string },
      _req: express.Request,
      res: express.Response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- Express error handlers need four arguments
      _next: express.NextFunction
    ) => {
      res.status(err.status ?? 500).json({ message: err.message });
    }
  );
  return app;
};

afterEach(() => {
  getSettings().movies3d = defaultMovies3dSettings();
});

describe('movie 3D routes', () => {
  it('reports 3D as off when it is not set up', async () => {
    const res = await request(
      appFor(new User({ id: 5, permissions: Permission.REQUEST }))
    ).get('/api/v1/movie/19995/3d');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      enabled: false,
      status: 'none',
      canRequest: false,
    });
  });

  it('needs a signed-in member', async () => {
    const res = await request(appFor()).get('/api/v1/movie/19995/3d');
    assert.equal(res.status, 404);
    const post = await request(appFor()).post('/api/v1/movie/19995/3d');
    assert.equal(post.status, 404);
  });

  it('lets admins read the 3D settings with the key hidden', async () => {
    getSettings().movies3d = {
      ...defaultMovies3dSettings(),
      apiKey: 'secret',
    };
    const res = await request(
      appFor(new User({ id: 1, permissions: Permission.ADMIN }))
    ).get('/api/v1/settings/movies3d');
    assert.equal(res.status, 200);
    assert.equal(res.body.apiKeyConfigured, true);
    assert.notEqual(res.body.apiKey, 'secret');
  });

  it('rejects an invalid movie id', async () => {
    const res = await request(
      appFor(new User({ id: 5, permissions: Permission.REQUEST }))
    ).get('/api/v1/movie/abc/3d');
    // the API spec turns non-numeric ids away before the route runs
    assert.equal(res.status, 400);
  });
});
