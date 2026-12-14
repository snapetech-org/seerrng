import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ResetUserLumenTheme1795286000000 implements MigrationInterface {
  public async up(runner: QueryRunner): Promise<void> {
    const preferences =
      runner.connection.options.type === 'postgres'
        ? `("lumenPreferences"::jsonb - 'theme')::text`
        : `json_remove("lumenPreferences", '$.theme')`;

    await runner.query(`
      UPDATE "user_settings"
      SET "lumenPreferences" = ${preferences}
      WHERE "lumenPreferences" IS NOT NULL
    `);
    await runner.query(`
      UPDATE "user_settings"
      SET "advancedThemeOverrides" = NULL, "interfaceThemeIsDefault" = TRUE
      WHERE "advancedThemeOverrides" IS NOT NULL OR NOT "interfaceThemeIsDefault"
    `);
  }

  // Previous user appearance choices cannot be reconstructed.
  public async down(): Promise<void> {}
}
