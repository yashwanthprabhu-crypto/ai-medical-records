/**
 * Registration without account enumeration, email verification, and
 * field-level (clinical) permissions. All data is synthetic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { redactClinicalFields } from '../../src/auth/clinical-fields.js';
import { MailerService } from '../../src/users/mailer.service.js';
import { REGISTRATION_MESSAGE, UsersService } from '../../src/users/users.service.js';
import { createTestApp, data, registerVerified, type TestApp } from '../helpers/test-app.js';
import { sql } from '../../src/database/database-kind.js';

const PASSWORD = 'synthetic-password-1';

function fakeMailer() {
  return {
    isConfigured: () => true,
    sendPasswordReset: vi.fn().mockResolvedValue(undefined),
    sendEmailVerification: vi.fn().mockResolvedValue(undefined),
    sendAccountExists: vi.fn().mockResolvedValue(undefined),
  };
}

const register = (t: TestApp, email: string, password = PASSWORD) =>
  t.http().post('/users/register').send({ email, password, confirmPassword: password });
const drain = (t: TestApp) => t.get<UsersService>(UsersService).waitForBackgroundTasks();
const tokenFrom = (url: string) => new URL(url).searchParams.get('token');

describe('Registration: no account enumeration, email verification required', () => {
  let t: TestApp;
  let mailer: ReturnType<typeof fakeMailer>;

  beforeEach(async () => {
    mailer = fakeMailer();
    t = await createTestApp({ NODE_ENV: 'production' }, (builder) => builder.overrideProvider(MailerService).useValue(mailer));
  });

  afterEach(async () => {
    await t.close();
  });

  it('answers new, unverified and existing emails identically, without a session', async () => {
    await registerVerified(t, 'existing@example.test', PASSWORD);
    await register(t, 'unverified@example.test').expect(202);
    await drain(t);
    mailer.sendEmailVerification.mockClear();

    const responses = [
      await register(t, 'brand-new@example.test'),
      await register(t, 'unverified@example.test'),
      await register(t, 'Existing@Example.test'),
    ];
    await drain(t);

    for (const response of responses) {
      expect(response.status).toBe(202);
      expect(response.body).toEqual({ success: true, data: { message: REGISTRATION_MESSAGE } });
      expect(response.headers['set-cookie']).toBeUndefined();
    }
    expect(mailer.sendEmailVerification).toHaveBeenCalledTimes(2);
    expect(mailer.sendAccountExists).toHaveBeenCalledWith('existing@example.test', expect.any(String));
  });

  it('never changes a verified account when someone signs up with its email', async () => {
    await registerVerified(t, 'owner@example.test', PASSWORD);
    await register(t, 'owner@example.test', 'attacker-password-9').expect(202);
    await drain(t);

    await t.http().post('/users/login').send({ email: 'owner@example.test', password: 'attacker-password-9' }).expect(401);
    await t.http().post('/users/login').send({ email: 'owner@example.test', password: PASSWORD }).expect(200);
  });

  it('blocks sign-in until the email is verified, then verifies with a single-use link', async () => {
    await register(t, 'verify-me@example.test').expect(202);
    await drain(t);
    await t.http().post('/users/login').send({ email: 'verify-me@example.test', password: PASSWORD }).expect(403);

    const verifyUrl = mailer.sendEmailVerification.mock.calls[0][1] as string;
    expect(verifyUrl).toContain('/verify-email?token=');
    const verified = await t.http().post('/users/verify-email').send({ token: tokenFrom(verifyUrl) }).expect(200);
    expect(data(verified).user).toMatchObject({ email: 'verify-me@example.test', role: 'pending', organizationId: null });
    await t.http().get('/users/me').set('Cookie', verified.headers['set-cookie']).expect(200);

    await t.http().post('/users/verify-email').send({ token: tokenFrom(verifyUrl) }).expect(400);
    await t.http().post('/users/login').send({ email: 'verify-me@example.test', password: PASSWORD }).expect(200);
  });

  it('lets the real inbox owner take over an unverified sign-up made by someone else', async () => {
    await register(t, 'squatted@example.test', 'squatter-password-1').expect(202);
    await drain(t);
    await register(t, 'squatted@example.test', 'owner-password-12').expect(202);
    await drain(t);

    const latestUrl = mailer.sendEmailVerification.mock.calls.at(-1)?.[1] as string;
    const firstUrl = mailer.sendEmailVerification.mock.calls[0][1] as string;
    await t.http().post('/users/verify-email').send({ token: tokenFrom(firstUrl) }).expect(400);
    await t.http().post('/users/verify-email').send({ token: tokenFrom(latestUrl) }).expect(200);
    await t.http().post('/users/login').send({ email: 'squatted@example.test', password: 'squatter-password-1' }).expect(401);
    await t.http().post('/users/login').send({ email: 'squatted@example.test', password: 'owner-password-12' }).expect(200);
  });

  it('silently caps sign-up emails per address', async () => {
    const responses = [];
    for (let attempt = 0; attempt < 5; attempt += 1) {
      responses.push(await t.http().post('/users/register').set('X-Forwarded-For', `198.51.100.${attempt}`)
        .send({ email: 'flood@example.test', password: PASSWORD, confirmPassword: PASSWORD }));
      await drain(t);
    }
    expect(responses.map((response) => response.status)).toEqual([202, 202, 202, 202, 202]);
    expect(mailer.sendEmailVerification).toHaveBeenCalledTimes(3);
  });

  it('refuses sign-up the same way for every address when email is not configured in production', async () => {
    mailer.isConfigured = () => false;
    await registerVerifiedWithoutMail(t, 'known2@example.test');
    const known = await register(t, 'known2@example.test');
    const unknown = await register(t, 'unknown2@example.test');
    expect(known.status).toBe(503);
    expect(unknown.status).toBe(503);
    expect(unknown.body.message).toBe(known.body.message);
  });

  it('only reveals an existing account to someone holding a valid invitation for that exact email', async () => {
    const orgId = await t.createOrganization('Synthetic Org');
    const admin = await t.createUser('admin@example.test', 'admin', orgId);
    await registerVerified(t, 'member@example.test', PASSWORD);

    const bogus = await t.http().post('/users/register')
      .send({ email: 'member@example.test', password: PASSWORD, confirmPassword: PASSWORD, invitationToken: 'f'.repeat(64) });
    const bogusUnknown = await t.http().post('/users/register')
      .send({ email: 'nobody@example.test', password: PASSWORD, confirmPassword: PASSWORD, invitationToken: 'f'.repeat(64) });
    expect(bogus.status).toBe(400);
    expect(bogusUnknown.status).toBe(400);
    expect(bogus.body.message).toEqual(bogusUnknown.body.message);

    const invite = data(await t.http().post('/organization/invitations').set('Authorization', admin.auth)
      .send({ email: 'member@example.test', role: 'nurse' }).expect(201));
    await t.http().post('/users/register')
      .send({ email: 'member@example.test', password: PASSWORD, confirmPassword: PASSWORD, invitationToken: invite.token })
      .expect(409);
  });
});

/** Seeds a verified account without going through email (for the "SMTP missing" case). */
async function registerVerifiedWithoutMail(t: TestApp, email: string) {
  await t.dataSource.query(
    sql(`INSERT INTO "user" ("email", "password", "role", "emailVerifiedAt") VALUES (?, 'unused:unused', 'pending', ?)`),
    [email, Date.now()],
  );
}

