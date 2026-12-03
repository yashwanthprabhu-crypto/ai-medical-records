import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Introduces organizations (tenants), invitations, the append-only audit log,
 * the file-deletion outbox, rate-limit buckets, and upload scan metadata.
 *
 * Backfill strategy for databases that already contain data:
 *  - If any user, patient, doctor, visit or document exists, a single
 *    organization named "Default organization" is created and every existing
 *    row is assigned to it. Before this migration there was only one implicit
 *    tenant, so this preserves exactly who could see what.
 *  - Every existing user is set to role `pending` (no access). Nobody is
 *    promoted automatically. An operator must grant roles afterwards with
 *    `npm run cli -- assign-user --email <email> --organization-id <id> --role admin`.
 *  - Patient MRNs and doctor codes change from globally unique to unique per
 *    organization. Existing data satisfies this because it was globally unique.
 *
 * TypeORM disables SQLite foreign-key enforcement while migrations run, so the
 * table rebuilds below do not cascade. Integrity is verified with
 * PRAGMA foreign_key_check before the migration commits.
 */
export class TenancyAuditUploads1764800000001 implements MigrationInterface {
  name = 'TenancyAuditUploads1764800000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // New tables
    await queryRunner.query(`CREATE TABLE "organization" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "name" varchar NOT NULL, "createdAt" datetime NOT NULL DEFAULT (datetime('now')))`);
    await queryRunner.query(`CREATE TABLE "invitation" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "organizationId" integer NOT NULL, "email" varchar NOT NULL, "role" varchar NOT NULL, "tokenHash" varchar NOT NULL, "expiresAt" integer NOT NULL, "createdByUserId" integer, "acceptedAt" integer, "acceptedByUserId" integer, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), CONSTRAINT "FK_5c00d7d515395f91bd1fee19f32" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE CASCADE ON UPDATE NO ACTION)`);
    await queryRunner.query(`CREATE INDEX "IDX_5c00d7d515395f91bd1fee19f3" ON "invitation" ("organizationId") `);
    await queryRunner.query(`CREATE UNIQUE INDEX "IDX_676ef6471ce7176869d73365a4" ON "invitation" ("tokenHash") `);
    await queryRunner.query(`CREATE TABLE "audit_log" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "occurredAt" datetime NOT NULL, "actorUserId" integer, "organizationId" integer, "action" varchar NOT NULL, "resourceType" varchar NOT NULL, "resourceId" varchar, "outcome" varchar NOT NULL, "requestId" varchar, "ipAddress" varchar, "metadata" text)`);
    await queryRunner.query(`CREATE INDEX "IDX_audit_log_org_time" ON "audit_log" ("organizationId", "occurredAt") `);
    await queryRunner.query(`CREATE TRIGGER "audit_log_no_update" BEFORE UPDATE ON "audit_log" BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END`);
    await queryRunner.query(`CREATE TRIGGER "audit_log_no_delete" BEFORE DELETE ON "audit_log" BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END`);
    await queryRunner.query(`CREATE TABLE "file_deletion" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "storedFileName" varchar NOT NULL, "organizationId" integer NOT NULL, "status" varchar NOT NULL DEFAULT ('pending'), "attempts" integer NOT NULL DEFAULT (0), "lastError" varchar, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')))`);
    await queryRunner.query(`CREATE TABLE "rate_limit_bucket" ("key" varchar PRIMARY KEY NOT NULL, "count" integer NOT NULL, "resetAt" integer NOT NULL)`);

    // Backfill organization (only when there is existing data to own)
    await queryRunner.query(`INSERT INTO "organization" ("name") SELECT 'Default organization' WHERE EXISTS (SELECT 1 FROM "user") OR EXISTS (SELECT 1 FROM "patient") OR EXISTS (SELECT 1 FROM "doctor") OR EXISTS (SELECT 1 FROM "visit") OR EXISTS (SELECT 1 FROM "document")`);
    const defaultOrg = `(SELECT MIN("id") FROM "organization")`;

