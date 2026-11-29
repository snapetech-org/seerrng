import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  BOOK_REQUEST_LOOKUP_BUDGET_MS,
  BookLookupTimeoutError,
  getBookLookupBudget,
  getBookRequestLookupBudgetMs,
  isBookLookupTimeout,
  withBookLookupBudget,
} from '@server/lib/bookLookupBudget';

describe('bookLookupBudget', () => {
  it('bounds the configurable background timeout independently of interactive lookups', () => {
    assert.equal(getBookRequestLookupBudgetMs('180000'), 180_000);
    for (const value of ['', '0', '-1', 'Infinity', 'NaN', '300001', '1.5']) {
      assert.equal(
        getBookRequestLookupBudgetMs(value),
        BOOK_REQUEST_LOOKUP_BUDGET_MS
      );
    }
  });

  it('preserves a deadline when the transport replaces the abort reason', async () => {
    const keepAlive = setTimeout(() => undefined, 100);
    try {
      await assert.rejects(
        withBookLookupBudget(
          () =>
            new Promise((_, reject) => {
              getBookLookupBudget()!.signal.addEventListener(
                'abort',
                () => {
                  reject(new Error('canceled'));
                },
                { once: true }
              );
            }),
          5
        ),
        (error: unknown) => isBookLookupTimeout(error)
      );
    } finally {
      clearTimeout(keepAlive);
    }
  });

  it('does not classify a prompt permanent error as a timeout', async () => {
    const error = new Error('Invalid service configuration');
    await assert.rejects(
      withBookLookupBudget(async () => {
        throw error;
      }),
      (caught) => caught === error
    );
  });

  it('aborts a lookup that outlives its budget with a BookLookupTimeoutError', async () => {
    await assert.rejects(
      withBookLookupBudget(
        () => new Promise((resolve) => setTimeout(() => resolve('late'), 50)),
        5
      ),
      (error: unknown) => isBookLookupTimeout(error)
    );
  });

  it('recognizes a lookup timeout anywhere in the cause chain', () => {
    const wrapped = new Error('Bookshelf lookup failed for audiobook term', {
      cause: new Error('fallback failed', {
        cause: new BookLookupTimeoutError(),
      }),
    });

    assert.equal(isBookLookupTimeout(wrapped), true);
    assert.equal(
      isBookLookupTimeout(new Error('Invalid provider configuration')),
      false
    );
    assert.equal(isBookLookupTimeout(undefined), false);

    const cyclic = new Error('cyclic');
    cyclic.cause = cyclic;
    assert.equal(isBookLookupTimeout(cyclic), false);
  });

  it('keeps the existing timeout message', () => {
    assert.equal(
      new BookLookupTimeoutError().message,
      'Book metadata lookup timed out. Please retry.'
    );
  });
});
