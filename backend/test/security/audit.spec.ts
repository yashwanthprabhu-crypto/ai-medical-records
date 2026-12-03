import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sanitizeAuditMetadata } from '../../src/audit/audit.service.js';
import { createTestApp, data, fixtures, registerVerified, type TestApp } from '../helpers/test-app.js';

type AuditRow = {
  actorUserId: number | null;
  organizationId: number | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  outcome: string;
  requestId: string | null;
  metadata: string | null;
};

describe('Audit logging', () => {
  let t: TestApp;
  let orgId: number;
  let admin: { id: number; auth: string };

  const auditRows = async (): Promise<AuditRow[]> => t.dataSource.query('SELECT * FROM "audit_log" ORDER BY "id"');

  beforeAll(async () => {
    t = await createTestApp();
    orgId = await t.createOrganization('Synthetic Audit Clinic');
    admin = await t.createUser('audit-admin@example.test', 'admin', orgId);
  });

  afterAll(async () => {
    await t.close();
  });

  it('records patient create, view, list, update and delete with actor, organization and request ID', async () => {
    const requestId = 'synthetic-request-0001';
    const created = await t.http().post('/patients').set('Authorization', admin.auth).set('X-Request-Id', requestId)
      .send({ firstName: 'Synthetic', lastName: 'Audit', patientId: 'MRN-A1', allergies: 'Synthetic allergy' }).expect(201);
    expect(created.headers['x-request-id']).toBe(requestId);
    const patientId = data(created).id;

    await t.http().get(`/patients/${patientId}`).set('Authorization', admin.auth).expect(200);
    await t.http().get('/patients').set('Authorization', admin.auth).expect(200);
    await t.http().patch(`/patients/${patientId}`).set('Authorization', admin.auth)
      .send({ chronicConditions: 'Synthetic condition text' }).expect(200);
    await t.http().delete(`/patients/${patientId}`).set('Authorization', admin.auth).expect(200);

    const rows = (await auditRows()).filter((row) => row.resourceType === 'patient');
    expect(rows.map((row) => row.action)).toEqual([
      'patient.create',
      'patient.view',
      'patient.list',
      'patient.update',
      'patient.delete',
    ]);
    for (const row of rows) {
      expect(row.actorUserId).toBe(admin.id);
      expect(row.organizationId).toBe(orgId);
      expect(row.outcome).toBe('success');
      expect(row.requestId).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
    }
    expect(rows[0].requestId).toBe(requestId);
    expect(rows[0].resourceId).toBe(String(patientId));
    expect(JSON.parse(rows[3].metadata ?? '{}')).toEqual({ fields: ['chronicConditions'] });
  });

  it('records document upload, download and delete', async () => {
    const upload = await t.http().post('/documents/intake').set('Authorization', admin.auth)
      .attach('files', fixtures.pdf, { filename: 'Synthetic Person Lab Result.pdf', contentType: 'application/pdf' })
      .expect(201);
    const documentId = data(upload)[0].id;
    await t.http().get(`/documents/${documentId}/file`).set('Authorization', admin.auth).expect(200);
    await t.http().delete(`/documents/${documentId}`).set('Authorization', admin.auth).expect(200);

    const actions = (await auditRows()).filter((row) => row.resourceType === 'document').map((row) => row.action);
    expect(actions).toEqual(['document.upload', 'document.download', 'document.delete']);
  });

  it('records denied access attempts', async () => {
    const nurse = await t.createUser('audit-nurse@example.test', 'nurse', orgId);
    await t.http().delete('/patients/999').set('Authorization', nurse.auth).expect(403);
    const denied = (await auditRows()).filter((row) => row.action === 'access.denied');
    expect(denied.at(-1)).toMatchObject({ actorUserId: nurse.id, outcome: 'denied' });
    expect(JSON.parse(denied.at(-1)?.metadata ?? '{}')).toMatchObject({ permission: 'patient:delete', method: 'DELETE' });
  });

  it('never stores passwords, tokens, emails, names, clinical text or file names', async () => {
    const password = 'synthetic-password-XYZ';
    await registerVerified(t, 'redact@example.test', password);
    await t.http().post('/users/login').send({ email: 'redact@example.test', password }).expect(200);
    await t.http().post('/users/login').send({ email: 'redact@example.test', password: 'wrong-password' }).expect(401);
    const invite = data(await t.http().post('/organization/invitations').set('Authorization', admin.auth)
      .send({ email: 'redact2@example.test', role: 'nurse' }).expect(201));

    const serialized = JSON.stringify(await auditRows());
    for (const secret of [
      password,
      'wrong-password',
      invite.token,
      'redact@example.test',
      'redact2@example.test',
      'audit-admin@example.test',
      'Synthetic allergy',
      'Synthetic condition text',
      'Synthetic Person Lab Result',
      'Audit',
    ]) {
      expect(serialized).not.toContain(secret);
    }
    const actions = (await auditRows()).map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(['user.register', 'auth.login', 'invitation.create']));
  });

  it('drops non-allowlisted metadata keys and unsafe values', () => {
    expect(
      sanitizeAuditMetadata({
        password: 'secret',
        token: 'abc',
        firstName: 'Synthetic',
        fields: ['firstName', 'notes'],
        count: 3,
        reason: 'contains <script> and newline\n',
        nested: { a: 1 },
      }),
    ).toEqual({ fields: ['firstName', 'notes'], count: 3, reason: '[redacted]' });
    expect(sanitizeAuditMetadata({ password: 'x' })).toBeNull();
  });

  it('is append-only: the database rejects updates and deletes and no API exposes them', async () => {
    await expect(t.dataSource.query(`UPDATE "audit_log" SET "action" = 'tampered'`)).rejects.toThrow(/append-only/);
    await expect(t.dataSource.query(`DELETE FROM "audit_log"`)).rejects.toThrow(/append-only/);
    await t.http().delete('/audit-logs/1').set('Authorization', admin.auth).expect(404);
    await t.http().patch('/audit-logs/1').set('Authorization', admin.auth).send({}).expect(404);
    const visible = data<AuditRow[]>(await t.http().get('/audit-logs').set('Authorization', admin.auth).expect(200));
    expect(visible.every((row) => row.organizationId === orgId)).toBe(true);
  });

  it('fails closed: without a working audit log, reads return no data and writes are rolled back', async () => {
    const patientId = data(await t.http().post('/patients').set('Authorization', admin.auth)
      .send({ firstName: 'Synthetic', lastName: 'Closed', patientId: 'MRN-FC' }).expect(201)).id;

    await t.dataSource.query(`ALTER TABLE "audit_log" RENAME TO "audit_log_offline"`);
    try {
      const read = await t.http().get(`/patients/${patientId}`).set('Authorization', admin.auth);
      expect(read.status).toBe(503);
      expect(JSON.stringify(read.body)).not.toContain('Closed');

      await t.http().post('/patients').set('Authorization', admin.auth)
        .send({ firstName: 'Synthetic', lastName: 'Unaudited', patientId: 'MRN-UN' }).expect(503);
      await t.http().patch(`/patients/${patientId}`).set('Authorization', admin.auth)
        .send({ lastName: 'Changed' }).expect(503);
    } finally {
      await t.dataSource.query(`ALTER TABLE "audit_log_offline" RENAME TO "audit_log"`);
    }

    const patients: Array<{ lastName: string }> = await t.dataSource.query(`SELECT "lastName" FROM "patient"`);
    expect(patients.map((p) => p.lastName)).not.toContain('Unaudited');
    expect(patients.map((p) => p.lastName)).toContain('Closed');
  });
});
