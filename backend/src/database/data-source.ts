import 'dotenv/config';
import { DataSource, type DataSourceOptions } from 'typeorm';
import { AuditLog } from '../audit/audit-log.entity.js';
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

export const ENTITIES = [
  Organization,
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

export const MIGRATIONS = [Baseline1764800000000, TenancyAuditUploads1764800000001, EmailVerificationSessions1764800000002, ArchitectureCleanup1764800000003];

/**
 * Schema changes are applied only through migrations (`synchronize` is off).
 * Pending migrations run automatically at startup unless DB_MIGRATIONS_RUN=false,
 * in which case run `npm run migration:run` as an explicit deployment step.
 */
export function buildDataSourceOptions(): DataSourceOptions {
  return {
    type: 'better-sqlite3',
    database: process.env.DATABASE_PATH || 'medical-records.db',
    entities: ENTITIES,
    migrations: MIGRATIONS,
    migrationsTransactionMode: 'all',
    migrationsRun: process.env.DB_MIGRATIONS_RUN !== 'false',
    synchronize: false,
    logging: false,
  };
}

/** Used by the TypeORM CLI (`npm run migration:run`). */
export default new DataSource(buildDataSourceOptions());
