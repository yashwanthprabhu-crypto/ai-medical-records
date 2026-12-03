import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds email verification and session revocation to `user`.
 *
 *  - Existing accounts are marked verified at migration time: they were
 *    created before verification existed and their owners may already be
 *    using them. New public sign-ups must verify by email before signing in.
 *  - `sessionVersion` starts at 0. Sessions issued before this migration carry
 *    no version and are treated as version 0, so nobody is signed out by the
 *    upgrade itself; the next password reset revokes them.
 */
export class EmailVerificationSessions1764800000002 implements MigrationInterface {
  name = 'EmailVerificationSessions1764800000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "user" ADD COLUMN "emailVerifiedAt" integer`);
    await queryRunner.query(`ALTER TABLE "user" ADD COLUMN "emailVerificationTokenHash" varchar`);
    await queryRunner.query(`ALTER TABLE "user" ADD COLUMN "emailVerificationExpiresAt" integer`);
    await queryRunner.query(`ALTER TABLE "user" ADD COLUMN "sessionVersion" integer NOT NULL DEFAULT (0)`);
    await queryRunner.query(`UPDATE "user" SET "emailVerifiedAt" = CAST(strftime('%s', 'now') AS integer) * 1000`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "user" DROP COLUMN "sessionVersion"`);
    await queryRunner.query(`ALTER TABLE "user" DROP COLUMN "emailVerificationExpiresAt"`);
    await queryRunner.query(`ALTER TABLE "user" DROP COLUMN "emailVerificationTokenHash"`);
    await queryRunner.query(`ALTER TABLE "user" DROP COLUMN "emailVerifiedAt"`);
  }
}
