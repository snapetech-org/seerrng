import { apiTarget, artUrl } from '@lumen/api';
import { webHref } from '@lumen/webHref';
import { describe, expect, it } from 'vitest';

describe('Lumen URL policy', () => {
  it('preserves web destinations including self-hosted services', () => {
    for (const value of [
      'http://library.local:8080/item/1',
      'https://example.org/book?x=1#about',
      '/books/1',
    ]) {
      expect(webHref(value)).toBe(value);
    }
    for (const value of [
      '//example.org',
      '/folder/..//example.org',
      'https://user@example.org',
      'plex://media',
      'data:text/plain,hello',
      'javascript:void(0)',
    ]) {
      expect(webHref(value)).toBeUndefined();
    }
  });
  it('keeps image proxy routes and validated HTTPS artwork', () => {
    expect(artUrl('https://covers.openlibrary.org/b/id/1-M.jpg')).toBe(
      '/imageproxy/openlibrarycovers/b/id/1-M.jpg'
    );
    expect(artUrl('/api/v1/music/song-art?id=1')).toBe(
      '/api/v1/music/song-art?id=1'
    );
    const bookCover = '/api/v1/my-books/sources/service:3/items/12/cover';
    expect(artUrl(bookCover)).toBe(bookCover);
    expect(artUrl(bookCover.replace('12', '..'))).toBeUndefined();
    expect(artUrl(bookCover.replace('service:3', 'auto'))).toBeUndefined();
    expect(artUrl('https://images.example/album.jpg')).toBe(
      'https://images.example/album.jpg'
    );
    expect(artUrl('data:text/plain,hello')).toBeUndefined();
  });
  it('keeps API calls under the fixed route and encodes search terms', () => {
    expect(apiTarget('/search?query=a+b')).toBe('/api/v1/search?query=a%20b');
    for (const path of [
      '//other',
      '/..',
      '/%2e%2e/settings',
      'https://example.org/',
      '/path#fragment',
    ]) {
      expect(() => apiTarget(path)).toThrow('Invalid API path');
    }
  });
});
