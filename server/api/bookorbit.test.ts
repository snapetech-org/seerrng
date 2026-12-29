import type { AxiosRequestConfig, AxiosResponse } from 'axios';
import { AxiosError } from 'axios';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { describe, it } from 'node:test';

import type { ReadarrSettings } from '@server/lib/settings';
import BookOrbitAPI from './bookorbit';

class InspectBookOrbitAPI extends BookOrbitAPI {
  public calls: {
    method: string;
    path: string;
    body?: unknown;
    config?: AxiosRequestConfig;
  }[] = [];
  public constructor(
    private responses: unknown[],
    overrides?: Partial<ReadarrSettings>
  ) {
    super({
      backend: 'bookorbit',
      bookorbitUsername: 'requester',
      apiKey: 'secret',
      hostname: 'localhost',
      port: 3000,
      useSsl: false,
      baseUrl: '',
      ...overrides,
    } as ReadarrSettings);
  }
  protected override async request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    config?: AxiosRequestConfig
  ): Promise<AxiosResponse<T>> {
    this.calls.push({ method, path, body, config });
    const response = this.responses.shift();
    if (response instanceof Error) throw response;
    return { data: response as T } as AxiosResponse<T>;
  }
}

const request = (id: number, mediaKind: 'ebook' | 'audiobook') => ({
  id,
  userId: 4,
  status: 'pending',
  mediaKind,
  matchedBookId: null,
});