    // user: organization membership; everyone starts pending (no access)
    await queryRunner.query(`CREATE TABLE "temporary_user" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "email" varchar NOT NULL, "password" varchar NOT NULL, "role" varchar NOT NULL DEFAULT ('pending'), "passwordResetTokenHash" varchar, "passwordResetExpiresAt" integer, "organizationId" integer, CONSTRAINT "UQ_e12875dfb3b1d92d7d7c5377e22" UNIQUE ("email"), CONSTRAINT "FK_dfda472c0af7812401e592b6a61" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION)`);
    await queryRunner.query(`INSERT INTO "temporary_user" ("id", "email", "password", "role", "passwordResetTokenHash", "passwordResetExpiresAt", "organizationId") SELECT "id", "email", "password", 'pending', NULL, NULL, ${defaultOrg} FROM "user"`);
    await queryRunner.query(`DROP TABLE "user"`);
    await queryRunner.query(`ALTER TABLE "temporary_user" RENAME TO "user"`);
    await queryRunner.query(`CREATE INDEX "IDX_dfda472c0af7812401e592b6a6" ON "user" ("organizationId") `);

    // patient: MRN unique per organization
    await queryRunner.query(`CREATE TABLE "temporary_patient" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "firstName" varchar NOT NULL, "lastName" varchar NOT NULL, "patientId" varchar NOT NULL, "email" varchar, "phone" varchar, "dateOfBirth" date, "gender" varchar, "allergies" text, "chronicConditions" text, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), "organizationId" integer NOT NULL, CONSTRAINT "UQ_patient_org_mrn" UNIQUE ("organizationId", "patientId"), CONSTRAINT "FK_5b2397de5a1a3019b7c8167dd72" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION)`);
    await queryRunner.query(`INSERT INTO "temporary_patient" ("id", "firstName", "lastName", "patientId", "email", "phone", "dateOfBirth", "gender", "allergies", "chronicConditions", "createdAt", "updatedAt", "organizationId") SELECT "id", "firstName", "lastName", "patientId", "email", "phone", "dateOfBirth", "gender", "allergies", "chronicConditions", "createdAt", "updatedAt", ${defaultOrg} FROM "patient"`);
    await queryRunner.query(`DROP TABLE "patient"`);
    await queryRunner.query(`ALTER TABLE "temporary_patient" RENAME TO "patient"`);

    // doctor: provider code unique per organization
    await queryRunner.query(`CREATE TABLE "temporary_doctor" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "firstName" varchar NOT NULL, "lastName" varchar NOT NULL, "doctorCode" varchar NOT NULL, "specialization" varchar, "hospitalName" varchar, "phone" varchar, "email" varchar, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), "organizationId" integer NOT NULL, CONSTRAINT "UQ_doctor_org_code" UNIQUE ("organizationId", "doctorCode"), CONSTRAINT "FK_07783d2445f58ed4fb73c31d694" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION)`);
    await queryRunner.query(`INSERT INTO "temporary_doctor" ("id", "firstName", "lastName", "doctorCode", "specialization", "hospitalName", "phone", "email", "createdAt", "updatedAt", "organizationId") SELECT "id", "firstName", "lastName", "doctorCode", "specialization", "hospitalName", "phone", "email", "createdAt", "updatedAt", ${defaultOrg} FROM "doctor"`);
    await queryRunner.query(`DROP TABLE "doctor"`);
    await queryRunner.query(`ALTER TABLE "temporary_doctor" RENAME TO "doctor"`);

    // visit
    await queryRunner.query(`CREATE TABLE "temporary_visit" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "visitDate" date NOT NULL, "reasonForVisit" varchar, "diagnosis" text, "notes" text, "followUpPlan" varchar, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "patientId" integer NOT NULL, "doctorId" integer NOT NULL, "organizationId" integer NOT NULL, CONSTRAINT "FK_426fe8965f87aa612e10c691968" FOREIGN KEY ("doctorId") REFERENCES "doctor" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION, CONSTRAINT "FK_0f994812406b1deb208e79c0b30" FOREIGN KEY ("patientId") REFERENCES "patient" ("id") ON DELETE CASCADE ON UPDATE NO ACTION, CONSTRAINT "FK_f6e348d24dc38989bf32dade7c4" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION)`);
    await queryRunner.query(`INSERT INTO "temporary_visit" ("id", "visitDate", "reasonForVisit", "diagnosis", "notes", "followUpPlan", "createdAt", "patientId", "doctorId", "organizationId") SELECT "id", "visitDate", "reasonForVisit", "diagnosis", "notes", "followUpPlan", "createdAt", "patientId", "doctorId", ${defaultOrg} FROM "visit"`);
    await queryRunner.query(`DROP TABLE "visit"`);
    await queryRunner.query(`ALTER TABLE "temporary_visit" RENAME TO "visit"`);
    await queryRunner.query(`CREATE INDEX "IDX_f6e348d24dc38989bf32dade7c" ON "visit" ("organizationId") `);

