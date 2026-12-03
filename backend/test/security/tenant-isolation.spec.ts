import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, data, fixtures, registerVerified, type TestApp } from '../helpers/test-app.js';

describe('Tenant isolation and role-based access', () => {
  let t: TestApp;
  let adminA: { id: number; auth: string };
  let nurseA: { id: number; auth: string };
  let receptionistA: { id: number; auth: string };
  let adminB: { id: number; auth: string };
  let doctorB: { id: number; auth: string };
  let pending: { id: number; auth: string };
  let orgA: number;
  let orgB: number;
  let patientA: number;
  let doctorA: number;
  let visitA: number;
  let documentA: number;
  let storedFileA: string;

  beforeAll(async () => {
    t = await createTestApp();
    orgA = await t.createOrganization('Synthetic Clinic A');
    orgB = await t.createOrganization('Synthetic Clinic B');
    adminA = await t.createUser('admin-a@example.test', 'admin', orgA);
    nurseA = await t.createUser('nurse-a@example.test', 'nurse', orgA);
    receptionistA = await t.createUser('reception-a@example.test', 'receptionist', orgA);
    adminB = await t.createUser('admin-b@example.test', 'admin', orgB);
    doctorB = await t.createUser('doctor-b@example.test', 'doctor', orgB);
    pending = await t.createUser('pending@example.test', 'pending', null);

    patientA = data(await t.http().post('/patients').set('Authorization', adminA.auth)
      .send({ firstName: 'Synthetic', lastName: 'PatientA', patientId: 'MRN-001' }).expect(201)).id;
    doctorA = data(await t.http().post('/doctors').set('Authorization', adminA.auth)
      .send({ firstName: 'Synthetic', lastName: 'DoctorA', doctorCode: 'DR-001' }).expect(201)).id;
    visitA = data(await t.http().post('/visits').set('Authorization', adminA.auth)
      .send({ visitDate: '2026-01-02', patientId: patientA, doctorId: doctorA, reasonForVisit: 'Synthetic' }).expect(201)).id;
    const upload = await t.http().post('/documents/intake').set('Authorization', adminA.auth)
      .attach('files', fixtures.pdf, { filename: 'synthetic.pdf', contentType: 'application/pdf' }).expect(201);
    documentA = data(upload)[0].id;
    storedFileA = data(upload)[0].fileUrl;
  });

  afterAll(async () => {
    await t.close();
  });

  it('requires authentication', async () => {
    await t.http().get('/patients').expect(401);
    await t.http().get(`/documents/${documentA}/file`).expect(401);
  });

  it('does not list another organization\'s records, even with query parameters', async () => {
    for (const path of ['/patients', '/visits', '/documents', '/doctors']) {
      // Unknown query parameters are rejected outright rather than ignored.
      await t.http().get(`${path}?organizationId=${orgA}`).set('Authorization', doctorB.auth).expect(400);
      const response = await t.http().get(path).set('Authorization', doctorB.auth).expect(200);
      expect(data<unknown[]>(response)).toEqual([]);
      expect(response.headers['x-total-count']).toBe('0');
      const searched = await t.http().get(`${path}?search=Synthetic`).set('Authorization', doctorB.auth).expect(200);
      expect(data<unknown[]>(searched)).toEqual([]);
    }
    const ownList = await t.http().get('/patients').set('Authorization', nurseA.auth).expect(200);
    expect(data<Array<{ id: number }>>(ownList).map((p) => p.id)).toEqual([patientA]);
  });

  it('returns 404 for guessed IDs across every read endpoint', async () => {
    const paths = [
      `/patients/${patientA}`,
      `/doctors/${doctorA}`,
      `/visits/${visitA}`,
      `/documents/${documentA}`,
      `/documents/${documentA}/file`,
    ];
    for (const path of paths) {
      const response = await t.http().get(path).set('Authorization', adminB.auth);
      expect(response.status, path).toBe(404);
      expect(JSON.stringify(response.body)).not.toContain('PatientA');
    }
    expect(data(await t.http().get(`/visits/patient/${patientA}`).set('Authorization', adminB.auth).expect(200))).toEqual([]);
    expect(data(await t.http().get(`/documents/patient/${patientA}`).set('Authorization', adminB.auth).expect(200))).toEqual([]);
  });

  it('refuses cross-organization updates, deletes and references', async () => {
    await t.http().patch(`/patients/${patientA}`).set('Authorization', adminB.auth).send({ firstName: 'Changed' }).expect(404);
    await t.http().delete(`/patients/${patientA}`).set('Authorization', adminB.auth).expect(404);
    await t.http().patch(`/visits/${visitA}`).set('Authorization', adminB.auth).send({ notes: 'x' }).expect(404);
    await t.http().delete(`/documents/${documentA}`).set('Authorization', adminB.auth).expect(404);
    await t.http().delete(`/doctors/${doctorA}`).set('Authorization', adminB.auth).expect(404);

    // Linking B's records to A's patient/doctor/visit is refused.
    const doctorBRecord = data(await t.http().post('/doctors').set('Authorization', adminB.auth)
      .send({ firstName: 'Synthetic', lastName: 'DoctorB', doctorCode: 'DR-001' }).expect(201));
    await t.http().post('/visits').set('Authorization', adminB.auth)
      .send({ visitDate: '2026-01-03', patientId: patientA, doctorId: doctorBRecord.id }).expect(404);
    await t.http().post('/documents').set('Authorization', adminB.auth)
      .send({ title: 'x', type: 'Lab', patientId: patientA }).expect(404);

    const patientB = data(await t.http().post('/patients').set('Authorization', adminB.auth)
      .send({ firstName: 'Synthetic', lastName: 'PatientB', patientId: 'MRN-001' }).expect(201));
    await t.http().post('/visits').set('Authorization', adminB.auth)
      .send({ visitDate: '2026-01-03', patientId: patientB.id, doctorId: doctorA }).expect(404);
    const documentB = data(await t.http().post('/documents').set('Authorization', adminB.auth)
      .send({ title: 'Synthetic', type: 'Lab', patientId: patientB.id }).expect(201));
    await t.http().patch(`/documents/${documentB.id}`).set('Authorization', adminB.auth).send({ patientId: patientA }).expect(404);
    await t.http().patch(`/documents/${documentB.id}`).set('Authorization', adminB.auth).send({ visitId: visitA }).expect(404);

    // A's data is intact.
    const patient = data(await t.http().get(`/patients/${patientA}`).set('Authorization', adminA.auth).expect(200));
    expect(patient.firstName).toBe('Synthetic');
    expect(existsSync(join(t.uploadRoot, 'intake', storedFileA))).toBe(true);
  });

  it('rejects client-supplied storage fields so files cannot be pointed at another tenant', async () => {
    await t.http().post('/documents').set('Authorization', adminB.auth)
      .send({ title: 'x', type: 'Lab', patientId: 1, fileUrl: storedFileA }).expect(400);
    await t.http().patch(`/documents/${documentA}`).set('Authorization', adminA.auth)
      .send({ fileUrl: '../../etc/passwd' }).expect(400);
    await t.http().patch(`/documents/${documentA}`).set('Authorization', adminA.auth)
      .send({ organizationId: orgB }).expect(400);
  });

  it('allows the same MRN in different organizations but not twice in one', async () => {
    await t.http().post('/patients').set('Authorization', adminA.auth)
      .send({ firstName: 'Dup', lastName: 'Synthetic', patientId: 'MRN-001' }).expect(409);
  });

  it('denies pending users and users without an organization', async () => {
    await t.http().get('/patients').set('Authorization', pending.auth).expect(403);
    const me = data(await t.http().get('/users/me').set('Authorization', pending.auth).expect(200));
    expect(me.role).toBe('pending');
    const legacy = await t.createUser('legacy@example.test', 'user', orgA);
    await t.http().get('/patients').set('Authorization', legacy.auth).expect(403);
  });

  it('enforces role permissions', async () => {
    await t.http().delete(`/patients/${patientA}`).set('Authorization', nurseA.auth).expect(403);
    await t.http().delete(`/documents/${documentA}`).set('Authorization', nurseA.auth).expect(403);
    await t.http().post('/doctors').set('Authorization', receptionistA.auth)
      .send({ firstName: 'x', lastName: 'y', doctorCode: 'Z' }).expect(403);
    await t.http().get('/organization/members').set('Authorization', nurseA.auth).expect(403);
    await t.http().get('/audit-logs').set('Authorization', nurseA.auth).expect(403);
    await t.http().get(`/patients/${patientA}`).set('Authorization', receptionistA.auth).expect(200);
  });

  it('applies role changes immediately and scopes them to the admin\'s organization', async () => {
    await t.http().patch(`/organization/members/${nurseA.id}/role`).set('Authorization', adminB.auth)
      .send({ role: 'pending' }).expect(404);
    await t.http().patch(`/organization/members/${adminA.id}/role`).set('Authorization', adminA.auth)
      .send({ role: 'nurse' }).expect(403);
    await t.http().patch(`/organization/members/${receptionistA.id}/role`).set('Authorization', adminA.auth)
      .send({ role: 'superuser' }).expect(400);

    await t.http().patch(`/organization/members/${receptionistA.id}/role`).set('Authorization', adminA.auth)
      .send({ role: 'pending' }).expect(200);
    await t.http().get('/patients').set('Authorization', receptionistA.auth).expect(403);
  });

  describe('registration and invitations', () => {
    it('public registration creates a pending account with no access', async () => {
      const response = await t.http().post('/users/register')
        .send({ email: 'self@example.test', password: 'synthetic-password-1', confirmPassword: 'synthetic-password-1' })
        .expect(202);
      expect(response.headers['set-cookie']).toBeUndefined();

      await registerVerified(t, 'self2@example.test', 'synthetic-password-1');
      const login = await t.http().post('/users/login')
        .send({ email: 'self2@example.test', password: 'synthetic-password-1' }).expect(200);
      expect(data(login).user.role).toBe('pending');
      expect(data(login).user.organizationId).toBeNull();
      await t.http().get('/patients').set('Cookie', login.headers['set-cookie']).expect(403);
    });

    it('ignores attempts to self-assign a role or organization', async () => {
      await t.http().post('/users/register')
        .send({ email: 'sneaky@example.test', password: 'synthetic-password-1', confirmPassword: 'synthetic-password-1', role: 'admin', organizationId: orgA })
        .expect(400);
    });

    it('grants access only through a valid, email-bound, single-use invitation', async () => {
      const invite = data(await t.http().post('/organization/invitations').set('Authorization', adminA.auth)
        .send({ email: 'Invitee@Example.test', role: 'nurse' }).expect(201));
      expect(invite.token).toMatch(/^[0-9a-f]{64}$/);

      await t.http().post('/users/register')
        .send({ email: 'other@example.test', password: 'synthetic-password-1', confirmPassword: 'synthetic-password-1', invitationToken: invite.token })
        .expect(400);
      await t.http().get('/users/me').expect(401);

      const registered = await t.http().post('/users/register')
        .send({ email: 'invitee@example.test', password: 'synthetic-password-1', confirmPassword: 'synthetic-password-1', invitationToken: invite.token })
        .expect(201);
      expect(data(registered).user).toMatchObject({ role: 'nurse', organizationId: orgA });
      await t.http().get('/patients').set('Cookie', registered.headers['set-cookie']).expect(200);

      const reuse = await t.http().post('/users/register')
        .send({ email: 'invitee2@example.test', password: 'synthetic-password-1', confirmPassword: 'synthetic-password-1', invitationToken: invite.token });
      expect(reuse.status).toBe(400);
    });

    it('lets an existing pending user accept an invitation', async () => {
      const user = await t.createUser('later@example.test', 'pending', null);
      const invite = data(await t.http().post('/organization/invitations').set('Authorization', adminB.auth)
        .send({ email: 'later@example.test', role: 'receptionist' }).expect(201));
      const profile = data(await t.http().post('/users/accept-invitation').set('Authorization', user.auth)
        .send({ token: invite.token }).expect(200));
      expect(profile).toMatchObject({ role: 'receptionist', organizationId: orgB });
    });

    it('does not let an invitation move a member of another organization', async () => {
      const invite = data(await t.http().post('/organization/invitations').set('Authorization', adminB.auth)
        .send({ email: 'nurse-a@example.test', role: 'admin' }).expect(201));
      await t.http().post('/users/accept-invitation').set('Authorization', nurseA.auth)
        .send({ token: invite.token }).expect(400);
    });

    it('rejects expired invitations', async () => {
      const { Invitation } = await import('../../src/organizations/invitation.entity.js');
      const user = await t.createUser('expired@example.test', 'pending', null);
      const invite = data(await t.http().post('/organization/invitations').set('Authorization', adminA.auth)
        .send({ email: 'expired@example.test', role: 'nurse' }).expect(201));
      await t.dataSource.getRepository(Invitation).update({ id: invite.id }, { expiresAt: Date.now() - 1 });
      await t.http().post('/users/accept-invitation').set('Authorization', user.auth).send({ token: invite.token }).expect(400);
    });
  });
});