describe('BookOrbit acquisition contract', () => {
  it('uses a scoped key for request writes and never retries as a password login', async () => {
    const key = 'bok_' + 'A'.repeat(49);
    const failure = new AxiosError(
      'Expired key',
      undefined,
      undefined,
      undefined,
      {
        status: 401,
      } as AxiosResponse
    );
    const api = new InspectBookOrbitAPI([undefined, failure], {
      bookorbitUsername: '',
      apiKey: key,
    });
    await api.unsubscribe(42);
    await assert.rejects(api.cancel(42), (error) => error === failure);
    assert.deepEqual(
      api.calls.map(({ method, path }) => [method, path]),
      [
        ['DELETE', '/api/v1/book-requests/42/subscription'],
        ['POST', '/api/v1/book-requests/42/cancel'],
      ]
    );
    assert.ok(
      api.calls.every(
        (call) => call.config?.headers?.Authorization === 'Bearer ' + key
      )
    );
  });

  it('checks read/write access without creating a BookOrbit request', async () => {
    const key = 'bok_' + 'A'.repeat(49);
    const readResponses = [
      { id: 4, permissions: ['book_request_access'] },
      { items: [], total: 0 },
    ];
    const api = new InspectBookOrbitAPI(
      [...readResponses, [], { version: '3.10.0' }],
      { bookorbitUsername: '', apiKey: key }
    );
    assert.deepEqual(await api.testConnection({ checkRequestAccess: true }), {
      version: '3.10.0',
      userId: 4,
    });
    assert.deepEqual(
      api.calls.map(({ method, path }) => [method, path]),
      [
        ['GET', '/api/v1/auth/me'],
        ['POST', '/api/v1/books/query'],
        ['POST', '/api/v1/book-requests/availability'],
        ['GET', '/api/v1/app-info'],
      ]
    );
    assert.deepEqual(api.calls[2].body, { items: [] });

    const readOnly = new InspectBookOrbitAPI(
      [
        ...readResponses,
        new AxiosError('Forbidden', undefined, undefined, undefined, {
          status: 403,
          data: { errorCode: 'API_KEY_READ_ONLY' },
        } as AxiosResponse),
      ],
      { bookorbitUsername: '', apiKey: key }
    );
    await assert.rejects(
      readOnly.testConnection({ checkRequestAccess: true }),
      /read and write API key/
    );
  });

  it('re-authenticates a stale token before removing its subscription', async () => {
    const api = new InspectBookOrbitAPI([
      { accessToken: 'expired' },
      new AxiosError('Expired', 'ERR_BAD_REQUEST', undefined, undefined, {
        status: 401,
      } as AxiosResponse),
      { accessToken: 'fresh' },
      undefined,
    ]);
    await api.unsubscribe(42);
    assert.deepEqual(
      api.calls.map((call) => [call.method, call.path]),
      [
        ['POST', '/api/v1/auth/login'],
        ['DELETE', '/api/v1/book-requests/42/subscription'],
        ['POST', '/api/v1/auth/login'],
        ['DELETE', '/api/v1/book-requests/42/subscription'],
      ]
    );
    assert.equal(api.calls[3].config?.headers?.Authorization, 'Bearer fresh');
  });
  it('tests a requester account and a library read before enabling the connection', async () => {
    const api = new InspectBookOrbitAPI([
      { accessToken: 'token' },
      { id: 4, permissions: ['book_request_access'] },
      { items: [], total: 0 },
      { version: '3.8.0' },
    ]);
    assert.deepEqual(await api.testConnection(), {
      version: '3.8.0',
      userId: 4,
    });
    assert.deepEqual(
      api.calls.map(({ method, path }) => [method, path]),
      [
        ['POST', '/api/v1/auth/login'],
        ['GET', '/api/v1/auth/me'],
        ['POST', '/api/v1/books/query'],
        ['GET', '/api/v1/app-info'],
      ]
    );
    assert.equal(
      (api.calls[0].body as { password: string }).password,
      'secret'
    );
    assert.deepEqual(api.calls[2].config?.headers, {
      Authorization: 'Bearer token',
    });
  });

  it('reuses one authenticated session for multiple tracked requests', async () => {
    const api = new InspectBookOrbitAPI([
      { accessToken: 'token' },
      request(91, 'ebook'),
      request(92, 'audiobook'),
    ]);

    await api.getRequest(91);
    await api.getRequest(92);

    assert.deepEqual(
      api.calls.map(({ method, path }) => [method, path]),
      [
        ['POST', '/api/v1/auth/login'],
        ['GET', '/api/v1/book-requests/91'],
        ['GET', '/api/v1/book-requests/92'],
      ]
    );
    assert.equal(api.calls[2].config?.headers?.Authorization, 'Bearer token');
  });

  it('reaches BookOrbit on a pasted LAN address directly and sends the exact password', async (t) => {
    const password = '  synthetic-%@&-password  ';
    const server = createServer(async (request, response) => {
      let data: unknown;
      if (request.url === '/bookorbit/api/v1/auth/login') {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(chunk);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (body.username === 'requester' && body.password === password) {
          data = { accessToken: 'fixture-token' };
        }
      } else if (request.headers.authorization === 'Bearer fixture-token') {
        if (request.url === '/bookorbit/api/v1/auth/me') {
          data = { id: 4, permissions: ['book_request_access'] };
        }
        if (request.url === '/bookorbit/api/v1/books/query') {
          data = { items: [], total: 0 };
        }
      }
      response.writeHead(data ? 200 : 401, {
        'content-type': 'application/json',
      });
      response.end(JSON.stringify(data ?? {}));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    t.after(() => server.close());
    const proxy = `http://127.0.0.1:${address.port}`;
    const overrides = {
      http_proxy: proxy,
      HTTP_PROXY: proxy,
      no_proxy: '',
      NO_PROXY: '',
    };
    for (const [name, value] of Object.entries(overrides)) {
      const original = process.env[name];
      process.env[name] = value;
      t.after(() => {
        if (original === undefined) delete process.env[name];
        else process.env[name] = original;
      });
    }
    const api = new BookOrbitAPI({
      backend: 'bookorbit',
      bookorbitUsername: 'requester',
      apiKey: password,
      hostname: `${proxy}/bookorbit/`,
      port: 3000,
    } as ReadarrSettings);

    assert.equal((await api.testConnection()).userId, 4);
  });

  for (const [error, reason] of [
    [
      new AxiosError('Refused', 'ECONNREFUSED'),
      /refused the connection from SeerrNG/,
    ],
    [new AxiosError('Timeout', 'ETIMEDOUT'), /timed out from SeerrNG/],
    [
      new AxiosError('Redirect', undefined, undefined, undefined, {
        status: 302,
      } as AxiosResponse),
      /redirected the API sign-in/,
    ],
  ] as const) {
    it(`explains a BookOrbit sign-in failure when the transport reports ${error.message}`, async () => {
      const api = new InspectBookOrbitAPI([error]);
      await assert.rejects(api.testConnection(), reason);
      assert.equal(api.calls.length, 1);
    });
  }

  it('keeps a failed password login from making a second attempt', async () => {
    const api = new InspectBookOrbitAPI([
      new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', undefined, undefined, {
        status: 401,
      } as AxiosResponse),
    ]);
    await assert.rejects(api.testConnection(), /rejected the account sign-in/);
    assert.equal(api.calls.length, 1);
  });

  it('reports the missing request permission after a successful sign-in', async () => {
    const api = new InspectBookOrbitAPI([
      { accessToken: 'token' },
      { id: 4, permissions: [] },
    ]);
    await assert.rejects(api.testConnection(), /Request books permission/);
    assert.equal(api.calls.length, 2);
  });

  it('submits both formats as one pair and rejects mismatched response shapes', async () => {
    const api = new InspectBookOrbitAPI([
      { accessToken: 'token' },
      {
        ebook: { request: request(7, 'ebook') },
        audiobook: { request: request(8, 'audiobook') },
      },
    ]);
    const result = await api.submitPair({
      title: 'Orbit',
      authors: ['Writer'],
    });
    assert.equal(result.ebook.id, 7);
    assert.equal(result.audiobook.id, 8);
    assert.equal(api.calls[1].path, '/api/v1/book-requests/pairs');
    assert.deepEqual(api.calls[1].body, {
      title: 'Orbit',
      authors: ['Writer'],
    });
    const invalid = new InspectBookOrbitAPI([
      { accessToken: 'token' },
      { ebook: { request: request(7, 'ebook') } },
    ]);
    await assert.rejects(
      invalid.submitPair({ title: 'Orbit', authors: [] }),
      /invalid request pair/
    );
  });

  it('scans format-specific inventory without treating metadata and covers as releases', async () => {
    const api = new InspectBookOrbitAPI([
      { accessToken: 'token' },
      {
        items: [
          {
            id: 5,
            title: 'Orbit',
            authors: ['Writer'],
            files: [
              { id: 10, format: 'epub', role: 'content' },
              { id: 11, format: 'm4b', role: 'content' },
              { id: 12, format: 'jpg', role: 'cover' },
            ],
          },
        ],
        total: 1,
      },
    ]);
    const books = await api.getImportedBooks('audiobook');
    assert.equal(books.length, 1);
    assert.equal(BookOrbitAPI.hasFormat(books[0], 'ebook'), true);
    assert.equal(BookOrbitAPI.hasFormat(books[0], 'audiobook'), true);
    assert.equal(api.calls[1].path, '/api/v1/books/query');
  });

  it('reads a bounded, format-filtered BookOrbit inventory page', async () => {
    const api = new InspectBookOrbitAPI([
      { accessToken: 'token' },
      {
        items: [
          {
            id: 7,
            title: 'Paged Orbit',
            authors: ['Writer'],
            files: [{ id: 70, format: 'epub', role: 'content' }],
          },
        ],
        total: 130,
      },
    ]);
    const result = await api.getImportedBooksPage('ebook', 2, 48);
    assert.equal(result.total, 130);
    assert.deepEqual(
      result.items.map(({ id }) => id),
      [7]
    );
    assert.deepEqual(api.calls[1].body, {
      sort: [{ field: 'title', dir: 'asc' }],
      pagination: { page: 2, size: 48 },
    });
    await assert.rejects(
      api.getImportedBooksPage('ebook', 0, 101),
      /outside the safe range/
    );
  });
});
