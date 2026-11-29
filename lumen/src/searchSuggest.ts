// Search suggestions while typing: GET /search/suggest answers from the server's in-memory
// index (library, recent answers, trending, popular people) in about 100 ms.
import { useEffect, useState } from 'react';
import { api } from './api';

export type SuggestionItem = {
  mediaType:
    | 'movie'
    | 'tv'
    | 'person'
    | 'collection'
    | 'album'
    | 'artist'
    | 'book'
    | 'author'
    | 'comic';
  id: number | string;
  title: string;
  year?: string;
  posterPath?: string;
  subtitle?: string;
  owned?: boolean;
};
export type SuggestionQuery = { text: string; kind: 'intent' | 'correction' };
export type SuggestionReply = {
  query: string;
  queries: SuggestionQuery[];
  titles: SuggestionItem[];
  people: SuggestionItem[];
  didYouMean?: string;
};

// wait this long after the last key before asking; each new key cancels the last ask
export const SUGGEST_DEBOUNCE_MS = 120;

/** Where a suggestion opens, or null when it has no page of its own. */
export function suggestionHref(item: SuggestionItem): string | null {
  const id = encodeURIComponent(String(item.id));
  switch (item.mediaType) {
    case 'movie':
      return `/movie/${id}`;
    case 'tv':
      return `/tv/${id}`;
    case 'person':
      return `/person/${id}`;
    case 'collection':
      return `/collection/${id}`;
    case 'album':
      return `/music/${id}`;
    case 'artist':
      return `/artist/${id}`;
    case 'book':
      return `/book/${id}`;
    case 'author':
      return `/author/${id}`;
    case 'comic':
      return `/comic/${id}`;
    default:
      return null;
  }
}

/**
 * Suggestions for what is being typed. Debounced, and a newer term aborts the
 * request for an older one, so a slow answer never replaces a newer list.
 */
export function useSearchSuggestions(term: string, enabled: boolean) {
  const [reply, setReply] = useState<SuggestionReply | null>(null);
  const trimmed = term.trim();
  useEffect(() => {
    if (!enabled || trimmed.length < 2) {
      setReply(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<SuggestionReply>(
        `/search/suggest?q=${encodeURIComponent(trimmed.slice(0, 100))}`,
        { signal: controller.signal, invalidateCache: false }
      )
        .then((next) => {
          if (!controller.signal.aborted) setReply(next);
        })
        .catch(() => {
          // suggestions are optional: a failed ask just shows none
          if (!controller.signal.aborted) setReply(null);
        });
    }, SUGGEST_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed, enabled]);
  // an answer for an older term is not shown under a newer one
  return reply && reply.query === trimmed ? reply : null;
}
