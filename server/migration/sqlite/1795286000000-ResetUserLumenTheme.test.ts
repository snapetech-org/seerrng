import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DataSource } from 'typeorm';
import { ResetUserLumenTheme1795286000000 } from './1795286000000-ResetUserLumenTheme';

test('resets existing account appearance while preserving other preferences', async () => {
  const source = await new DataSource({
    type: 'better-sqlite3',
    database: ':memory:',
    migrations: [ResetUserLumenTheme1795286000000],
  }).initialize();
  try {
    await source.query(`CREATE TABLE user_settings (
      id integer PRIMARY KEY,
      lumenPreferences text,
      advancedThemeOverrides text,
      interfaceThemeIsDefault boolean NOT NULL DEFAULT true
    )`);
    await source.query(`INSERT INTO user_settings VALUES
      (1, '{"theme":"light","rows":{"hero":false}}', '{"--palette-blue":"#fff"}', false),
      (2, NULL, NULL, true)`);
    await source.runMigrations();
    assert.deepEqual(
      await source.query('SELECT * FROM user_settings ORDER BY id'),
      [
        {
          id: 1,
          lumenPreferences: '{"rows":{"hero":false}}',
          advancedThemeOverrides: null,
          interfaceThemeIsDefault: 1,
        },
        {
          id: 2,
          lumenPreferences: null,
          advancedThemeOverrides: null,
          interfaceThemeIsDefault: 1,
        },
      ]
    );
    await source.query(
      `UPDATE user_settings SET lumenPreferences = '{"theme":"system"}' WHERE id = 1`
    );
    assert.deepEqual(await source.runMigrations(), []);
    assert.equal(
      (
        await source.query(
          'SELECT lumenPreferences FROM user_settings WHERE id = 1'
        )
      )[0].lumenPreferences,
      '{"theme":"system"}'
    );
  } finally {
    await source.destroy();
  }
});
