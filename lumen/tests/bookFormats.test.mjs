import assert from 'node:assert/strict';
import test from 'node:test';
import { bookFormatServiceEnabled } from '../src/bookFormats.ts';

const formats = (settings) =>
  ['ebook', 'audiobook'].filter((format) =>
    bookFormatServiceEnabled(settings, format)
  );

test('an audiobook service does not enable ebook discovery', () => {
  assert.deepEqual(
    formats({
      booksEnabled: true,
      ebookServiceEnabled: false,
      audiobookServiceEnabled: true,
      readmeabookEnabled: false,
    }),
    ['audiobook']
  );
});

test('ebook services, dual-format services and ReadMeABook keep their own formats', () => {
  assert.deepEqual(
    formats({
      booksEnabled: true,
      ebookServiceEnabled: true,
      audiobookServiceEnabled: false,
      readmeabookEnabled: false,
    }),
    ['ebook']
  );
  assert.deepEqual(
    formats({
      booksEnabled: true,
      ebookServiceEnabled: true,
      audiobookServiceEnabled: true,
    }),
    ['ebook', 'audiobook']
  );
  assert.deepEqual(
    formats({
      booksEnabled: false,
      ebookServiceEnabled: false,
      audiobookServiceEnabled: false,
      readmeabookEnabled: true,
    }),
    ['audiobook']
  );
});

test('explicit format flags override the legacy book flag', () => {
  assert.deepEqual(
    formats({
      booksEnabled: true,
      ebookServiceEnabled: false,
      audiobookServiceEnabled: false,
      readmeabookEnabled: false,
    }),
    []
  );
});

test('older servers retain book navigation, while missing settings do not enable requests', () => {
  assert.deepEqual(formats({ booksEnabled: true }), ['ebook', 'audiobook']);
  for (const settings of [null, undefined, {}, { booksEnabled: false }])
    assert.deepEqual(formats(settings), []);
});
