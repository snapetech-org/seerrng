import { getSafeHref } from '../../src/utils/safeUrl';

// Catalog links may point at a local HTTP service. Native player schemes
// belong to the playback controls, never to provider-supplied web links.
export function webHref(value?: string | null): string | undefined {
  if (typeof value !== 'string') return undefined;
  const href = getSafeHref(value);
  if (!href) return undefined;
  const local = href.startsWith('/') || href.startsWith('#');
  const input = new URL(href, 'https://lumen.invalid/');
  if (input.protocol !== 'https:' && input.protocol !== 'http:')
    return undefined;
  // Assign components independently so neither the path nor the query
  // can introduce credentials or a different scheme.
  const link = new URL('https://lumen.invalid/');
  link.hash = input.hash;
  if (href.startsWith('#')) return link.hash;
  link.pathname = input.pathname;
  link.search = input.search;
  if (local) {
    if (link.pathname.startsWith('//')) return undefined;
    return link.pathname + link.search + link.hash;
  }
  link.protocol = input.protocol;
  link.host = input.host;
  return link.origin === input.origin ? link.href : undefined;
}
