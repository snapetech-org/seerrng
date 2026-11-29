import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserInterfaceThemeDefault1795285000000 implements MigrationInterface {
  name = 'AddUserInterfaceThemeDefault1795285000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (
      !(await queryRunner.hasColumn('user_settings', 'interfaceThemeIsDefault'))
    ) {
      await queryRunner.query(
        'ALTER TABLE "user_settings" ADD COLUMN "interfaceThemeIsDefault" boolean NOT NULL DEFAULT TRUE'
      );
      // PersiusNG was the previous system default; other stored IDs are user overrides.
      await queryRunner.query(
        `UPDATE "user_settings" SET "interfaceThemeIsDefault" = FALSE WHERE "interfaceTheme" <> 'persiusNG'`
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (
      await queryRunner.hasColumn('user_settings', 'interfaceThemeIsDefault')
    ) {
      await queryRunner.query(
        'ALTER TABLE "user_settings" DROP COLUMN "interfaceThemeIsDefault"'
      );
    }
  }
}
