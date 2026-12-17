import { expect, it } from 'vitest';
import { franchiseAnchor } from './route';

it('canonicalizes a single TV or anime anchor for cache and API keys', () => {
  expect(franchiseAnchor('tv', '0042')).toEqual({ mediaType: 'tv', id: '42' });
  expect(franchiseAnchor('anime', '9999999999')).toEqual({
    mediaType: 'anime',
    id: '9999999999',
  });
});

it('rejects ambiguous or unsupported franchise routes', () => {
  for (const kind of ['movie', 'TV', ['tv'], undefined]) {
    expect(franchiseAnchor(kind, '1')).toBeUndefined();
  }
  for (const id of [
    '',
    '0',
    '12345678901',
    '1/2',
    '1?x',
    '1.5',
    ['1'],
    undefined,
  ]) {
    expect(franchiseAnchor('anime', id)).toBeUndefined();
  }
});
