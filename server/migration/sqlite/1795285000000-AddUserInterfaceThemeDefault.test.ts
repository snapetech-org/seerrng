import assert from 'node:assert/strict';
import test from 'node:test';
import { DataSource } from 'typeorm';
import { AddUserInterfaceThemeDefault1795285000000 } from './1795285000000-AddUserInterfaceThemeDefault';

test('existing users with an explicit design retain it while system defaults follow the server', async () => {
  const source = await new DataSource({
    type: 'better-sqlite3',
    database: ':memory:',
  }).initialize();
  const runner = source.createQueryRunner();
  try {
    await runner.query(
      'CREATE TABLE "user_settings" ("id" integer PRIMARY KEY, "interfaceTheme" varchar NOT NULL DEFAULT \'persiusNG\')'
    );
    await runner.query(
      `INSERT INTO "user_settings" ("id", "interfaceTheme") VALUES (1, 'seerrNGJ'), (3, 'custom-layout')`
    );
    const migration = new AddUserInterfaceThemeDefault1795285000000();
    await migration.up(runner);
    await migration.up(runner);
    await runner.query(`INSERT INTO "user_settings" ("id") VALUES (2)`);
    assert.deepEqual(
      await runner.query(
        'SELECT "id", "interfaceTheme", "interfaceThemeIsDefault" FROM "user_settings" ORDER BY "id"'
      ),
      [
        { id: 1, interfaceTheme: 'seerrNGJ', interfaceThemeIsDefault: 0 },
        { id: 2, interfaceTheme: 'persiusNG', interfaceThemeIsDefault: 1 },
        { id: 3, interfaceTheme: 'custom-layout', interfaceThemeIsDefault: 0 },
      ]
    );
    await migration.down(runner);
    assert.equal(
      await runner.hasColumn('user_settings', 'interfaceThemeIsDefault'),
      false
    );
  } finally {
    await runner.release();
    await source.destroy();
  }
});
