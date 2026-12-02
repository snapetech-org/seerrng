// Gathers the streamed global search into page-shaped snapshots for the Search page: every
// group's results as they arrive, the top result, how the query was understood, and which
// sources did not answer. Falls back to the classic /search when the stream is unavailable.
import { api, ApiError } from './api';
import {
  streamPathFor,
  streamSearch,
  type SearchIntentInfo,
  type TopResult,
} from './searchStream';

export type StreamedSearchSnapshot<T> = {
  results: T[];
  totalPages: number;
  intent?: SearchIntentInfo;
  topResult?: TopResult<T>;
  correctedQuery?: string;
  didYouMean?: string;
  /** Plain names of sources that did not answer ("Music", "Books"). */
  failedSources: string[];
  /** Every group has answered (or given up). */
  done: boolean;
  /** A group answered with an error the page should mention. */
  partial: boolean;
};

type ClassicPage<T> = {
  results: T[];
  totalPages: number;
  partial?: boolean;
  failedSources?: string[];
  intent?: SearchIntentInfo;
  topResult?: TopResult<T>;
  correctedQuery?: string;
};

const isMusicTopResult = <T>(topResult?: TopResult<T>): boolean => {
  const mediaType = (topResult?.item as { mediaType?: string } | undefined)
    ?.mediaType;
  return mediaType === 'album' || mediaType === 'artist';
};

/**
 * Runs the search behind `searchPath` (a classic `/search?...` path) as a stream when it
 * can, calling `onUpdate` after each answer, and resolves with the final snapshot.
 * `groups` limits the provider groups (Lumen reads books and comics elsewhere).
 */
export async function runStreamedSearch<T>(
  searchPath: string,
  {
    groups,
    signal,
    onUpdate,
    ignoreMusicTopResult = false,
  }: {
    groups?: string[];
    signal?: AbortSignal;
    onUpdate?: (snapshot: StreamedSearchSnapshot<T>) => void;
    ignoreMusicTopResult?: boolean;
  } = {}
): Promise<StreamedSearchSnapshot<T>> {
  const streamPath = streamPathFor(searchPath, groups);
  const byGroup = new Map<string, T[]>();
  const order = groups ?? [
    'video',
    'music',
    'books',
    'authors',
    'comics',
    'magazines',
  ];
  const snapshot: StreamedSearchSnapshot<T> = {
    results: [],
    totalPages: 1,
    failedSources: [],
    done: false,
    partial: false,
  };
  const emit = () => {
    snapshot.results = order.flatMap((group) => byGroup.get(group) ?? []);
    onUpdate?.({ ...snapshot, failedSources: [...snapshot.failedSources] });
  };
  const fail = (source: string) => {
    if (!snapshot.failedSources.includes(source))
      snapshot.failedSources.push(source);
    snapshot.partial = true;
  };

  if (streamPath) {
    try {
      await streamSearch<T>(
        streamPath,
        (event) => {
          if (event.type === 'intent') {
            snapshot.intent = event.intent;
            snapshot.didYouMean = event.didYouMean;
            emit();
          } else if (event.type === 'results') {
            byGroup.set(event.group, event.results ?? []);
            snapshot.totalPages = Math.max(
              snapshot.totalPages,
              event.totalPages || 1
            );
            // the first top result stays put unless a later one is better: it comes from the
            // query's intent where the first was only a title match, or the server ranks it higher
            // ("the bear": the series' card replaces an album called The Bear that answered first)
            const incomingTop =
              ignoreMusicTopResult && isMusicTopResult(event.topResult)
                ? undefined
                : event.topResult;
            if (
              incomingTop &&
              (!snapshot.topResult ||
                (snapshot.topResult.reason === 'match' &&
                  incomingTop.reason === 'intent') ||
                (snapshot.topResult.reason === incomingTop.reason &&
                  (incomingTop.rank ?? 0) > (snapshot.topResult.rank ?? 0)))
            ) {
              snapshot.topResult = incomingTop;
            }
            if (event.correctedQuery)
              snapshot.correctedQuery = event.correctedQuery;
            for (const source of event.failedSources ?? []) fail(source);
            emit();
          } else if (event.type === 'error') {
            fail(event.message.replace(/ did not answer in time\.$/, ''));
            emit();
          } else if (event.type === 'done') {
            for (const source of event.failedSources ?? []) fail(source);
            snapshot.totalPages = Math.max(
              snapshot.totalPages,
              event.totalPages || 1
            );
            snapshot.done = true;
            emit();
          }
        },
        signal
      );
      snapshot.done = true;
      return snapshot;
    } catch (error) {
      if (signal?.aborted) throw error;
      // groups already shown stay; the classic search fills in the rest below
      if (byGroup.size > 0 && snapshot.done) return snapshot;
    }
  }

  const page = await api<ClassicPage<T>>(searchPath, { signal });
  snapshot.results = page.results;
  snapshot.totalPages = page.totalPages || 1;
  snapshot.intent = page.intent ?? snapshot.intent;
  const fallbackTop =
    ignoreMusicTopResult && isMusicTopResult(page.topResult)
      ? undefined
      : page.topResult;
  snapshot.topResult = fallbackTop ?? snapshot.topResult;
  snapshot.correctedQuery = page.correctedQuery;
  if (page.partial) {
    for (const source of page.failedSources ?? []) fail(source);
    snapshot.partial = true;
  }
  snapshot.done = true;
  onUpdate?.({ ...snapshot });
  return snapshot;
}

export const isAbort = (error: unknown) =>
  (error instanceof DOMException && error.name === 'AbortError') ||
  (error instanceof ApiError && error.status === 0);