describe('Field-level permissions: clinical fields', () => {
  let t: TestApp;
  let admin: { auth: string };
  let nurse: { auth: string };
  let receptionist: { auth: string };
  let patientId: number;
  let visitId: number;
  let documentId: number;

  beforeEach(async () => {
    t = await createTestApp();
    const orgId = await t.createOrganization('Synthetic Clinic');
    admin = await t.createUser('admin@example.test', 'admin', orgId);
    nurse = await t.createUser('nurse@example.test', 'nurse', orgId);
    receptionist = await t.createUser('desk@example.test', 'receptionist', orgId);

    patientId = data(await t.http().post('/patients').set('Authorization', admin.auth)
      .send({ firstName: 'Synthetic', lastName: 'Patient', patientId: 'MRN-100', phone: '555-0100', allergies: 'Synthetic allergy', chronicConditions: 'Synthetic condition' })
      .expect(201)).id;
    const doctorId = data(await t.http().post('/doctors').set('Authorization', admin.auth)
      .send({ firstName: 'Synthetic', lastName: 'Doctor', doctorCode: 'DR-100' }).expect(201)).id;
    visitId = data(await t.http().post('/visits').set('Authorization', admin.auth)
      .send({ visitDate: '2026-02-03', patientId, doctorId, reasonForVisit: 'Check-up', diagnosis: 'Synthetic diagnosis', notes: 'Synthetic note', followUpPlan: 'Synthetic plan' })
      .expect(201)).id;
    documentId = data(await t.http().post('/documents').set('Authorization', admin.auth)
      .send({ title: 'Synthetic lab', type: 'Lab', patientId, summary: 'Synthetic summary' }).expect(201)).id;
  });

  afterEach(async () => {
    await t.close();
  });

  it('hides clinical fields from receptionists on every read path, including nested records', async () => {
    const responses = await Promise.all([
      t.http().get('/patients').set('Authorization', receptionist.auth).expect(200),
      t.http().get(`/patients/${patientId}`).set('Authorization', receptionist.auth).expect(200),
      t.http().get('/visits').set('Authorization', receptionist.auth).expect(200),
      t.http().get(`/visits/${visitId}`).set('Authorization', receptionist.auth).expect(200),
      t.http().get(`/visits/patient/${patientId}`).set('Authorization', receptionist.auth).expect(200),
      t.http().get('/documents').set('Authorization', receptionist.auth).expect(200),
      t.http().get(`/documents/${documentId}`).set('Authorization', receptionist.auth).expect(200),
    ]);
    const serialized = JSON.stringify(responses.map((response) => response.body));
    for (const secret of ['Synthetic allergy', 'Synthetic condition', 'Synthetic diagnosis', 'Synthetic note', 'Synthetic plan', 'Synthetic summary']) {
      expect(serialized).not.toContain(secret);
    }

    const patient = data(responses[1]);
    expect(patient).toMatchObject({ firstName: 'Synthetic', phone: '555-0100', allergies: null, chronicConditions: null });
    const visit = data(responses[3]);
    expect(visit).toMatchObject({ reasonForVisit: 'Check-up', diagnosis: null, notes: null, followUpPlan: null });
  });

  it('shows clinical fields to nurses and admins', async () => {
    const nurseView = data(await t.http().get(`/visits/${visitId}`).set('Authorization', nurse.auth).expect(200));
    expect(nurseView.diagnosis).toBe('Synthetic diagnosis');
    const adminView = data(await t.http().get(`/patients/${patientId}`).set('Authorization', admin.auth).expect(200));
    expect(adminView.allergies).toBe('Synthetic allergy');
  });

  it('blocks receptionists from writing clinical fields but allows front-desk edits', async () => {
    await t.http().patch(`/visits/${visitId}`).set('Authorization', receptionist.auth)
      .send({ diagnosis: 'Changed' }).expect(403);
    await t.http().patch(`/patients/${patientId}`).set('Authorization', receptionist.auth)
      .send({ allergies: null }).expect(403);
    await t.http().post('/patients').set('Authorization', receptionist.auth)
      .send({ firstName: 'New', lastName: 'Synthetic', patientId: 'MRN-101', allergies: 'x' }).expect(403);

    await t.http().patch(`/patients/${patientId}`).set('Authorization', receptionist.auth)
      .send({ phone: '555-0199' }).expect(200);
    await t.http().post('/patients').set('Authorization', receptionist.auth)
      .send({ firstName: 'New', lastName: 'Synthetic', patientId: 'MRN-101' }).expect(201);

    const unchanged = data(await t.http().get(`/visits/${visitId}`).set('Authorization', admin.auth).expect(200));
    expect(unchanged.diagnosis).toBe('Synthetic diagnosis');

    const denied: Array<{ metadata: string }> = await t.dataSource.query(
      `SELECT "metadata" FROM "audit_log" WHERE "action" = 'access.denied' ORDER BY "id"`,
    );
    expect(JSON.parse(denied[0].metadata)).toMatchObject({ permission: 'clinical:write', fields: ['diagnosis'] });
  });

  it('exposes the caller permissions on /users/me for the UI', async () => {
    const me = data(await t.http().get('/users/me').set('Authorization', receptionist.auth).expect(200));
    expect(me.permissions).toContain('patient:read');
    expect(me.permissions).not.toContain('clinical:read');
  });

  it('redaction copies data without mutating it and tolerates cycles', () => {
    const patient: Record<string, unknown> = { id: 1, allergies: 'x', visits: [{ id: 2, diagnosis: 'y', createdAt: new Date(0) }] };
    patient.self = patient;
    const redacted = redactClinicalFields(patient);
    expect(redacted.allergies).toBeNull();
    expect((redacted.visits as Array<Record<string, unknown>>)[0]).toMatchObject({ id: 2, diagnosis: null });
    expect((redacted.visits as Array<Record<string, unknown>>)[0].createdAt).toBeInstanceOf(Date);
    expect(patient.allergies).toBe('x');
  });
});
