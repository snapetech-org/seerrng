import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateTogetherSeats1797451200000 implements MigrationInterface {
  name = 'CreateTogetherSeats1797451200000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE "together_seat" (
        "userId" integer NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
        "series" integer NOT NULL,
        "otherId" integer REFERENCES "user"("id") ON DELETE CASCADE,
        "pair" varchar(32) NOT NULL,
        "revision" varchar(32) NOT NULL,
        "invite" varchar(64),
        "expires" TIMESTAMP WITH TIME ZONE,
        "season" integer NOT NULL DEFAULT 1,
        "episode" integer NOT NULL DEFAULT 0,
        PRIMARY KEY ("userId","series")
      )`);
    await runner.query(
      'CREATE INDEX "IDX_together_pair" ON "together_seat" ("pair")'
    );
    await runner.query(
      'CREATE UNIQUE INDEX "UQ_together_invite" ON "together_seat" ("invite")'
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE "together_seat"');
  }
}
