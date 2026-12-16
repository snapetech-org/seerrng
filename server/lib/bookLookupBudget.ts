import { AsyncLocalStorage } from 'node:async_hooks';

export const BOOK_LOOKUP_BUDGET_MS = 25_000;
export const BOOK_REQUEST_LOOKUP_BUDGET_MS = 120_000;

/** Background dispatch may wait for a cold catalog without blocking a dialog. */
export const getBookRequestLookupBudgetMs = (
  value = process.env.BOOK_REQUEST_LOOKUP_TIMEOUT_MS
): number => {
  const parsed = Number(value);
  return value?.trim() &&
    Number.isSafeInteger(parsed) &&
    parsed >= 1_000 &&
    parsed <= 300_000
    ? parsed
    : BOOK_REQUEST_LOOKUP_BUDGET_MS;
};

/**
 * The shared lookup deadline ran out. The metadata provider was slow, not
 * wrong, so callers retry soon instead of treating the request as failed.
 */
export class BookLookupTimeoutError extends Error {
  constructor(cause?: unknown) {
    super('Book metadata lookup timed out. Please retry.', { cause });
    this.name = 'BookLookupTimeoutError';
  }
}

/** True when the error, or any error in its cause chain, is a lookup timeout. */
export const isBookLookupTimeout = (error: unknown): boolean => {
  let current = error;
  const seen = new Set<unknown>();
  for (
    let depth = 0;
    current != null && depth < 8 && !seen.has(current);
    depth++
  ) {
    seen.add(current);
    if (
      current instanceof BookLookupTimeoutError ||
      (current instanceof Error && current.name === 'BookLookupTimeoutError')
    ) {
      return true;
    }
    current = current instanceof Error ? current.cause : undefined;
  }
  return false;
};
const budget = new AsyncLocalStorage<{
  deadline: number;
  signal: AbortSignal;
}>();

export const getBookLookupBudget = () => budget.getStore();

/** One deadline includes provider detection, fallback terms and edition reads. */
export const withBookLookupBudget = async <T>(
  operation: () => Promise<T>,
  timeoutMs = BOOK_LOOKUP_BUDGET_MS
): Promise<T> => {
  if (budget.getStore()) return operation();
  const controller = new AbortController();
  const deadline = Date.now() + timeoutMs;
  const timer = setTimeout(
    () => controller.abort(new BookLookupTimeoutError()),
    timeoutMs
  );
  timer.unref();
  try {
    return await budget.run(
      { deadline, signal: controller.signal },
      async () => {
        const result = await operation();
        controller.signal.throwIfAborted();
        return result;
      }
    );
  } catch (error) {
    // Axios rejects an aborted socket with CanceledError rather than the
    // AbortSignal's reason. Preserve the deadline classification through that
    // rejection (including a socket timeout racing the abort timer).
    if (controller.signal.aborted || Date.now() >= deadline) {
      throw new BookLookupTimeoutError(error);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Share one interactive deadline across consecutive diagnostic reads.
 * A coalesced lookup may be owned by a long-running background request.
 * Stop waiting for it without cancelling the owner's work. Never pass writes.
 */
export const createBookProbe = (timeoutMs = BOOK_LOOKUP_BUDGET_MS) => {
  let deadline = Date.now() + timeoutMs;
  return async <T>(read: () => Promise<T>): Promise<T> => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new BookLookupTimeoutError();
    return withBookLookupBudget(async () => {
      const { signal } = getBookLookupBudget()!;
      signal.throwIfAborted();
      const expired = Promise.withResolvers<never>();
      const abort = () => {
        deadline = 0;
        expired.reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
      try {
        return await Promise.race([read(), expired.promise]);
      } finally {
        signal.removeEventListener('abort', abort);
      }
    }, remaining);
  };
};
