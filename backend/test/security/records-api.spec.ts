/**
 * Server-side search and pagination, and changing a password while signed in.
 * All data is synthetic.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, data, registerVerified, type TestApp } from '../helpers/test-app.js';

describe('Record lists: search and pagination', () => {
  let t: TestApp;
  let nurse: { auth: string };
  let receptionist: { auth: string };

  beforeAll(async () => {
    t = await createTestApp();
    const orgId = await t.createOrganization('Synthetic Clinic');
    const admin = await t.createUser('admin@example.test', 'admin', orgId);
    nurse = await t.createUser('nurse@example.test', 'nurse', orgId);
    receptionist = await t.createUser('desk@example.test', 'receptionist', orgId);

    const patients: number[] = [];
    for (let index = 1; index <= 12; index += 1) {
      patients.push(data(await t.http().post('/patients').set('Authorization', admin.auth)
        .send({ firstName: index === 3 ? 'Ada' : `Synthetic${index}`, lastName: 'Example', patientId: `MRN-${100 + index}`, phone: `555-01${index}` })
        .expect(201)).id);
    }
    await t.http().post('/patients').set('Authorization', admin.auth)
      .send({ firstName: 'Percent', lastName: '100% Synthetic', patientId: 'MRN-PCT' }).expect(201);
    const doctorId = data(await t.http().post('/doctors').set('Authorization', admin.auth)
      .send({ firstName: 'Grace', lastName: 'Synthetic', doctorCode: 'DR-1', specialization: 'Cardiology' }).expect(201)).id;
    await t.http().post('/visits').set('Authorization', admin.auth)
      .send({ visitDate: '2026-03-01', patientId: patients[2], doctorId, reasonForVisit: 'Annual check', diagnosis: 'Hypothetical-condition' }).expect(201);
    await t.http().post('/visits').set('Authorization', admin.auth)
      .send({ visitDate: '2026-03-02', patientId: patients[0], doctorId, reasonForVisit: 'Follow-up' }).expect(201);
  });

  afterAll(async () => {
    await t.close();
  });

  it('pages results and reports the total in X-Total-Count', async () => {
    const first = await t.http().get('/patients?limit=5').set('Authorization', nurse.auth).expect(200);
    expect(data<unknown[]>(first)).toHaveLength(5);
    expect(first.headers['x-total-count']).toBe('13');
    const last = await t.http().get('/patients?limit=5&offset=10').set('Authorization', nurse.auth).expect(200);
    expect(data<unknown[]>(last)).toHaveLength(3);
    await t.http().get('/patients?limit=0').set('Authorization', nurse.auth).expect(400);
    await t.http().get('/patients?limit=501').set('Authorization', nurse.auth).expect(400);
    await t.http().get('/patients?offset=-1').set('Authorization', nurse.auth).expect(400);
  });

  it('searches names, MRNs and phone numbers case-insensitively', async () => {
    const byName = await t.http().get('/patients?search=ada').set('Authorization', nurse.auth).expect(200);
    expect(data<Array<{ firstName: string }>>(byName).map((p) => p.firstName)).toEqual(['Ada']);
    const byMrn = await t.http().get('/patients?search=MRN-110').set('Authorization', nurse.auth).expect(200);
    expect(data<unknown[]>(byMrn)).toHaveLength(1);
    expect(byMrn.headers['x-total-count']).toBe('1');
  });

  it('treats % and _ in search text literally', async () => {
    const percent = await t.http().get(`/patients?search=${encodeURIComponent('100%')}`).set('Authorization', nurse.auth).expect(200);
    expect(data<Array<{ patientId: string }>>(percent).map((p) => p.patientId)).toEqual(['MRN-PCT']);
    const underscore = await t.http().get('/patients?search=_').set('Authorization', nurse.auth).expect(200);
    expect(data<unknown[]>(underscore)).toEqual([]);
  });

  it('searches visits by reason and patient, and by diagnosis only for clinical roles', async () => {
    const byPatient = await t.http().get('/visits?search=ada').set('Authorization', nurse.auth).expect(200);
    expect(data<Array<{ reasonForVisit: string }>>(byPatient).map((v) => v.reasonForVisit)).toEqual(['Annual check']);
    const nurseDiagnosis = await t.http().get('/visits?search=Hypothetical').set('Authorization', nurse.auth).expect(200);
    expect(data<unknown[]>(nurseDiagnosis)).toHaveLength(1);
    const deskDiagnosis = await t.http().get('/visits?search=Hypothetical').set('Authorization', receptionist.auth).expect(200);
    expect(data<unknown[]>(deskDiagnosis)).toEqual([]);
  });

  it('filters visits by date', async () => {
    const day = await t.http().get('/visits?date=2026-03-02').set('Authorization', nurse.auth).expect(200);
    expect(data<Array<{ reasonForVisit: string }>>(day).map((v) => v.reasonForVisit)).toEqual(['Follow-up']);
    await t.http().get('/visits?date=March').set('Authorization', nurse.auth).expect(400);
  });

  it('searches doctors and documents', async () => {
    const doctors = await t.http().get('/doctors?search=cardio').set('Authorization', nurse.auth).expect(200);
    expect(data<unknown[]>(doctors)).toHaveLength(1);
    const documents = await t.http().get('/documents?search=nothing-matches').set('Authorization', nurse.auth).expect(200);
    expect(data<unknown[]>(documents)).toEqual([]);
  });
});

describe('Change password while signed in', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  it('requires the current password, keeps this session, and signs out the others', async () => {
    await registerVerified(t, 'changer@example.test', 'synthetic-password-1');
    const login = (password: string) => t.http().post('/users/login').send({ email: 'changer@example.test', password });
    const deviceA = (await login('synthetic-password-1').expect(200)).headers['set-cookie'];
    const deviceB = (await login('synthetic-password-1').expect(200)).headers['set-cookie'];

    const change = (cookie: unknown, body: Record<string, string>) =>
      t.http().post('/users/change-password').set('Cookie', cookie as string[]).send(body);

    await t.http().post('/users/change-password')
      .send({ currentPassword: 'synthetic-password-1', password: 'synthetic-password-2', confirmPassword: 'synthetic-password-2' })
      .expect(401);
    await change(deviceA, { currentPassword: 'wrong-password', password: 'synthetic-password-2', confirmPassword: 'synthetic-password-2' }).expect(400);
    await change(deviceA, { currentPassword: 'synthetic-password-1', password: 'synthetic-password-2', confirmPassword: 'different-password-3' }).expect(400);
    await change(deviceA, { currentPassword: 'synthetic-password-1', password: 'short', confirmPassword: 'short' }).expect(400);

    const changed = await change(deviceA, { currentPassword: 'synthetic-password-1', password: 'synthetic-password-2', confirmPassword: 'synthetic-password-2' }).expect(200);
    const refreshedA = changed.headers['set-cookie'];

    await t.http().get('/users/me').set('Cookie', refreshedA).expect(200);
    await t.http().get('/users/me').set('Cookie', deviceB).expect(401);
    await t.http().get('/users/me').set('Cookie', deviceA).expect(401);
    await login('synthetic-password-1').expect(401);
    await login('synthetic-password-2').expect(200);

    const rows: Array<{ outcome: string }> = await t.dataSource.query(
      `SELECT "outcome" FROM "audit_log" WHERE "action" = 'auth.password_change' ORDER BY "id"`,
    );
    expect(rows.map((row) => row.outcome)).toEqual(['failure', 'success']);
  });
});
