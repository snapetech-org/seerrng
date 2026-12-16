import type { MigrationInterface, QueryRunner } from 'typeorm';

export class RecordDownloadRetryTimes1797451300000 implements MigrationInterface {
  public async up(runner: QueryRunner): Promise<void> {
    await runner.query(
      'ALTER TABLE "download_recovery_state" ADD COLUMN "retryTimes" text'
    );
    await runner.query(
      'CREATE INDEX "IDX_download_recovery_media" ON "download_recovery_state" ("serviceType","serviceId","externalServiceId","updatedAt")'
    );
  }

  public async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP INDEX "IDX_download_recovery_media"');
    await runner.query(
      'ALTER TABLE "download_recovery_state" DROP COLUMN "retryTimes"'
    );
  }
}
