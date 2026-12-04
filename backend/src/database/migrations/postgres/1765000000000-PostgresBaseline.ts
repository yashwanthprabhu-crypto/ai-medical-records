import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * PostgreSQL baseline: the full current schema in one step (equivalent to
 * the SQLite migrations up to ArchitectureCleanup1764800000003).
 *
 * Generated from the entities, with two changes:
 *  - no "public". prefix, so the schema follows the connection's search_path
 *  - triggers that make audit_log append-only, as on SQLite
 *
 * Millisecond timestamps (Date.now()) are bigint here; 32-bit integer would overflow.
 */
export class PostgresBaseline1765000000000 implements MigrationInterface {
  name = 'PostgresBaseline1765000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "audit_log" ("id" SERIAL NOT NULL, "occurredAt" TIMESTAMP WITH TIME ZONE NOT NULL, "actorUserId" integer, "organizationId" integer, "action" character varying NOT NULL, "resourceType" character varying NOT NULL, "resourceId" character varying, "outcome" character varying NOT NULL, "requestId" character varying, "ipAddress" character varying, "metadata" text, CONSTRAINT "PK_07fefa57f7f5ab8fc3f52b3ed0b" PRIMARY KEY ("id"))`);
    await queryRunner.query(`CREATE INDEX "IDX_audit_log_org_time" ON "audit_log" ("organizationId", "occurredAt")`);
    await queryRunner.query(`CREATE TABLE "organization" ("id" SERIAL NOT NULL, "name" character varying NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_472c1f99a32def1b0abb219cd67" PRIMARY KEY ("id"))`);
    await queryRunner.query(`CREATE TABLE "doctor" ("id" SERIAL NOT NULL, "organizationId" integer NOT NULL, "firstName" character varying NOT NULL, "lastName" character varying NOT NULL, "doctorCode" character varying NOT NULL, "specialization" character varying, "hospitalName" character varying, "phone" character varying, "email" character varying, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_doctor_org_code" UNIQUE ("organizationId", "doctorCode"), CONSTRAINT "PK_ee6bf6c8de78803212c548fcb94" PRIMARY KEY ("id"))`);
    await queryRunner.query(`CREATE TYPE "document_status_enum" AS ENUM('patient_match', 'needs_review', 'saved')`);
    await queryRunner.query(`CREATE TABLE "document" ("id" SERIAL NOT NULL, "organizationId" integer NOT NULL, "title" character varying NOT NULL, "type" character varying NOT NULL, "doctorName" character varying, "hospitalName" character varying, "documentDate" date, "fileUrl" character varying, "status" "document_status_enum" NOT NULL DEFAULT 'saved', "assignee" character varying, "mimeType" character varying, "fileSizeBytes" integer, "scanStatus" character varying NOT NULL DEFAULT 'not_scanned', "summary" text, "extractedText" text, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "patientId" integer, "visitId" integer, CONSTRAINT "CHK_document_status" CHECK ("status" IN ('patient_match', 'needs_review', 'saved')), CONSTRAINT "PK_e57d3357f83f3cdc0acffc3d777" PRIMARY KEY ("id"))`);
    await queryRunner.query(`CREATE INDEX "IDX_dfcea06c9f090a968a8076dccb" ON "document" ("organizationId")`);
    await queryRunner.query(`CREATE TABLE "file_deletion" ("id" SERIAL NOT NULL, "storedFileName" character varying NOT NULL, "organizationId" integer NOT NULL, "status" character varying NOT NULL DEFAULT 'pending', "attempts" integer NOT NULL DEFAULT '0', "lastError" character varying, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_941dc4d721f6a9b5d9a8d5fb0f4" PRIMARY KEY ("id"))`);
    await queryRunner.query(`CREATE TABLE "invitation" ("id" SERIAL NOT NULL, "organizationId" integer NOT NULL, "email" character varying NOT NULL, "role" character varying NOT NULL, "tokenHash" character varying NOT NULL, "expiresAt" bigint NOT NULL, "createdByUserId" integer, "acceptedAt" bigint, "acceptedByUserId" integer, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_beb994737756c0f18a1c1f8669c" PRIMARY KEY ("id"))`);
    await queryRunner.query(`CREATE INDEX "IDX_5c00d7d515395f91bd1fee19f3" ON "invitation" ("organizationId")`);
    await queryRunner.query(`CREATE UNIQUE INDEX "IDX_676ef6471ce7176869d73365a4" ON "invitation" ("tokenHash")`);
    await queryRunner.query(`CREATE TABLE "patient" ("id" SERIAL NOT NULL, "organizationId" integer NOT NULL, "firstName" character varying NOT NULL, "lastName" character varying NOT NULL, "patientId" character varying NOT NULL, "email" character varying, "phone" character varying, "dateOfBirth" date, "gender" character varying, "allergies" text, "chronicConditions" text, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_patient_org_mrn" UNIQUE ("organizationId", "patientId"), CONSTRAINT "PK_8dfa510bb29ad31ab2139fbfb99" PRIMARY KEY ("id"))`);
    await queryRunner.query(`CREATE TABLE "rate_limit_bucket" ("key" character varying NOT NULL, "count" integer NOT NULL, "resetAt" bigint NOT NULL, CONSTRAINT "PK_f1310cfeb2b77745eb48247c6c7" PRIMARY KEY ("key"))`);
    await queryRunner.query(`CREATE TABLE "user" ("id" SERIAL NOT NULL, "email" character varying NOT NULL, "password" character varying NOT NULL, "passwordResetTokenHash" character varying, "passwordResetExpiresAt" bigint, "emailVerifiedAt" bigint, "emailVerificationTokenHash" character varying, "emailVerificationExpiresAt" bigint, "sessionVersion" integer NOT NULL DEFAULT '0', "role" character varying NOT NULL DEFAULT 'pending', "organizationId" integer, CONSTRAINT "UQ_e12875dfb3b1d92d7d7c5377e22" UNIQUE ("email"), CONSTRAINT "PK_cace4a159ff9f2512dd42373760" PRIMARY KEY ("id"))`);
    await queryRunner.query(`CREATE INDEX "IDX_dfda472c0af7812401e592b6a6" ON "user" ("organizationId")`);
    await queryRunner.query(`CREATE TABLE "visit" ("id" SERIAL NOT NULL, "organizationId" integer NOT NULL, "visitDate" date NOT NULL, "reasonForVisit" character varying, "diagnosis" text, "notes" text, "followUpPlan" character varying, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "patientId" integer NOT NULL, "doctorId" integer NOT NULL, CONSTRAINT "PK_c9919ef5a07627657c535d8eb88" PRIMARY KEY ("id"))`);
    await queryRunner.query(`CREATE INDEX "IDX_f6e348d24dc38989bf32dade7c" ON "visit" ("organizationId")`);
    await queryRunner.query(`ALTER TABLE "doctor" ADD CONSTRAINT "FK_07783d2445f58ed4fb73c31d694" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
    await queryRunner.query(`ALTER TABLE "document" ADD CONSTRAINT "FK_dfcea06c9f090a968a8076dccb5" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
    await queryRunner.query(`ALTER TABLE "document" ADD CONSTRAINT "FK_a8bc83067eee5da72a492a1e12b" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    await queryRunner.query(`ALTER TABLE "document" ADD CONSTRAINT "FK_23633a09487373afcc79ccb5f68" FOREIGN KEY ("visitId") REFERENCES "visit"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
    await queryRunner.query(`ALTER TABLE "invitation" ADD CONSTRAINT "FK_5c00d7d515395f91bd1fee19f32" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    await queryRunner.query(`ALTER TABLE "patient" ADD CONSTRAINT "FK_5b2397de5a1a3019b7c8167dd72" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
    await queryRunner.query(`ALTER TABLE "user" ADD CONSTRAINT "FK_dfda472c0af7812401e592b6a61" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
    await queryRunner.query(`ALTER TABLE "visit" ADD CONSTRAINT "FK_f6e348d24dc38989bf32dade7c4" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
    await queryRunner.query(`ALTER TABLE "visit" ADD CONSTRAINT "FK_0f994812406b1deb208e79c0b30" FOREIGN KEY ("patientId") REFERENCES "patient"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
    await queryRunner.query(`ALTER TABLE "visit" ADD CONSTRAINT "FK_426fe8965f87aa612e10c691968" FOREIGN KEY ("doctorId") REFERENCES "doctor"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`);
    await queryRunner.query(`CREATE FUNCTION "audit_log_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit_log is append-only'; END $$`);
    await queryRunner.query(`CREATE TRIGGER "audit_log_no_update_delete" BEFORE UPDATE OR DELETE ON "audit_log" FOR EACH ROW EXECUTE FUNCTION "audit_log_append_only"()`);
    await queryRunner.query(`CREATE TRIGGER "audit_log_no_truncate" BEFORE TRUNCATE ON "audit_log" FOR EACH STATEMENT EXECUTE FUNCTION "audit_log_append_only"()`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TRIGGER "audit_log_no_truncate" ON "audit_log"`);
    await queryRunner.query(`DROP TRIGGER "audit_log_no_update_delete" ON "audit_log"`);
    await queryRunner.query(`DROP FUNCTION "audit_log_append_only"()`);
    await queryRunner.query(`ALTER TABLE "visit" DROP CONSTRAINT "FK_426fe8965f87aa612e10c691968"`);
    await queryRunner.query(`ALTER TABLE "visit" DROP CONSTRAINT "FK_0f994812406b1deb208e79c0b30"`);
    await queryRunner.query(`ALTER TABLE "visit" DROP CONSTRAINT "FK_f6e348d24dc38989bf32dade7c4"`);
    await queryRunner.query(`ALTER TABLE "user" DROP CONSTRAINT "FK_dfda472c0af7812401e592b6a61"`);
    await queryRunner.query(`ALTER TABLE "patient" DROP CONSTRAINT "FK_5b2397de5a1a3019b7c8167dd72"`);
    await queryRunner.query(`ALTER TABLE "invitation" DROP CONSTRAINT "FK_5c00d7d515395f91bd1fee19f32"`);
    await queryRunner.query(`ALTER TABLE "document" DROP CONSTRAINT "FK_23633a09487373afcc79ccb5f68"`);
    await queryRunner.query(`ALTER TABLE "document" DROP CONSTRAINT "FK_a8bc83067eee5da72a492a1e12b"`);
    await queryRunner.query(`ALTER TABLE "document" DROP CONSTRAINT "FK_dfcea06c9f090a968a8076dccb5"`);
    await queryRunner.query(`ALTER TABLE "doctor" DROP CONSTRAINT "FK_07783d2445f58ed4fb73c31d694"`);
    await queryRunner.query(`DROP INDEX "IDX_f6e348d24dc38989bf32dade7c"`);
    await queryRunner.query(`DROP TABLE "visit"`);
    await queryRunner.query(`DROP INDEX "IDX_dfda472c0af7812401e592b6a6"`);
    await queryRunner.query(`DROP TABLE "user"`);
    await queryRunner.query(`DROP TABLE "rate_limit_bucket"`);
    await queryRunner.query(`DROP TABLE "patient"`);
    await queryRunner.query(`DROP INDEX "IDX_676ef6471ce7176869d73365a4"`);
    await queryRunner.query(`DROP INDEX "IDX_5c00d7d515395f91bd1fee19f3"`);
    await queryRunner.query(`DROP TABLE "invitation"`);
    await queryRunner.query(`DROP TABLE "file_deletion"`);
    await queryRunner.query(`DROP INDEX "IDX_dfcea06c9f090a968a8076dccb"`);
    await queryRunner.query(`DROP TABLE "document"`);
    await queryRunner.query(`DROP TYPE "document_status_enum"`);
    await queryRunner.query(`DROP TABLE "doctor"`);
    await queryRunner.query(`DROP TABLE "organization"`);
    await queryRunner.query(`DROP INDEX "IDX_audit_log_org_time"`);
    await queryRunner.query(`DROP TABLE "audit_log"`);
  }
}