    // document: organization + upload metadata. Pre-existing uploads were never scanned.
    await queryRunner.query(`CREATE TABLE "temporary_document" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "title" varchar NOT NULL, "type" varchar NOT NULL, "doctorName" varchar, "hospitalName" varchar, "documentDate" date, "fileUrl" varchar, "mimeType" varchar, "summary" text, "extractedText" text, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "patientId" integer, "visitId" integer, "status" varchar NOT NULL DEFAULT ('saved'), "assignee" varchar, "organizationId" integer NOT NULL, "fileSizeBytes" integer, "scanStatus" varchar NOT NULL DEFAULT ('not_scanned'), CONSTRAINT "FK_a8bc83067eee5da72a492a1e12b" FOREIGN KEY ("patientId") REFERENCES "patient" ("id") ON DELETE SET NULL ON UPDATE NO ACTION, CONSTRAINT "FK_23633a09487373afcc79ccb5f68" FOREIGN KEY ("visitId") REFERENCES "visit" ("id") ON DELETE SET NULL ON UPDATE NO ACTION, CONSTRAINT "FK_dfcea06c9f090a968a8076dccb5" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION)`);
    await queryRunner.query(`INSERT INTO "temporary_document" ("id", "title", "type", "doctorName", "hospitalName", "documentDate", "fileUrl", "mimeType", "summary", "extractedText", "createdAt", "patientId", "visitId", "status", "assignee", "organizationId", "fileSizeBytes", "scanStatus") SELECT "id", "title", "type", "doctorName", "hospitalName", "documentDate", "fileUrl", "mimeType", "summary", "extractedText", "createdAt", "patientId", "visitId", "status", "assignee", ${defaultOrg}, NULL, 'not_scanned' FROM "document"`);
    await queryRunner.query(`DROP TABLE "document"`);
    await queryRunner.query(`ALTER TABLE "temporary_document" RENAME TO "document"`);
    await queryRunner.query(`CREATE INDEX "IDX_dfcea06c9f090a968a8076dccb" ON "document" ("organizationId") `);

