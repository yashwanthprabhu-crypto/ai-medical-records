/**
 * Operator commands (run after `npm run build`):
 *
 *   npm run cli -- create-organization --name "St. Example Clinic" --admin-email admin@example.org
 *       Creates an organization and prints a single-use admin invitation token.
 *
 *   npm run cli -- assign-user --email user@example.org --organization-id 1 --role admin
 *       Assigns an existing account to an organization with a role. Use this
 *       after the tenancy migration to grant access to pre-existing accounts.
 *
 *   npm run cli -- backup [--out <directory>]
 *       Takes a consistent online snapshot of the SQLite database plus a copy
 *       of uploads/intake into <directory> (default backups/<timestamp>).
 *       The backup contains patient data and is NOT encrypted: move it to
 *       encrypted storage and restrict who can read it.
 *
 * create-organization and assign-user write an audit entry with source "cli".
 */
import 'dotenv/config';
import { createHash, randomBytes } from 'node:crypto';
import { cp, mkdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import dataSource from './database/data-source.js';
import { ASSIGNABLE_ROLES } from './auth/roles.js';
import { databaseKind, sql } from './database/database-kind.js';

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function required(name: string): string {
  const value = argument(name);
  if (!value) {
    console.error(`Missing --${name}`);
    process.exit(1);
  }
  return value;
}

async function createOrganization() {
  const name = required('name').trim();
  const adminEmail = required('admin-email').trim().toLowerCase();
  const token = randomBytes(32).toString('hex');
  const hours = Number(process.env.INVITATION_TTL_HOURS) > 0 ? Number(process.env.INVITATION_TTL_HOURS) : 72;

  await dataSource.transaction(async (manager) => {
    const inserted: Array<{ id: number }> = await manager.query(
      sql(`INSERT INTO "organization" ("name") VALUES (?) RETURNING "id"`),
      [name],
    );
    const organizationId = inserted[0].id;
    const invitation: Array<{ id: number }> = await manager.query(
      sql(`INSERT INTO "invitation" ("organizationId", "email", "role", "tokenHash", "expiresAt") VALUES (?, ?, 'admin', ?, ?) RETURNING "id"`),
      [organizationId, adminEmail, createHash('sha256').update(token).digest('hex'), Date.now() + hours * 3600 * 1000],
    );
    await manager.query(
      sql(`INSERT INTO "audit_log" ("occurredAt", "organizationId", "action", "resourceType", "resourceId", "outcome", "metadata") VALUES (?, ?, 'invitation.create', 'invitation', ?, 'success', ?)`),
      [new Date().toISOString(), organizationId, String(invitation[0].id), JSON.stringify({ source: 'cli', role: 'admin' })],
    );
    console.log(`Created organization ${organizationId} (${name}).`);
  });

  const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
  console.log(`Admin invitation for ${adminEmail} (expires in ${hours}h, single use):`);
  console.log(`  ${frontendUrl}/?invite=${token}`);
  console.log('Share it privately. Only its hash is stored, so it cannot be shown again.');
}

async function assignUser() {
  const email = required('email').trim().toLowerCase();
  const organizationId = Number(required('organization-id'));
  const role = required('role');
  if (!(ASSIGNABLE_ROLES as readonly string[]).includes(role)) {
    console.error(`Role must be one of: ${ASSIGNABLE_ROLES.join(', ')}`);
    process.exit(1);
  }
  const organizations: unknown[] = await dataSource.query(sql(`SELECT "id" FROM "organization" WHERE "id" = ?`), [organizationId]);
  if (organizations.length === 0) {
    console.error(`Organization ${organizationId} does not exist`);
    process.exit(1);
  }
  const users: Array<{ id: number; role: string; organizationId: number | null }> = await dataSource.query(
    sql(`SELECT "id", "role", "organizationId" FROM "user" WHERE "email" = ?`),
    [email],
  );
  if (users.length === 0) {
    console.error('No account with that email. Ask the person to register first.');
    process.exit(1);
  }
  const user = users[0];
  if (user.organizationId !== null && user.organizationId !== organizationId) {
    console.error(`That account belongs to organization ${user.organizationId}. Refusing to move it.`);
    process.exit(1);
  }
  await dataSource.transaction(async (manager) => {
    await manager.query(sql(`UPDATE "user" SET "organizationId" = ?, "role" = ? WHERE "id" = ?`), [organizationId, role, user.id]);
    await manager.query(
      sql(`INSERT INTO "audit_log" ("occurredAt", "organizationId", "action", "resourceType", "resourceId", "outcome", "metadata") VALUES (?, ?, 'user.role_change', 'user', ?, 'success', ?)`),
      [new Date().toISOString(), organizationId, String(user.id), JSON.stringify({ source: 'cli', role, previousRole: user.role })],
    );
  });
  console.log(`User ${user.id} is now ${role} in organization ${organizationId}.`);
}

async function backup() {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = resolve(argument('out') ?? join('backups', timestamp));
  await mkdir(target, { recursive: true });

  let databaseFile: string | null = null;
  if (databaseKind() === 'sqlite') {
    // better-sqlite3's online backup API gives a consistent copy even while the app is running.
    const driver = dataSource.driver as unknown as { databaseConnection: { backup(destination: string): Promise<unknown> } };
    databaseFile = join(target, 'medical-records.db');
    await driver.databaseConnection.backup(databaseFile);
  }

  const uploadRoot = resolve(process.env.UPLOAD_ROOT || join(process.cwd(), 'uploads'));
  const intake = join(uploadRoot, 'intake');
  let copiedUploads = false;
  try {
    if ((await stat(intake)).isDirectory()) {
      await cp(intake, join(target, 'uploads', 'intake'), { recursive: true, errorOnExist: true, verbatimSymlinks: true });
      copiedUploads = true;
    }
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
  }

  console.log(`Backup written to ${target}`);
  console.log(databaseFile
    ? `  database: ${databaseFile}`
    : '  database: not included. Back up PostgreSQL with pg_dump or managed snapshots; this command does not.');
  console.log(copiedUploads ? `  uploads:  ${join(target, 'uploads', 'intake')}` : '  uploads:  none found');
  console.log('This backup contains patient data and is not encrypted. Store it on encrypted media with restricted access.');
}

async function main() {
  const command = process.argv[2];
  await dataSource.initialize();
  try {
    if (command === 'create-organization') await createOrganization();
    else if (command === 'assign-user') await assignUser();
    else if (command === 'backup') await backup();
    else {
      console.error('Usage: cli <create-organization|assign-user|backup> [options]. See src/cli.ts.');
      process.exitCode = 1;
    }
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
