import { Logger } from '@nestjs/common';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MailerService } from '../../src/users/mailer.service.js';
import { PASSWORD_RESET_MESSAGE, UsersService } from '../../src/users/users.service.js';
import { createTestApp, type TestApp } from '../helpers/test-app.js';
import { sql } from '../../src/database/database-kind.js';

type FakeMailer = { isConfigured: () => boolean; sendPasswordReset: ReturnType<typeof vi.fn> };

const KNOWN_PASSWORD = 'synthetic-password-1';

/** Same storage format as UsersService (salt:pbkdf2-sha512), so login works through the real code. */
function hashForTest(password: string): string {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex')}`;
}

async function setup(mailer: FakeMailer, env: Record<string, string> = {}) {
  const t = await createTestApp(env, (builder) => builder.overrideProvider(MailerService).useValue(mailer));
  await t.dataSource.query(
    sql(`INSERT INTO "user" ("email", "password", "role", "emailVerifiedAt") VALUES ('known@example.test', ?, 'pending', ?)`),
    [hashForTest(KNOWN_PASSWORD), Date.now()],
  );
  return t;
}

const forgot = (t: TestApp, email: string) => t.http().post('/users/forgot-password').send({ email });
const drain = (t: TestApp) => t.get<UsersService>(UsersService).waitForBackgroundTasks();

describe('Forgot password: no account enumeration', () => {
  let t: TestApp | undefined;

  afterEach(async () => {
    vi.restoreAllMocks();
    await t?.close();
    t = undefined;
  });

  it('returns identical responses for known and unknown accounts', async () => {
    const mailer = { isConfigured: () => true, sendPasswordReset: vi.fn().mockResolvedValue(undefined) };
    t = await setup(mailer, { NODE_ENV: 'production' });

    const known = await forgot(t, 'known@example.test');
    const unknown = await forgot(t, 'unknown@example.test');
    await drain(t);

    expect(known.status).toBe(200);
    expect(unknown.status).toBe(known.status);
    expect(unknown.body).toEqual(known.body);
    expect(known.body).toEqual({ success: true, data: { message: PASSWORD_RESET_MESSAGE } });
    expect(mailer.sendPasswordReset).toHaveBeenCalledTimes(1);
  });

  it('delivers a working single-use reset link to existing accounts', async () => {
    const mailer = { isConfigured: () => true, sendPasswordReset: vi.fn().mockResolvedValue(undefined) };
    t = await setup(mailer, { NODE_ENV: 'production' });

    await forgot(t, 'Known@Example.test').expect(200);
    await drain(t);
    expect(mailer.sendPasswordReset).toHaveBeenCalledWith('known@example.test', expect.stringContaining('/reset-password?token='));
    const token = new URL(mailer.sendPasswordReset.mock.calls[0][1] as string).searchParams.get('token');

    const body = { token, password: 'synthetic-password-2', confirmPassword: 'synthetic-password-2' };
    await t.http().post('/users/reset-password').send(body).expect(200);
    await t.http().post('/users/reset-password').send(body).expect(401);
    await t.http().post('/users/login').send({ email: 'known@example.test', password: 'synthetic-password-2' }).expect(200);
  });

  it('revokes every existing session when the password is reset', async () => {
    const mailer = { isConfigured: () => true, sendPasswordReset: vi.fn().mockResolvedValue(undefined) };
    t = await setup(mailer, { NODE_ENV: 'production' });

    const oldSession = await t.http().post('/users/login').send({ email: 'known@example.test', password: KNOWN_PASSWORD }).expect(200);
    const oldCookie = oldSession.headers['set-cookie'];
    await t.http().get('/users/me').set('Cookie', oldCookie).expect(200);

    await forgot(t, 'known@example.test').expect(200);
    await drain(t);
    const token = new URL(mailer.sendPasswordReset.mock.calls[0][1] as string).searchParams.get('token');
    await t.http().post('/users/reset-password')
      .send({ token, password: 'synthetic-password-3', confirmPassword: 'synthetic-password-3' }).expect(200);

    await t.http().get('/users/me').set('Cookie', oldCookie).expect(401);
    await t.http().post('/users/login').send({ email: 'known@example.test', password: KNOWN_PASSWORD }).expect(401);
    const fresh = await t.http().post('/users/login').send({ email: 'known@example.test', password: 'synthetic-password-3' }).expect(200);
    await t.http().get('/users/me').set('Cookie', fresh.headers['set-cookie']).expect(200);
  });

  it('hides SMTP failures from the client and logs them without the email address', async () => {
    const mailer = { isConfigured: () => true, sendPasswordReset: vi.fn().mockRejectedValue(Object.assign(new Error('smtp down'), { code: 'ECONNREFUSED' })) };
    t = await setup(mailer, { NODE_ENV: 'production' });
    const warnings: string[] = [];
    vi.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
      warnings.push(String(message));
    });

    const failing = await forgot(t, 'known@example.test');
    const unknown = await forgot(t, 'unknown@example.test');
    await drain(t);

    expect(failing.status).toBe(200);
    expect(failing.body).toEqual(unknown.body);
    expect(warnings.some((message) => message.includes('delivery failed') && message.includes('ECONNREFUSED'))).toBe(true);
    expect(warnings.join('\n')).not.toContain('known@example.test');

    const [user] = await t.dataSource.query(`SELECT "passwordResetTokenHash" FROM "user" WHERE "email" = 'known@example.test'`);
    expect(user.passwordResetTokenHash).toBeNull();
  });

  it('responds without waiting for account lookup or SMTP delivery', async () => {
    let release: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    const mailer = { isConfigured: () => true, sendPasswordReset: vi.fn().mockReturnValue(slow) };
    t = await setup(mailer, { NODE_ENV: 'production' });

    const started = Date.now();
    await forgot(t, 'known@example.test').expect(200);
    expect(Date.now() - started).toBeLessThan(1000);
    release();
    await drain(t);
  });

  it('silently applies the per-account email quota', async () => {
    const mailer = { isConfigured: () => true, sendPasswordReset: vi.fn().mockResolvedValue(undefined) };
    t = await setup(mailer, { NODE_ENV: 'production', RATE_LIMIT_FORGOT_PASSWORD_ACCOUNT: '2/3600' });

    const responses = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      responses.push(await forgot(t, 'known@example.test'));
      await drain(t);
    }
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200]);
    expect(new Set(responses.map((response) => JSON.stringify(response.body))).size).toBe(1);
    expect(mailer.sendPasswordReset).toHaveBeenCalledTimes(2);
  });

  it('fails the same way for every address when email delivery is not configured in production', async () => {
    const mailer = { isConfigured: () => false, sendPasswordReset: vi.fn() };
    t = await setup(mailer, { NODE_ENV: 'production' });

    const known = await forgot(t, 'known@example.test');
    const unknown = await forgot(t, 'unknown@example.test');
    expect(known.status).toBe(503);
    expect(unknown.status).toBe(503);
    expect(unknown.body.message).toBe(known.body.message);
  });

  it('only exposes development reset links when NODE_ENV is development or test', async () => {
    const mailer = { isConfigured: () => false, sendPasswordReset: vi.fn() };
    t = await setup(mailer, { NODE_ENV: 'test' });
    const known = await forgot(t, 'known@example.test');
    const unknown = await forgot(t, 'unknown@example.test');
    expect(Object.keys(known.body.data).sort()).toEqual(Object.keys(unknown.body.data).sort());
    expect(known.body.data.developmentResetUrl).toContain('/reset-password?token=');
    await drain(t);
  });
});
