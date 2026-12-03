import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Schema as it existed when the app used `synchronize: true`.
 *
 * Databases created by the old auto-sync already contain these tables, so this
 * migration only creates them on a fresh database and is a no-op otherwise.
 */
export class Baseline1764800000000 implements MigrationInterface {
  name = 'Baseline1764800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const existing: unknown[] = await queryRunner.query(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user'`,
    );
    if (existing.length > 0) {
      return;
    }

    await queryRunner.query(`CREATE TABLE "user" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "email" varchar NOT NULL, "password" varchar NOT NULL, "role" varchar NOT NULL DEFAULT ('user'), "passwordResetTokenHash" varchar, "passwordResetExpiresAt" integer, CONSTRAINT "UQ_e12875dfb3b1d92d7d7c5377e22" UNIQUE ("email"))`);
    await queryRunner.query(`CREATE TABLE "patient" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "firstName" varchar NOT NULL, "lastName" varchar NOT NULL, "patientId" varchar NOT NULL, "email" varchar, "phone" varchar, "dateOfBirth" date, "gender" varchar, "allergies" text, "chronicConditions" text, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), CONSTRAINT "UQ_9e4aae494b9d607dd7476c49f03" UNIQUE ("patientId"))`);
    await queryRunner.query(`CREATE TABLE "doctor" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "firstName" varchar NOT NULL, "lastName" varchar NOT NULL, "doctorCode" varchar NOT NULL, "specialization" varchar, "hospitalName" varchar, "phone" varchar, "email" varchar, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), CONSTRAINT "UQ_ed35c5b941fe4c93bb10139917a" UNIQUE ("doctorCode"))`);
    await queryRunner.query(`CREATE TABLE "task" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "title" varchar NOT NULL, "isCompleted" boolean NOT NULL DEFAULT (0), "description" varchar NOT NULL, "status" varchar NOT NULL, "userId" integer NOT NULL, CONSTRAINT "FK_f316d3fe53497d4d8a2957db8b9" FOREIGN KEY ("userId") REFERENCES "user" ("id") ON DELETE CASCADE ON UPDATE NO ACTION)`);
    await queryRunner.query(`CREATE TABLE "visit" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "visitDate" date NOT NULL, "reasonForVisit" varchar, "diagnosis" text, "notes" text, "followUpPlan" varchar, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "patientId" integer NOT NULL, "doctorId" integer NOT NULL, CONSTRAINT "FK_0f994812406b1deb208e79c0b30" FOREIGN KEY ("patientId") REFERENCES "patient" ("id") ON DELETE CASCADE ON UPDATE NO ACTION, CONSTRAINT "FK_426fe8965f87aa612e10c691968" FOREIGN KEY ("doctorId") REFERENCES "doctor" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION)`);
    await queryRunner.query(`CREATE TABLE "document" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "title" varchar NOT NULL, "type" varchar NOT NULL, "doctorName" varchar, "hospitalName" varchar, "documentDate" date, "fileUrl" varchar, "mimeType" varchar, "summary" text, "extractedText" text, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "patientId" integer, "visitId" integer, "status" varchar NOT NULL DEFAULT ('saved'), "assignee" varchar, CONSTRAINT "FK_23633a09487373afcc79ccb5f68" FOREIGN KEY ("visitId") REFERENCES "visit" ("id") ON DELETE SET NULL ON UPDATE NO ACTION, CONSTRAINT "FK_a8bc83067eee5da72a492a1e12b" FOREIGN KEY ("patientId") REFERENCES "patient" ("id") ON DELETE SET NULL ON UPDATE NO ACTION)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "document"`);
    await queryRunner.query(`DROP TABLE "visit"`);
    await queryRunner.query(`DROP TABLE "task"`);
    await queryRunner.query(`DROP TABLE "doctor"`);
    await queryRunner.query(`DROP TABLE "patient"`);
    await queryRunner.query(`DROP TABLE "user"`);
  }
}
