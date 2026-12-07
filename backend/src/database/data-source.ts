import 'dotenv/config';
import { DataSource, type DataSourceOptions } from 'typeorm';
import { AuditLog } from '../audit/audit-log.entity.js';
import { Department } from '../departments/department.entity.js';
import { Doctor } from '../doctors/doctor.entity.js';
import { Document } from '../documents/document.entity.js';
import { FileDeletion } from '../documents/file-deletion.entity.js';
import { Invitation } from '../organizations/invitation.entity.js';
import { Organization } from '../organizations/organization.entity.js';
import { Patient } from '../patients/patient.entity.js';
import { RateLimitBucket } from '../rate-limit/rate-limit-bucket.entity.js';
import { User } from '../users/user.entity.js';
import { Visit } from '../visits/visit.entity.js';
import { Baseline1764800000000 } from './migrations/1764800000000-Baseline.js';
import { TenancyAuditUploads1764800000001 } from './migrations/1764800000001-TenancyAuditUploads.js';
import { EmailVerificationSessions1764800000002 } from './migrations/1764800000002-EmailVerificationSessions.js';
import { ArchitectureCleanup1764800000003 } from './migrations/1764800000003-ArchitectureCleanup.js';
import { Departments1764800000004 } from './migrations/1764800000004-Departments.js';
import { PostgresBaseline1765000000000 } from './migrations/postgres/1765000000000-PostgresBaseline.js';
import { PostgresDepartments1765000000001 } from './migrations/postgres/1765000000001-Departments.js';
import { databaseKind } from './database-kind.js';

export const ENTITIES = [
  Organization,
  Department,
  Invitation,
  User,
  Patient,
  Doctor,
  Visit,
  Document,
  FileDeletion,
  AuditLog,
  RateLimitBucket,
];

/** SQLite migrations (local development). */
export const SQLITE_MIGRATIONS = [Baseline1764800000000, TenancyAuditUploads1764800000001, EmailVerificationSessions1764800000002, ArchitectureCleanup1764800000003, Departments1764800000004];

/**
 * PostgreSQL migrations (staging and production). PostgreSQL starts from a
 * baseline of the current schema, so every future schema change needs a
 * migration in both lists.
 */
export const POSTGRES_MIGRATIONS = [PostgresBaseline1765000000000, PostgresDepartments1765000000001];

/**
 * Schema changes are applied only through migrations (`synchronize` is off).
 * Pending migrations run automatically at startup unless DB_MIGRATIONS_RUN=false,
 * in which case run `npm run migration:run` as an explicit deployment step.
 *
 * DATABASE_URL set   → PostgreSQL (DATABASE_SSL=true to require TLS)
 * DATABASE_URL unset → SQLite file at DATABASE_PATH (default medical-records.db)
 */
export function buildDataSourceOptions(): DataSourceOptions {
  const common = {
    entities: ENTITIES,
    migrationsTransactionMode: 'all' as const,
    migrationsRun: process.env.DB_MIGRATIONS_RUN !== 'false',
    synchronize: false,
    logging: false,
  };
  if (databaseKind() === 'postgres') {
    return {
      ...common,
      type: 'postgres',
      url: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_SSL === 'true'
        ? { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' }
        : undefined,
      migrations: POSTGRES_MIGRATIONS,
    };
  }
  return {
    ...common,
    type: 'better-sqlite3',
    database: process.env.DATABASE_PATH || 'medical-records.db',
    migrations: SQLITE_MIGRATIONS,
  };
}

/** Used by the TypeORM CLI (`npm run migration:run`). */
export default new DataSource(buildDataSourceOptions());
