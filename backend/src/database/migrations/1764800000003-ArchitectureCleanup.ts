import type { MigrationInterface, QueryRunner } from 'typeorm';

const DOCUMENT_COLUMNS = `"id", "title", "type", "doctorName", "hospitalName", "documentDate", "fileUrl", "mimeType", "summary", "extractedText", "createdAt", "patientId", "visitId", "status", "assignee", "organizationId", "fileSizeBytes", "scanStatus"`;

function documentTable(name: string, withStatusCheck: boolean): string {
  const check = withStatusCheck
    ? `, CONSTRAINT "CHK_document_status" CHECK ("status" IN ('patient_match', 'needs_review', 'saved'))`
    : '';
  return `CREATE TABLE "${name}" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "title" varchar NOT NULL, "type" varchar NOT NULL, "doctorName" varchar, "hospitalName" varchar, "documentDate" date, "fileUrl" varchar, "mimeType" varchar, "summary" text, "extractedText" text, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "patientId" integer, "visitId" integer, "status" varchar NOT NULL DEFAULT ('saved'), "assignee" varchar, "organizationId" integer NOT NULL, "fileSizeBytes" integer, "scanStatus" varchar NOT NULL DEFAULT ('not_scanned'), CONSTRAINT "FK_a8bc83067eee5da72a492a1e12b" FOREIGN KEY ("patientId") REFERENCES "patient" ("id") ON DELETE SET NULL ON UPDATE NO ACTION, CONSTRAINT "FK_23633a09487373afcc79ccb5f68" FOREIGN KEY ("visitId") REFERENCES "visit" ("id") ON DELETE SET NULL ON UPDATE NO ACTION, CONSTRAINT "FK_dfcea06c9f090a968a8076dccb5" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION${check})`;
}

/**
 * 1. Drops the `task` table left over from the Taskflow template, but only if
 *    it is empty. If it holds rows, it is kept untouched (nothing reads it).
 * 2. Enforces document `status` values in the database with a CHECK
 *    constraint (`patient_match`, `needs_review`, `saved`). Any other value
 *    already stored is moved to `needs_review` so a person looks at it.
 */
export class ArchitectureCleanup1764800000003 implements MigrationInterface {
  name = 'ArchitectureCleanup1764800000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const taskRows: Array<{ count: number }> = await queryRunner.query(`SELECT COUNT(*) AS "count" FROM "task"`);
    if (Number(taskRows[0]?.count ?? 0) === 0) {
      await queryRunner.query(`DROP TABLE "task"`);
    }

    await queryRunner.query(`UPDATE "document" SET "status" = 'needs_review' WHERE "status" NOT IN ('patient_match', 'needs_review', 'saved')`);
    await queryRunner.query(documentTable('temporary_document', true));
    await queryRunner.query(`INSERT INTO "temporary_document" (${DOCUMENT_COLUMNS}) SELECT ${DOCUMENT_COLUMNS} FROM "document"`);
    await queryRunner.query(`DROP TABLE "document"`);
    await queryRunner.query(`ALTER TABLE "temporary_document" RENAME TO "document"`);
    await queryRunner.query(`CREATE INDEX "IDX_dfcea06c9f090a968a8076dccb" ON "document" ("organizationId") `);

    const violations: unknown[] = await queryRunner.query(`PRAGMA foreign_key_check`);
    if (violations.length > 0) {
      throw new Error(`Foreign key check failed after document rebuild (${violations.length} rows)`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(documentTable('temporary_document', false));
    await queryRunner.query(`INSERT INTO "temporary_document" (${DOCUMENT_COLUMNS}) SELECT ${DOCUMENT_COLUMNS} FROM "document"`);
    await queryRunner.query(`DROP TABLE "document"`);
    await queryRunner.query(`ALTER TABLE "temporary_document" RENAME TO "document"`);
    await queryRunner.query(`CREATE INDEX "IDX_dfcea06c9f090a968a8076dccb" ON "document" ("organizationId") `);

    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "task" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "title" varchar NOT NULL, "isCompleted" boolean NOT NULL DEFAULT (0), "description" varchar NOT NULL, "status" varchar NOT NULL, "userId" integer NOT NULL, CONSTRAINT "FK_f316d3fe53497d4d8a2957db8b9" FOREIGN KEY ("userId") REFERENCES "user" ("id") ON DELETE CASCADE ON UPDATE NO ACTION)`);
  }
}
