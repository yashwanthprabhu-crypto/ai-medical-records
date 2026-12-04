/**
 * The `intake` and `records` roles, end to end through the API.
 * All data is synthetic.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, data, type TestApp } from '../helpers/test-app.js';

describe('Staff roles: intake and records', () => {
  let t: TestApp;
  let admin: { auth: string };
  let intake: { auth: string };
  let records: { auth: string };
  let patientId: number;
  let visitId: number;

  beforeAll(async () => {
    t = await createTestApp();
    const orgId = await t.createOrganization('Synthetic Clinic');
    admin = await t.createUser('admin@example.test', 'admin', orgId);
    intake = await t.createUser('intake@example.test', 'intake', orgId);
    records = await t.createUser('records@example.test', 'records', orgId);

    patientId = data(await t.http().post('/patients').set('Authorization', admin.auth)
      .send({ firstName: 'Synthetic', lastName: 'Patient', patientId: 'MRN-200', phone: '555-0100', allergies: 'Synthetic allergy' })
      .expect(201)).id;
    const doctorId = data(await t.http().post('/doctors').set('Authorization', admin.auth)
      .send({ firstName: 'Synthetic', lastName: 'Doctor', doctorCode: 'DR-200' }).expect(201)).id;
    visitId = data(await t.http().post('/visits').set('Authorization', admin.auth)
      .send({ visitDate: '2026-02-03', patientId, doctorId, reasonForVisit: 'Check-up', diagnosis: 'Synthetic diagnosis' })
      .expect(201)).id;
  });

  afterAll(async () => {
    await t.close();
  });

  const newDocument = async () => data(await t.http().post('/documents').set('Authorization', admin.auth)
    .send({ title: 'Synthetic referral', type: 'Referral', patientId, summary: 'Synthetic summary', status: 'needs_review' })
    .expect(201)).id as number;

  it('lets intake staff match documents but not change patients, visits or clinical fields', async () => {
    const documentId = await newDocument();

    const document = data(await t.http().get(`/documents/${documentId}`).set('Authorization', intake.auth).expect(200));
    expect(document.summary).toBeNull();
    const patient = data(await t.http().get(`/patients/${patientId}`).set('Authorization', intake.auth).expect(200));
    expect(patient).toMatchObject({ phone: '555-0100', allergies: null });

    await t.http().patch(`/documents/${documentId}`).set('Authorization', intake.auth)
      .send({ visitId, status: 'needs_review' }).expect(200);

    await t.http().patch(`/documents/${documentId}`).set('Authorization', intake.auth).send({ summary: 'Changed' }).expect(403);
    await t.http().post('/patients').set('Authorization', intake.auth)
      .send({ firstName: 'New', lastName: 'Synthetic', patientId: 'MRN-201' }).expect(403);
    await t.http().patch(`/patients/${patientId}`).set('Authorization', intake.auth).send({ phone: '555-0199' }).expect(403);
    await t.http().patch(`/visits/${visitId}`).set('Authorization', intake.auth).send({ reasonForVisit: 'Changed' }).expect(403);
    await t.http().delete(`/documents/${documentId}`).set('Authorization', intake.auth).expect(403);
    await t.http().get('/audit-logs').set('Authorization', intake.auth).expect(403);
  });

  it('lets records staff read clinical fields, correct demographics and remove documents, but not write clinical fields', async () => {
    const documentId = await newDocument();

    const document = data(await t.http().get(`/documents/${documentId}`).set('Authorization', records.auth).expect(200));
    expect(document.summary).toBe('Synthetic summary');
    const visit = data(await t.http().get(`/visits/${visitId}`).set('Authorization', records.auth).expect(200));
    expect(visit.diagnosis).toBe('Synthetic diagnosis');

    await t.http().patch(`/patients/${patientId}`).set('Authorization', records.auth).send({ phone: '555-0123' }).expect(200);
    await t.http().patch(`/patients/${patientId}`).set('Authorization', records.auth).send({ allergies: 'Changed' }).expect(403);
    await t.http().patch(`/documents/${documentId}`).set('Authorization', records.auth).send({ summary: 'Changed' }).expect(403);
    await t.http().patch(`/visits/${visitId}`).set('Authorization', records.auth).send({ reasonForVisit: 'Changed' }).expect(403);
    await t.http().delete(`/patients/${patientId}`).set('Authorization', records.auth).expect(403);

    await t.http().delete(`/documents/${documentId}`).set('Authorization', records.auth).expect(200);
    await t.http().get(`/documents/${documentId}`).set('Authorization', admin.auth).expect(404);
  });

  it('lets admins invite and assign the new roles, and reports their permissions to the UI', async () => {
    await t.http().post('/organization/invitations').set('Authorization', admin.auth)
      .send({ email: 'new-intake@example.test', role: 'intake' }).expect(201);
    await t.http().post('/organization/invitations').set('Authorization', admin.auth)
      .send({ email: 'new-records@example.test', role: 'records' }).expect(201);

    const me = data(await t.http().get('/users/me').set('Authorization', intake.auth).expect(200));
    expect(me.role).toBe('intake');
    expect(me.permissions).toContain('document:upload');
    expect(me.permissions).not.toContain('clinical:read');
  });
});
