import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RateLimitService } from '../../src/rate-limit/rate-limit.service.js';
import { createTestApp, type TestApp } from '../helpers/test-app.js';

describe('Rate limiting', () => {
  let t: TestApp;
  let now = Date.now();

  beforeAll(async () => {
    t = await createTestApp({
      TRUST_PROXY: 'loopback',
      RATE_LIMIT_LOGIN_IP: '6/60',
      RATE_LIMIT_LOGIN_IP_ACCOUNT: '3/60',
      RATE_LIMIT_REGISTER_IP: '2/60',
      RATE_LIMIT_FORGOT_PASSWORD_IP: '2/60',
      RATE_LIMIT_RESET_PASSWORD_IP: '2/60',
    });
    t.get<RateLimitService>(RateLimitService).clock = () => now;
  });

  afterAll(async () => {
    await t.close();
  });

  const login = (email: string, ip: string) =>
    t.http().post('/users/login').set('X-Forwarded-For', ip).send({ email, password: 'wrong-password' });

  it('allows requests under the limit, then returns 429 with Retry-After', async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect((await login('victim@example.test', '203.0.113.10')).status).toBe(401);
    }
    const limited = await login('victim@example.test', '203.0.113.10');
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(limited.body.message).toBe('Too many requests. Please try again later.');
  });

  it('does not let an attacker lock the victim out from a different IP', async () => {
    expect((await login('victim@example.test', '198.51.100.20')).status).toBe(401);
  });

  it('applies a per-IP limit across accounts', async () => {
    const ip = '203.0.113.11';
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 7; attempt += 1) {
      statuses.push((await login(`user${attempt}@example.test`, ip)).status);
    }
    expect(statuses.slice(0, 6)).toEqual([401, 401, 401, 401, 401, 401]);
    expect(statuses[6]).toBe(429);
  });

  it('resets after the window expires', async () => {
    expect((await login('victim@example.test', '203.0.113.10')).status).toBe(429);
    now += 61_000;
    expect((await login('victim@example.test', '203.0.113.10')).status).toBe(401);
  });

  it('limits registration, forgot-password and reset-password per IP', async () => {
    const ip = '203.0.113.12';
    const register = (n: number) => t.http().post('/users/register').set('X-Forwarded-For', ip)
      .send({ email: `rl${n}@example.test`, password: 'synthetic-password-1', confirmPassword: 'synthetic-password-1' });
    expect((await register(1)).status).toBe(202);
    expect((await register(2)).status).toBe(202);
    expect((await register(3)).status).toBe(429);

    const forgot = () => t.http().post('/users/forgot-password').set('X-Forwarded-For', ip).send({ email: 'rl1@example.test' });
    expect((await forgot()).status).toBe(200);
    expect((await forgot()).status).toBe(200);
    expect((await forgot()).status).toBe(429);

    const reset = () => t.http().post('/users/reset-password').set('X-Forwarded-For', ip)
      .send({ token: 'a'.repeat(64), password: 'synthetic-password-2', confirmPassword: 'synthetic-password-2' });
    expect((await reset()).status).toBe(401);
    expect((await reset()).status).toBe(401);
    expect((await reset()).status).toBe(429);
  });

  it('stores only hashed keys, never raw IPs or emails', async () => {
    const rows: Array<{ key: string }> = await t.dataSource.query(`SELECT "key" FROM "rate_limit_bucket"`);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.key).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('counts atomically in the shared database store', async () => {
    const service = t.get<RateLimitService>(RateLimitService);
    const limit = { limit: 5, windowSeconds: 60 };
    const results = await Promise.all(Array.from({ length: 8 }, () => service.hit('unit:concurrent', limit)));
    expect(results.filter((result) => result.allowed)).toHaveLength(5);
  });
});
