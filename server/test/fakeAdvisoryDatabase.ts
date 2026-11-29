import type { DataSource, QueryRunner } from 'typeorm';

type Waiter = { owner: symbol; resolve: () => void };

export class FakeAdvisoryDatabase {
  private readonly owners = new Map<string, symbol>();
  private readonly waiters = new Map<string, Waiter[]>();
  public connections = 0;

  public createDataSource(): Pick<DataSource, 'createQueryRunner'> {
    return {
      createQueryRunner: () => {
        const owner = Symbol('connection');
        const held = new Set<string>();
        const runner = {
          isTransactionActive: false,
          isReleased: false,
          connect: async () => {
            this.connections += 1;
          },
          startTransaction: async () => {
            runner.isTransactionActive = true;
          },
          commitTransaction: async () => {
            this.releaseAll(held, owner);
            runner.isTransactionActive = false;
          },
          rollbackTransaction: async () => {
            this.releaseAll(held, owner);
            runner.isTransactionActive = false;
          },
          release: async () => {
            runner.isReleased = true;
            this.releaseAll(held, owner);
            runner.isTransactionActive = false;
          },
          query: async (sql: string, parameters?: unknown[]) => {
            if (runner.isReleased) {
              throw new Error('Query runner already released.');
            }
            const key = String(parameters?.[0]);
            if (sql.includes('pg_advisory_xact_lock(')) {
              await this.acquire(key, owner);
              held.add(key);
              return [{ pg_advisory_xact_lock: null }];
            }
            throw new Error(`Unexpected query: ${sql}`);
          },
        };
        return runner as unknown as QueryRunner;
      },
    };
  }

  private releaseAll(held: Set<string>, owner: symbol): void {
    for (const key of held) {
      this.release(key, owner);
    }
    held.clear();
  }

  private acquire(key: string, owner: symbol): Promise<void> {
    if (!this.owners.has(key)) {
      this.owners.set(key, owner);
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      this.waiters.set(key, [
        ...(this.waiters.get(key) ?? []),
        { owner, resolve },
      ]);
    });
  }

  private release(key: string, owner: symbol): boolean {
    if (this.owners.get(key) !== owner) {
      return false;
    }

    const [next, ...remaining] = this.waiters.get(key) ?? [];
    if (next) {
      this.owners.set(key, next.owner);
      if (remaining.length) {
        this.waiters.set(key, remaining);
      } else {
        this.waiters.delete(key);
      }
      next.resolve();
    } else {
      this.owners.delete(key);
    }
    return true;
  }
}
