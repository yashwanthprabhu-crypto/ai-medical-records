import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Turns each organization's distinct doctor specializations into departments
 * and assigns the doctors to them. Case and surrounding spaces are ignored
 * ("Cardiology" and " cardiology " become one department, named after the
 * spelling of the doctor with the lowest id). Doctors with an empty
 * specialization stay unassigned. Safe to run more than once.
 *
 * Plain portable SQL: shared by the SQLite and PostgreSQL migrations.
 */
export async function convertSpecializationsToDepartments(queryRunner: QueryRunner): Promise<void> {
  await queryRunner.query(`
    INSERT INTO "department" ("organizationId", "name", "normalizedName")
    SELECT d."organizationId", TRIM(d."specialization"), LOWER(TRIM(d."specialization"))
    FROM "doctor" d
    WHERE TRIM(COALESCE(d."specialization", '')) <> ''
      AND d."id" = (
        SELECT MIN(d2."id") FROM "doctor" d2
        WHERE d2."organizationId" = d."organizationId"
          AND LOWER(TRIM(d2."specialization")) = LOWER(TRIM(d."specialization"))
      )
      AND NOT EXISTS (
        SELECT 1 FROM "department" x
        WHERE x."organizationId" = d."organizationId" AND x."normalizedName" = LOWER(TRIM(d."specialization"))
      )`);
  await queryRunner.query(`
    UPDATE "doctor" SET "departmentId" = (
      SELECT x."id" FROM "department" x
      WHERE x."organizationId" = "doctor"."organizationId"
        AND x."normalizedName" = LOWER(TRIM("doctor"."specialization"))
    )
    WHERE "departmentId" IS NULL AND TRIM(COALESCE("specialization", '')) <> ''`);
}

/** Adds departments (per organization) and `doctor.departmentId`. SQLite. */
export class Departments1764800000004 implements MigrationInterface {
  name = 'Departments1764800000004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "department" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "organizationId" integer NOT NULL, "name" varchar NOT NULL, "normalizedName" varchar NOT NULL, "createdAt" datetime NOT NULL DEFAULT (datetime('now')), "updatedAt" datetime NOT NULL DEFAULT (datetime('now')), CONSTRAINT "UQ_department_org_name" UNIQUE ("organizationId", "normalizedName"), CONSTRAINT "FK_department_organization" FOREIGN KEY ("organizationId") REFERENCES "organization" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION)`);
    await queryRunner.query(`CREATE INDEX "IDX_department_organizationId" ON "department" ("organizationId")`);
    await queryRunner.query(`ALTER TABLE "doctor" ADD COLUMN "departmentId" integer REFERENCES "department" ("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
    await queryRunner.query(`CREATE INDEX "IDX_doctor_departmentId" ON "doctor" ("departmentId")`);
    await convertSpecializationsToDepartments(queryRunner);

    const violations: unknown[] = await queryRunner.query(`PRAGMA foreign_key_check`);
    if (violations.length > 0) {
      throw new Error(`Foreign key check failed after adding departments (${violations.length} rows)`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_doctor_departmentId"`);
    await queryRunner.query(`ALTER TABLE "doctor" DROP COLUMN "departmentId"`);
    await queryRunner.query(`DROP INDEX "IDX_department_organizationId"`);
    await queryRunner.query(`DROP TABLE "department"`);
  }
}
