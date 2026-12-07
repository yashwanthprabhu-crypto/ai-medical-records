/**
 * Departments: conversion of doctor specializations, the departments API, and
 * department filters on the doctor and patient lists. All data is synthetic.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { convertSpecializationsToDepartments, Departments1764800000004 } from '../../src/database/migrations/1764800000004-Departments.js';
import { createTestApp, data, type TestApp } from '../helpers/test-app.js';

describe('department migration: converting specializations', () => {
  let t: TestApp;
  let orgA: number;
  let orgB: number;

  async function insertDoctor(organizationId: number, code: string, specialization: string | null) {
    await t.dataSource.query(
      `INSERT INTO "doctor" ("organizationId", "firstName", "lastName", "doctorCode", "specialization") VALUES ($1, 'Synthetic', 'Doctor', $2, $3)`
        .replace(/\$\d/g, t.dataSource.options.type === 'postgres' ? (m) => m : () => '?'),
      [organizationId, code, specialization],
    );
  }
  async function departments(organizationId: number) {
    return (await t.dataSource.query(
      `SELECT "id", "name" FROM "department" WHERE "organizationId" = ${organizationId} ORDER BY "name"`,
    )) as Array<{ id: number; name: string }>;
  }
  async function departmentOf(code: string) {
    const rows = (await t.dataSource.query(`SELECT "departmentId" FROM "doctor" WHERE "doctorCode" = '${code}'`)) as Array<{ departmentId: number | null }>;
    return rows[0].departmentId;
  }

  beforeAll(async () => {
    t = await createTestApp();
    orgA = await t.createOrganization('Synthetic Clinic A');
    orgB = await t.createOrganization('Synthetic Clinic B');
    await insertDoctor(orgA, 'A-1', 'Cardiology');
    await insertDoctor(orgA, 'A-2', ' cardiology ');
    await insertDoctor(orgA, 'A-3', 'ENT');
    await insertDoctor(orgA, 'A-4', '');
    await insertDoctor(orgA, 'A-5', null);
    await insertDoctor(orgB, 'B-1', 'Cardiology');
    const runner = t.dataSource.createQueryRunner();
    try {
      await convertSpecializationsToDepartments(runner);
    } finally {
      await runner.release();
    }
  });

  afterAll(async () => {
    await t.close();
  });

  it('creates one department per distinct specialization, ignoring case and spaces', async () => {
    expect((await departments(orgA)).map((d) => d.name)).toEqual(['Cardiology', 'ENT']);
    expect(await departmentOf('A-1')).not.toBeNull();
    expect(await departmentOf('A-1')).toBe(await departmentOf('A-2'));
  });

  it('leaves doctors without a specialization unassigned', async () => {
    expect(await departmentOf('A-4')).toBeNull();
    expect(await departmentOf('A-5')).toBeNull();
  });

  it('keeps each organization\'s departments separate', async () => {
    const b = await departments(orgB);
    expect(b.map((d) => d.name)).toEqual(['Cardiology']);
    expect(await departmentOf('B-1')).toBe(b[0].id);
    expect(b[0].id).not.toBe(await departmentOf('A-1'));
  });

  it('is safe to run twice', async () => {
    const runner = t.dataSource.createQueryRunner();
    try {
      await convertSpecializationsToDepartments(runner);
    } finally {
      await runner.release();
    }
    expect(await departments(orgA)).toHaveLength(2);
    expect(await departments(orgB)).toHaveLength(1);
  });
});

describe('departments API', () => {
  let t: TestApp;
  let admin: { auth: string };
  let nurse: { auth: string };
  let otherAdmin: { auth: string };
  let cardiology: number;
  let ent: number;

  beforeAll(async () => {
    t = await createTestApp();
    const orgId = await t.createOrganization('Synthetic Clinic');
    const otherOrg = await t.createOrganization('Other Synthetic Clinic');
    admin = await t.createUser('admin@example.test', 'admin', orgId);
    nurse = await t.createUser('nurse@example.test', 'nurse', orgId);
    otherAdmin = await t.createUser('other-admin@example.test', 'admin', otherOrg);
  });

  afterAll(async () => {
    await t.close();
  });

  it('lets an admin create departments, trimming the name', async () => {
    const created = data<{ id: number; name: string }>(await t.http().post('/departments').set('Authorization', admin.auth).send({ name: '  Cardiology ' }).expect(201));
    expect(created.name).toBe('Cardiology');
    cardiology = created.id;
    ent = data<{ id: number }>(await t.http().post('/departments').set('Authorization', admin.auth).send({ name: 'ENT' }).expect(201)).id;
  });

  it('refuses duplicates that differ only by case or spaces, on create and on rename', async () => {
    await t.http().post('/departments').set('Authorization', admin.auth).send({ name: ' cardiology ' }).expect(409);
    await t.http().patch(`/departments/${ent}`).set('Authorization', admin.auth).send({ name: 'CARDIOLOGY' }).expect(409);
  });

  it('allows renaming a department to a different case of its own name', async () => {
    const renamed = data<{ name: string }>(await t.http().patch(`/departments/${ent}`).set('Authorization', admin.auth).send({ name: 'Ent' }).expect(200));
    expect(renamed.name).toBe('Ent');
  });

  it('rejects empty and overlong names', async () => {
    await t.http().post('/departments').set('Authorization', admin.auth).send({ name: '   ' }).expect(400);
    await t.http().post('/departments').set('Authorization', admin.auth).send({ name: 'x'.repeat(101) }).expect(400);
  });

  it('lists departments with doctor and distinct patient counts to any staff role', async () => {
    const doctorId = data<{ id: number }>(await t.http().post('/doctors').set('Authorization', admin.auth)
      .send({ firstName: 'Grace', lastName: 'Synthetic', doctorCode: 'DR-1' }).expect(201)).id;
    await t.dataSource.query(`UPDATE "doctor" SET "departmentId" = ${cardiology} WHERE "id" = ${doctorId}`);
    const patientId = data<{ id: number }>(await t.http().post('/patients').set('Authorization', admin.auth)
      .send({ firstName: 'Ada', lastName: 'Example', patientId: 'MRN-1' }).expect(201)).id;
    for (const visitDate of ['2026-01-01', '2026-02-01', '2026-03-01']) {
      await t.http().post('/visits').set('Authorization', admin.auth).send({ visitDate, patientId, doctorId }).expect(201);
    }
    const list = data<Array<{ id: number; name: string; doctorCount: number; patientCount: number }>>(
      await t.http().get('/departments').set('Authorization', nurse.auth).expect(200),
    );
    expect(list.map((d) => d.name)).toEqual(['Cardiology', 'Ent']);
    expect(list[0]).toMatchObject({ id: cardiology, doctorCount: 1, patientCount: 1 });
    expect(list[1]).toMatchObject({ id: ent, doctorCount: 0, patientCount: 0 });
  });

  it('refuses department changes from non-admin roles', async () => {
    await t.http().post('/departments').set('Authorization', nurse.auth).send({ name: 'Neurology' }).expect(403);
    await t.http().patch(`/departments/${ent}`).set('Authorization', nurse.auth).send({ name: 'ENT' }).expect(403);
    await t.http().delete(`/departments/${ent}`).set('Authorization', nurse.auth).expect(403);
  });

  it('keeps departments inside their organization', async () => {
    expect(data<unknown[]>(await t.http().get('/departments').set('Authorization', otherAdmin.auth).expect(200))).toEqual([]);
    await t.http().patch(`/departments/${ent}`).set('Authorization', otherAdmin.auth).send({ name: 'Taken' }).expect(404);
    await t.http().delete(`/departments/${ent}`).set('Authorization', otherAdmin.auth).expect(404);
    // The same name is free in another organization.
    await t.http().post('/departments').set('Authorization', otherAdmin.auth).send({ name: 'Cardiology' }).expect(201);
  });

  it('refuses to delete a department that still has doctors', async () => {
    const response = await t.http().delete(`/departments/${cardiology}`).set('Authorization', admin.auth).expect(409);
    expect(response.body.message).toBe("Reassign this department's doctors before deleting it");
  });

  it('deletes an empty department and audits changes', async () => {
    await t.http().delete(`/departments/${ent}`).set('Authorization', admin.auth).expect(200);
    const names = data<Array<{ name: string }>>(await t.http().get('/departments').set('Authorization', admin.auth).expect(200)).map((d) => d.name);
    expect(names).toEqual(['Cardiology']);
    const actions = (await t.dataSource.query(`SELECT "action" FROM "audit_log" WHERE "resourceType" = 'department'`)) as Array<{ action: string }>;
    expect(actions.map((a) => a.action)).toEqual(expect.arrayContaining(['department.create', 'department.update', 'department.delete']));
  });
});

describe('department on doctors and list filters', () => {
  let t: TestApp;
  let admin: { auth: string };
  let otherAdmin: { auth: string };
  let cardiology: number;
  let ent: number;
  let foreignDepartment: number;
  let cardioDoctor: number;
  let entDoctor: number;
  let p1: number;
  let p2: number;
  let p3: number;

  const ids = (response: { body: unknown }) => data<Array<{ id: number }>>(response as never).map((r) => r.id).sort((a, b) => a - b);

  beforeAll(async () => {
    t = await createTestApp();
    const orgId = await t.createOrganization('Synthetic Clinic');
    const otherOrg = await t.createOrganization('Other Synthetic Clinic');
    admin = await t.createUser('admin@example.test', 'admin', orgId);
    otherAdmin = await t.createUser('other-admin@example.test', 'admin', otherOrg);
    const dept = async (auth: string, name: string) => data<{ id: number }>(await t.http().post('/departments').set('Authorization', auth).send({ name }).expect(201)).id;
    cardiology = await dept(admin.auth, 'Cardiology');
    ent = await dept(admin.auth, 'ENT');
    foreignDepartment = await dept(otherAdmin.auth, 'Neurology');
    const doctor = async (code: string, departmentId?: number) => data<{ id: number }>(await t.http().post('/doctors').set('Authorization', admin.auth)
      .send({ firstName: 'Synthetic', lastName: code, doctorCode: code, ...(departmentId ? { departmentId } : {}) }).expect(201)).id;
    cardioDoctor = await doctor('DR-CARD', cardiology);
    entDoctor = await doctor('DR-ENT', ent);
    await doctor('DR-NONE');
    const patient = async (mrn: string) => data<{ id: number }>(await t.http().post('/patients').set('Authorization', admin.auth)
      .send({ firstName: 'Synthetic', lastName: mrn, patientId: mrn }).expect(201)).id;
    p1 = await patient('MRN-1');
    p2 = await patient('MRN-2');
    p3 = await patient('MRN-3');
    const visit = (patientId: number, doctorId: number, visitDate: string) =>
      t.http().post('/visits').set('Authorization', admin.auth).send({ visitDate, patientId, doctorId }).expect(201);
    await visit(p1, cardioDoctor, '2026-01-01');
    await visit(p1, entDoctor, '2026-01-02');
    for (const date of ['2026-02-01', '2026-02-02', '2026-02-03']) await visit(p2, cardioDoctor, date);
  });

  afterAll(async () => {
    await t.close();
  });

  it('returns the department with each doctor', async () => {
    const doctor = data<{ departmentId: number; department: { id: number; name: string } }>(
      await t.http().get(`/doctors/${cardioDoctor}`).set('Authorization', admin.auth).expect(200),
    );
    expect(doctor.departmentId).toBe(cardiology);
    expect(doctor.department).toEqual({ id: cardiology, name: 'Cardiology' });
  });

  it('refuses another organization\'s department on a doctor', async () => {
    await t.http().post('/doctors').set('Authorization', admin.auth)
      .send({ firstName: 'X', lastName: 'Y', doctorCode: 'DR-X', departmentId: foreignDepartment }).expect(400);
    await t.http().patch(`/doctors/${entDoctor}`).set('Authorization', admin.auth).send({ departmentId: foreignDepartment }).expect(400);
  });

  it('changes and clears a doctor\'s department', async () => {
    const id = data<{ id: number }>(await t.http().post('/doctors').set('Authorization', admin.auth)
      .send({ firstName: 'Temp', lastName: 'Synthetic', doctorCode: 'DR-TEMP', departmentId: ent }).expect(201)).id;
    const moved = data<{ department: { name: string } }>(await t.http().patch(`/doctors/${id}`).set('Authorization', admin.auth).send({ departmentId: cardiology }).expect(200));
    expect(moved.department.name).toBe('Cardiology');
    const cleared = data<{ departmentId: number | null; department: unknown }>(await t.http().patch(`/doctors/${id}`).set('Authorization', admin.auth).send({ departmentId: null }).expect(200));
    expect(cleared.departmentId).toBeNull();
    expect(cleared.department).toBeNull();
    await t.http().delete(`/doctors/${id}`).set('Authorization', admin.auth).expect(200);
  });

  it('filters doctors by department, by "none", and together with search and paging', async () => {
    expect(ids(await t.http().get(`/doctors?departmentId=${cardiology}`).set('Authorization', admin.auth).expect(200))).toEqual([cardioDoctor]);
    const none = await t.http().get('/doctors?departmentId=none').set('Authorization', admin.auth).expect(200);
    expect(data<Array<{ doctorCode: string }>>(none).map((d) => d.doctorCode)).toEqual(['DR-NONE']);
    expect(data<unknown[]>(await t.http().get(`/doctors?departmentId=${ent}&search=CARD`).set('Authorization', admin.auth).expect(200))).toEqual([]);
    const paged = await t.http().get(`/doctors?departmentId=${cardiology}&limit=1&offset=0`).set('Authorization', admin.auth).expect(200);
    expect(paged.headers['x-total-count']).toBe('1');
  });

  it('filters patients by the departments of the doctors they visited, once each', async () => {
    const card = await t.http().get(`/patients?departmentId=${cardiology}`).set('Authorization', admin.auth).expect(200);
    expect(ids(card)).toEqual([p1, p2]);
    expect(card.headers['x-total-count']).toBe('2');
    expect(ids(await t.http().get(`/patients?departmentId=${ent}`).set('Authorization', admin.auth).expect(200))).toEqual([p1]);
    const all = ids(await t.http().get('/patients').set('Authorization', admin.auth).expect(200));
    expect(all).toContain(p3);
  });

  it('combines the patient filter with search and paging', async () => {
    expect(ids(await t.http().get(`/patients?departmentId=${cardiology}&search=MRN-2`).set('Authorization', admin.auth).expect(200))).toEqual([p2]);
    const page = await t.http().get(`/patients?departmentId=${cardiology}&limit=1&offset=1&sort=oldest`).set('Authorization', admin.auth).expect(200);
    expect(ids(page)).toEqual([p2]);
    expect(page.headers['x-total-count']).toBe('2');
  });

  it('returns nothing (not an error) for another organization\'s department', async () => {
    const response = await t.http().get(`/patients?departmentId=${foreignDepartment}`).set('Authorization', admin.auth).expect(200);
    expect(data<unknown[]>(response)).toEqual([]);
    expect(response.headers['x-total-count']).toBe('0');
    expect(data<unknown[]>(await t.http().get(`/doctors?departmentId=${foreignDepartment}`).set('Authorization', admin.auth).expect(200))).toEqual([]);
  });

  it('rejects malformed department filters', async () => {
    for (const value of ['abc', '0', '-1', '1.5']) {
      await t.http().get(`/doctors?departmentId=${value}`).set('Authorization', admin.auth).expect(400);
      await t.http().get(`/patients?departmentId=${value}`).set('Authorization', admin.auth).expect(400);
    }
    await t.http().get('/patients?departmentId=none').set('Authorization', admin.auth).expect(400);
  });

  it('records the department filter in the patient list audit entry', async () => {
    await t.http().get(`/patients?departmentId=${ent}`).set('Authorization', admin.auth).expect(200);
    const rows = (await t.dataSource.query(`SELECT "metadata" FROM "audit_log" WHERE "action" = 'patient.list' ORDER BY "id" DESC`)) as Array<{ metadata: string | object }>;
    const metadata = typeof rows[0].metadata === 'string' ? JSON.parse(rows[0].metadata) : rows[0].metadata;
    expect(metadata).toMatchObject({ departmentId: ent, count: 1 });
  });
});

describe('department migration: rollback', () => {
  it('reverts cleanly, keeping doctors and dropping departments', async () => {
    const t = await createTestApp();
    try {
      if (t.dataSource.options.type === 'postgres') return; // the PostgreSQL migration has its own down()
      const orgId = await t.createOrganization('Synthetic Clinic');
      const admin = await t.createUser('admin@example.test', 'admin', orgId);
      const departmentId = data<{ id: number }>(await t.http().post('/departments').set('Authorization', admin.auth).send({ name: 'Cardiology' }).expect(201)).id;
      await t.http().post('/doctors').set('Authorization', admin.auth)
        .send({ firstName: 'Grace', lastName: 'Synthetic', doctorCode: 'DR-1', specialization: 'Interventional', departmentId }).expect(201);
      const runner = t.dataSource.createQueryRunner();
      try {
        await new Departments1764800000004().down(runner);
      } finally {
        await runner.release();
      }
      const columns = (await t.dataSource.query(`PRAGMA table_info("doctor")`)) as Array<{ name: string }>;
      expect(columns.map((c) => c.name)).not.toContain('departmentId');
      const doctors = (await t.dataSource.query(`SELECT "doctorCode", "specialization", "organizationId" FROM "doctor"`)) as unknown[];
      expect(doctors).toEqual([{ doctorCode: 'DR-1', specialization: 'Interventional', organizationId: orgId }]);
      const tables = (await t.dataSource.query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'department'`)) as unknown[];
      expect(tables).toEqual([]);
    } finally {
      await t.close().catch(() => undefined);
    }
  });
});
