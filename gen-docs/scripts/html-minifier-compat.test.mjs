import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { minify } = require('html-minifier-terser');

test('CJS html-minifier-terser consumers receive an async fixed minifier', async () => {
  const result = minify('<!doctype html><p>  SeerrNG   docs </p>', {
    collapseWhitespace: true,
    useShortDoctype: true,
    removeScriptTypeAttributes: true,
    removeStyleLinkTypeAttributes: true,
    sortClassName: false,
  });

  assert.equal(typeof result?.then, 'function');
  assert.equal(await result, '<!doctype html><p>SeerrNG docs</p>');
});

test('legacy type-removal options are mapped to current default-type handling', async () => {
  const result = await minify(
    '<script type="text/javascript">let x = 1;</script><link rel="stylesheet" type="text/css" href="app.css">',
    {
      removeScriptTypeAttributes: true,
      removeStyleLinkTypeAttributes: true,
    },
  );

  assert.doesNotMatch(result, /type="text\/(?:javascript|css)"/);
});
