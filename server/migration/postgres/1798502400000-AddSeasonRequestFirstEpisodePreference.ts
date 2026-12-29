import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSeasonRequestFirstEpisodePreference1798502400000 implements MigrationInterface {
  name = 'AddSeasonRequestFirstEpisodePreference1798502400000';

  async up(runner: QueryRunner): Promise<void> {
    if (
      !(await runner.hasColumn(
        'user_settings',
        'seasonRequestFirstEpisodeOnly'
      ))
    ) {
      await runner.query(
        'ALTER TABLE "user_settings" ADD COLUMN "seasonRequestFirstEpisodeOnly" boolean NOT NULL DEFAULT FALSE'
      );
    }
  }

  async down(runner: QueryRunner): Promise<void> {
    if (
      await runner.hasColumn('user_settings', 'seasonRequestFirstEpisodeOnly')
    ) {
      await runner.query(
        'ALTER TABLE "user_settings" DROP COLUMN "seasonRequestFirstEpisodeOnly"'
      );
    }
  }
}
