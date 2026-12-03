// The streamed global search (GET /search/stream): one JSON object per line, each provider
// group as soon as it answers, so movies and series show while books or music still load.
import { csrfHeaders, strictQuery } from './api';

export type SearchIntentInfo = {
  kind: 'title' | 'person-works' | 'discover' | 'show-season';
  entity: string;
  format?: string;
  mediaType?: string;
  genre?: string;
  year?: number;
  season?: number;
  episode?: number;
  label?: string;
  /** author, narrator, actor, artist…: the query asked for a kind of person */
  role?: string;
  sections: string[];
};

export type TopResult<T = Record<string, unknown>> = {
  kind: 'person' | 'title';
  reason: 'intent' | 'match';
  label?: string;
  item: T;
  works: T[];
  /** compares the top results of different groups: higher is the better card */
  rank?: number;
  season?: number;
  episode?: number;
};

export type SearchStreamEvent<T = Record<string, unknown>> =
  | {
      type: 'intent';
      query: string;
      intent: SearchIntentInfo;
      didYouMean?: string;
    }
  | {
      type: 'results';
      group: string;
      page: number;
      totalPages: number;
      totalResults: number;
      results: T[];
      topResult?: TopResult<T>;
      correctedQuery?: string;
      partial?: boolean;
      failedSources?: string[];
    }
  | { type: 'error'; group: string; status: number; message: string }
  | {
      type: 'done';
      totalPages: number;
      partial: boolean;
      failedSources: string[];
      elapsedMs: number;
    };

/** Splits streamed text into complete JSON lines; returns the unfinished rest. */
export function takeNdjsonLines(buffer: string): {
  events: unknown[];
  rest: string;
} {
  const events: unknown[] = [];
  let rest = buffer;
  let newline = rest.indexOf('\n');
  while (newline >= 0) {
    const line = rest.slice(0, newline).trim();
    rest = rest.slice(newline + 1);
    newline = rest.indexOf('\n');
    if (!line) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      // a damaged line is skipped; the rest of the stream still counts
    }
  }
  return { events, rest };
}

/**
 * Reads the streamed search at `path` (an /api/v1-relative /search/stream URL), calling
 * `onEvent` for each line. Resolves when the stream ends; rejects on HTTP or network
 * failure (callers fall back to the classic /search). Aborting `signal` stops reading.
 */
export async function streamSearch<T = Record<string, unknown>>(
  path: string,
  onEvent: (event: SearchStreamEvent<T>) => void,
  signal?: AbortSignal
): Promise<void> {
  const response = await fetch('/api/v1' + strictQuery(path), {
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'application/x-ndjson', ...csrfHeaders() },
    signal,
  });
  if (!response.ok || !response.body) {
    throw new Error(`Search stream failed (${response.status})`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let sawDone = false;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { events, rest } = takeNdjsonLines(buffer);
      buffer = rest;
      for (const event of events) {
        const typed = event as SearchStreamEvent<T>;
        if (typed.type === 'done') sawDone = true;
        onEvent(typed);
      }
    }
    const { events } = takeNdjsonLines(buffer + '\n');
    for (const event of events) {
      const typed = event as SearchStreamEvent<T>;
      if (typed.type === 'done') sawDone = true;
      onEvent(typed);
    }
  } finally {
    reader.releaseLock();
  }
  if (!sawDone && !signal?.aborted) {
    throw new Error('Search stream ended early');
  }
}

/** The /search/stream URL for a classic /search URL built by scopedSearchPath. */
export function streamPathFor(searchPath: string, groups?: string[]) {
  if (!searchPath.startsWith('/search?')) return null;
  const params = new URLSearchParams(searchPath.slice('/search?'.length));
  if (groups?.length) params.set('groups', groups.join(','));
  // %20, not '+': the request validator refuses '+' and the stream would fall back to /search
  return `/search/stream?${params.toString().replace(/\+/g, '%20')}`;
}