    const violations: unknown[] = await queryRunner.query(`PRAGMA foreign_key_check`);
    if (violations.length > 0) {
      throw new Error(`Foreign key check failed after tenancy migration: ${JSON.stringify(violations)}`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Reverts to the single-tenant schema. Fails (and rolls back) if MRNs or
    // doctor codes are duplicated across organizations. Audit history is
    // dropped, so take a backup before running this.
    await queryRunner.query(`CREATE TABLE "temporary_document" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "title" varchar NOT NULL, "type" varchar NOT NULL, "doctorName" varchar, "hospitalName" varchar, "documentDate" date, "fileUrl" varchar, "mimeType" varchar, "summary" text, "extractedText" text, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "patientId" integer, "visitId" integer, "status" varchar NOT NULL DEFAULT ('saved'), "assignee" varchar, CONSTRAINT "FK_23633a09487373afcc79ccb5f68" FOREIGN KEY ("visitId") REFERENCES "visit" ("id") ON DELETE SET NULL ON UPDATE NO ACTION, CONSTRAINT "FK_a8bc83067eee5da72a492a1e12b" FOREIGN KEY ("patientId") REFERENCES "patient" ("id") ON DELETE SET NULL ON UPDATE NO ACTION)`);
    await queryRunner.query(`INSERT INTO "temporary_document" SELECT "id", "title", "type", "doctorName", "hospitalName", "documentDate", "fileUrl", "mimeType", "summary", "extractedText", "createdAt", "patientId", "visitId", "status", "assignee" FROM "document"`);
    await queryRunner.query(`DROP TABLE "document"`);
    await queryRunner.query(`ALTER TABLE "temporary_document" RENAME TO "document"`);

    await queryRunner.query(`CREATE TABLE "temporary_visit" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "visitDate" date NOT NULL, "reasonForVisit" varchar, "diagnosis" text, "notes" text, "followUpPlan" varchar, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "patientId" integer NOT NULL, "doctorId" integer NOT NULL, CONSTRAINT "FK_0f994812406b1deb208e79c0b30" FOREIGN KEY ("patientId") REFERENCES "patient" ("id") ON DELETE CASCADE ON UPDATE NO ACTION, CONSTRAINT "FK_426fe8965f87aa612e10c691968" FOREIGN KEY ("doctorId") REFERENCES "doctor" ("id") ON DELETE NO ACTION ON UPDATE NO ACTION)`);
    await queryRunner.query(`INSERT INTO "temporary_visit" SELECT "id", "visitDate", "reasonForVisit", "diagnosis", "notes", "followUpPlan", "createdAt", "patientId", "doctorId" FROM "visit"`);
    await queryRunner.query(`DROP TABLE "visit"`);
    await queryRunner.query(`ALTER TABLE "temporary_visit" RENAME TO "visit"`);

    await queryRunner.query(`CREATE TABLE "temporary_doctor" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "firstName" varchar NOT NULL, "lastName" varchar NOT NULL, "doctorCode" varchar NOT NULL, "specialization" varchar, "hospitalName" varchar, "phone" varchar, "email" varchar, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), CONSTRAINT "UQ_ed35c5b941fe4c93bb10139917a" UNIQUE ("doctorCode"))`);
    await queryRunner.query(`INSERT INTO "temporary_doctor" SELECT "id", "firstName", "lastName", "doctorCode", "specialization", "hospitalName", "phone", "email", "createdAt", "updatedAt" FROM "doctor"`);
    await queryRunner.query(`DROP TABLE "doctor"`);
    await queryRunner.query(`ALTER TABLE "temporary_doctor" RENAME TO "doctor"`);

    await queryRunner.query(`CREATE TABLE "temporary_patient" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "firstName" varchar NOT NULL, "lastName" varchar NOT NULL, "patientId" varchar NOT NULL, "email" varchar, "phone" varchar, "dateOfBirth" date, "gender" varchar, "allergies" text, "chronicConditions" text, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), CONSTRAINT "UQ_9e4aae494b9d607dd7476c49f03" UNIQUE ("patientId"))`);
    await queryRunner.query(`INSERT INTO "temporary_patient" SELECT "id", "firstName", "lastName", "patientId", "email", "phone", "dateOfBirth", "gender", "allergies", "chronicConditions", "createdAt", "updatedAt" FROM "patient"`);
    await queryRunner.query(`DROP TABLE "patient"`);
    await queryRunner.query(`ALTER TABLE "temporary_patient" RENAME TO "patient"`);

    await queryRunner.query(`CREATE TABLE "temporary_user" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "email" varchar NOT NULL, "password" varchar NOT NULL, "role" varchar NOT NULL DEFAULT ('user'), "passwordResetTokenHash" varchar, "passwordResetExpiresAt" integer, CONSTRAINT "UQ_e12875dfb3b1d92d7d7c5377e22" UNIQUE ("email"))`);
    await queryRunner.query(`INSERT INTO "temporary_user" SELECT "id", "email", "password", 'user', NULL, NULL FROM "user"`);
    await queryRunner.query(`DROP TABLE "user"`);
    await queryRunner.query(`ALTER TABLE "temporary_user" RENAME TO "user"`);

    await queryRunner.query(`DROP TABLE "rate_limit_bucket"`);
    await queryRunner.query(`DROP TABLE "file_deletion"`);
    await queryRunner.query(`DROP TRIGGER "audit_log_no_delete"`);
    await queryRunner.query(`DROP TRIGGER "audit_log_no_update"`);
    await queryRunner.query(`DROP TABLE "audit_log"`);
    await queryRunner.query(`DROP TABLE "invitation"`);
    await queryRunner.query(`DROP TABLE "organization"`);
  }
}
