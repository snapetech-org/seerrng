import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserRequestDestinationDefaults1798502500000 implements MigrationInterface {
  name = 'AddUserRequestDestinationDefaults1798502500000';

  async up(runner: QueryRunner): Promise<void> {
    if (!(await runner.hasColumn('user_settings', 'requestDestinationDefaults'))) {
      await runner.query(
        'ALTER TABLE "user_settings" ADD COLUMN "requestDestinationDefaults" text'
      );
    }
  }

  async down(runner: QueryRunner): Promise<void> {
    if (await runner.hasColumn('user_settings', 'requestDestinationDefaults')) {
      await runner.query(
        'ALTER TABLE "user_settings" DROP COLUMN "requestDestinationDefaults"'
      );
    }
  }
}
