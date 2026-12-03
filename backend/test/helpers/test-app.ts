/**
 * Boots the real AppModule against a fresh in-memory SQLite database (with
 * the real migrations) and a temporary upload directory. All data is synthetic.
 */
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import type { DataSource } from 'typeorm';

export const TEST_JWT_SECRET = 'synthetic-test-secret-'.padEnd(64, 'x');

const BASE_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  JWT_SECRET: TEST_JWT_SECRET,
  DATABASE_PATH: ':memory:',
  DB_MIGRATIONS_RUN: 'true',
  MALWARE_SCANNER: 'none',
  FILE_CLEANUP_INTERVAL_MS: '0',
  FRONTEND_URL: 'http://localhost:5173',
  // Empty values stop dotenv from loading real SMTP settings from backend/.env.
  SMTP_HOST: '',
  SMTP_PORT: '',
  SMTP_SECURE: '',
  SMTP_USER: '',
  SMTP_PASS: '',
  SMTP_FROM: '',
  TRUST_PROXY: '',
  CLAMAV_HOST: '',
  CLAMAV_PORT: '',
};

const RATE_LIMIT_KEYS = Object.keys(process.env).filter((key) => key.startsWith('RATE_LIMIT_'));

export type TestApp = {
  app: INestApplication;
  http: () => ReturnType<typeof request>;
  dataSource: DataSource;
  uploadRoot: string;
  get<T>(token: unknown): T;
  createOrganization(name: string): Promise<number>;
  createUser(email: string, role: string, organizationId: number | null): Promise<{ id: number; token: string; auth: string }>;
  close(): Promise<void>;
};

export async function createTestApp(
  env: Record<string, string | undefined> = {},
  configure?: (builder: TestingModuleBuilder) => TestingModuleBuilder,
): Promise<TestApp> {
  const uploadRoot = await mkdtemp(join(tmpdir(), 'careledger-test-'));
  for (const key of RATE_LIMIT_KEYS) delete process.env[key];
  for (const [key, value] of Object.entries({ ...BASE_ENV, UPLOAD_ROOT: uploadRoot, ...env })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  const { AppModule } = await import('../../src/app.module.js');
  const { configureApp } = await import('../../src/app.setup.js');
  const { Organization } = await import('../../src/organizations/organization.entity.js');
  const { User } = await import('../../src/users/user.entity.js');
  const { getDataSourceToken } = await import('@nestjs/typeorm');

  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (configure) builder = configure(builder);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  // Listen once on a local ephemeral port. If supertest is given a server that
  // isn't listening, it opens and closes its own listener per request, and
  // parallel requests (Promise.all) can then fail with ECONNRESET on Linux.
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const dataSource = app.get<DataSource>(getDataSourceToken());
  const jwt = app.get(JwtService);

  return {
    app,
    http: () => request(baseUrl),
    dataSource,
    uploadRoot,
    get: <T>(token: unknown) => app.get(token as never) as T,
    async createOrganization(name: string) {
      const saved = await dataSource.getRepository(Organization).save({ name });
      return saved.id;
    },
    async createUser(email: string, role: string, organizationId: number | null) {
      const saved = await dataSource.getRepository(User).save({
        email,
        password: 'not-a-real-hash:unused',
        role,
        organizationId,
        emailVerifiedAt: Date.now(),
      });
      const token = await jwt.signAsync({ sub: saved.id, email });
      return { id: saved.id, token, auth: `Bearer ${token}` };
    },
    async close() {
      await app.close();
      await rm(uploadRoot, { recursive: true, force: true });
    },
  };
}

/** Unwraps the `{ success, data }` envelope. */
export function data<T = any>(response: { body: unknown }): T {
  return (response.body as { data: T }).data;
}

/** Minimal, synthetic, well-formed files for upload tests. */
export const fixtures = {
  pdf: Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1'),
  png: Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from([0x00, 0x00, 0x00, 0x0d]),
    Buffer.from('IHDR', 'latin1'),
    Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]),
    Buffer.from([0x90, 0x77, 0x53, 0xde]),
    Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]),
  ]),
  jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]),
};

/**
 * Registers through the public API, then confirms the email through the real
 * /users/verify-email endpoint using a token planted in the database (so it
 * works whether or not the environment exposes development links).
 */
export async function registerVerified(t: TestApp, email: string, password: string): Promise<void> {
  const { createHash, randomBytes } = await import('node:crypto');
  const { UsersService } = await import('../../src/users/users.service.js');
  await t.http().post('/users/register').send({ email, password, confirmPassword: password }).expect(202);
  await t.get<InstanceType<typeof UsersService>>(UsersService).waitForBackgroundTasks();
  const token = randomBytes(32).toString('hex');
  await t.dataSource.query(
    `UPDATE "user" SET "emailVerificationTokenHash" = ?, "emailVerificationExpiresAt" = ? WHERE "email" = ?`,
    [createHash('sha256').update(token).digest('hex'), Date.now() + 60_000, email.trim().toLowerCase()],
  );
  await t.http().post('/users/verify-email').send({ token }).expect(200);
}
