import type { MigrationInterface, QueryRunner } from 'typeorm';
import { convertSpecializationsToDepartments } from '../1764800000004-Departments.js';

/** Adds departments (per organization) and `doctor.departmentId`. PostgreSQL. */
export class PostgresDepartments1765000000001 implements MigrationInterface {
  name = 'PostgresDepartments1765000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "department" ("id" SERIAL NOT NULL, "organizationId" integer NOT NULL, "name" character varying NOT NULL, "normalizedName" character varying NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_department_org_name" UNIQUE ("organizationId", "normalizedName"), CONSTRAINT "PK_department" PRIMARY KEY ("id"))`);
    await queryRunner.query(`CREATE INDEX "IDX_department_organizationId" ON "department" ("organizationId")`);
    await queryRunner.query(`ALTER TABLE "department" ADD CONSTRAINT "FK_department_organization" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
    await queryRunner.query(`ALTER TABLE "doctor" ADD "departmentId" integer`);
    await queryRunner.query(`CREATE INDEX "IDX_doctor_departmentId" ON "doctor" ("departmentId")`);
    await queryRunner.query(`ALTER TABLE "doctor" ADD CONSTRAINT "FK_doctor_department" FOREIGN KEY ("departmentId") REFERENCES "department"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
    await convertSpecializationsToDepartments(queryRunner);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "doctor" DROP CONSTRAINT "FK_doctor_department"`);
    await queryRunner.query(`DROP INDEX "IDX_doctor_departmentId"`);
    await queryRunner.query(`ALTER TABLE "doctor" DROP COLUMN "departmentId"`);
    await queryRunner.query(`ALTER TABLE "department" DROP CONSTRAINT "FK_department_organization"`);
    await queryRunner.query(`DROP INDEX "IDX_department_organizationId"`);
    await queryRunner.query(`DROP TABLE "department"`);
  }
}
