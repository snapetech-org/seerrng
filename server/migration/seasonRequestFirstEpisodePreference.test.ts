import { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { AddSeasonRequestFirstEpisodePreference1798502400000 as PostgresMigration } from './postgres/1798502400000-AddSeasonRequestFirstEpisodePreference';
import { AddSeasonRequestFirstEpisodePreference1798502400000 as SqliteMigration } from './sqlite/1798502400000-AddSeasonRequestFirstEpisodePreference';

describe('first-episode season request preference migration', () => {
  it('adds a disabled per-user default and can be rolled back', async () => {
    const source = await new DataSource({
      type: 'better-sqlite3',
      database: ':memory:',
    }).initialize();
    const runner = source.createQueryRunner();

    try {
      await runner.query(
        'CREATE TABLE "user_settings" ("id" integer PRIMARY KEY)'
      );
      await runner.query('INSERT INTO "user_settings" ("id") VALUES (1)');

      const migration = new SqliteMigration();
      await migration.up(runner);
      await migration.up(runner);

      expect(
        await runner.query(
          'SELECT "seasonRequestFirstEpisodeOnly" FROM "user_settings" WHERE "id" = 1'
        )
      ).toEqual([{ seasonRequestFirstEpisodeOnly: 0 }]);

      await migration.down(runner);
      expect(
        await runner.hasColumn('user_settings', 'seasonRequestFirstEpisodeOnly')
      ).toBe(false);
      expect(new PostgresMigration().name).toBe(migration.name);
    } finally {
      await runner.release();
      await source.destroy();
    }
  });
});
