import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

import { User } from '@server/entity/User';
import { Permission } from '@server/lib/permissions';
import { defaultMovies3dSettings, getSettings } from '@server/lib/settings';
import express from 'express';
import request from 'supertest';
import movieRoutes from './movie';

const appFor = (user?: User) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = user;
    next();
  });
  app.use('/movie', movieRoutes);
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
    ).get('/movie/19995/3d');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, {
      enabled: false,
      status: 'none',
      canRequest: false,
    });
  });

  it('needs a signed-in member', async () => {
    const res = await request(appFor()).get('/movie/19995/3d');
    assert.equal(res.status, 404);
    const post = await request(appFor()).post('/movie/19995/3d');
    assert.equal(post.status, 404);
  });

  it('rejects an invalid movie id', async () => {
    const res = await request(
      appFor(new User({ id: 5, permissions: Permission.REQUEST }))
    ).get('/movie/abc/3d');
    assert.equal(res.status, 404);
  });
});
