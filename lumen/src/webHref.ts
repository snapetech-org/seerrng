import { getSafeHref } from '../../src/utils/safeUrl';

// Catalog links may point at a local HTTP service. Native player schemes
// belong to the playback controls, never to provider-supplied web links.
export function webHref(value?: string | null): string | undefined {
  if (typeof value !== 'string') return undefined;
  const href = getSafeHref(value);
  if (!href) return undefined;
  if (href.startsWith('/')) return '/' + href.slice(1);
  if (href.startsWith('#')) return '#' + href.slice(1);
  const url = new URL(href);
  const target = url.host + url.pathname + url.search + url.hash;
  if (url.protocol === 'https:') return 'https://' + target;
  if (url.protocol === 'http:') return 'http://' + target;
  return undefined;
}
