import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

// searchStream.ts imports ./api for fetch helpers; the pure helpers tested here do not use it
const source = (
  await readFile(new URL('../src/searchStream.ts', import.meta.url), 'utf8')
).replace(
  /^import .*$/m,
  'const csrfHeaders = () => ({}); const strictQuery = (p) => p;'
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
  },
}).outputText;
const { takeNdjsonLines, streamPathFor, streamSearch } = await import(
  `data:text/javascript,${encodeURIComponent(compiled)}`
);

test('splits streamed text into whole JSON lines and keeps the rest', () => {
  const first = takeNdjsonLines('{"type":"intent"}\n{"type":"res');
  assert.deepEqual(first.events, [{ type: 'intent' }]);
  assert.equal(first.rest, '{"type":"res');
  const second = takeNdjsonLines(
    first.rest + 'ults"}\n\nnot json\n{"type":"done"}\n'
  );
  assert.deepEqual(second.events, [{ type: 'results' }, { type: 'done' }]);
  assert.equal(second.rest, '');
});

test('builds the stream path from a classic search path', () => {
  assert.equal(
    streamPathFor('/search?query=nate%20standup&page=1', ['video', 'music']),
    '/search/stream?query=nate%20standup&page=1&groups=video%2Cmusic'
  );
  assert.equal(
    streamPathFor('/search?query=lake+mungo&page=1'),
    '/search/stream?query=lake%20mungo&page=1'
  );
  // a real plus stays encoded
  assert.equal(
    streamPathFor('/search?query=c%2B%2B&page=1'),
    '/search/stream?query=c%2B%2B&page=1'
  );
  assert.equal(streamPathFor('/discover/movies?page=1'), null);
});

test('API paths never send a space as "+" (the request validator refuses it)', async () => {
  const api = await readFile(new URL('../src/api.ts', import.meta.url), 'utf8');
  const block = api.match(/export const strictQuery = [\s\S]*?\n};\n/)?.[0];
  assert.ok(block, 'strictQuery not found in api.ts');
  const { strictQuery } = await import(
    `data:text/javascript,${encodeURIComponent(
      ts.transpileModule(block, {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
        },
      }).outputText
    )}`
  );
  const free = new URLSearchParams({ title: "Kindred's Curse Saga (1)" });
  assert.equal(
    strictQuery(`/editions/series-narrators?${free}`),
    '/editions/series-narrators?title=Kindred%27s%20Curse%20Saga%20%281%29'
  );
  assert.equal(strictQuery('/search?query=a%2Bb'), '/search?query=a%2Bb');
  assert.equal(strictQuery('/movie/1'), '/movie/1');
});

test('reads events from a chunked response and rejects a cut-off stream', async () => {
  const encoder = new TextEncoder();
  const respond = (chunks) =>
    new Response(
      new ReadableStream({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
          controller.close();
        },
      }),
      { status: 200 }
    );
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      respond([
        '{"type":"intent","query":"x"}\n{"type":"re',
        'sults","group":"video","results":[]}\n',
        '{"type":"done","failedSources":[]}',
      ]);
    const seen = [];
    await streamSearch('/search/stream?query=x', (event) =>
      seen.push(event.type)
    );
    assert.deepEqual(seen, ['intent', 'results', 'done']);

    globalThis.fetch = async () => respond(['{"type":"intent","query":"x"}\n']);
    await assert.rejects(
      streamSearch('/search/stream?query=x', () => {}),
      /ended early/
    );

    globalThis.fetch = async () => new Response('nope', { status: 503 });
    await assert.rejects(
      streamSearch('/search/stream?query=x', () => {}),
      /503/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
