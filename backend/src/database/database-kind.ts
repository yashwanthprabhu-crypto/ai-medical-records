/**
 * Careledger runs on SQLite for local development and on PostgreSQL for
 * staging and production. Setting DATABASE_URL selects PostgreSQL.
 *
 * Entity column types are chosen when the entity modules load, so this file
 * loads `.env` itself to make sure DATABASE_URL is known by then.
 */
import 'dotenv/config';
import type { ColumnOptions, ColumnType, ValueTransformer } from 'typeorm';

export type DatabaseKind = 'sqlite' | 'postgres';

export function databaseKind(): DatabaseKind {
  return process.env.DATABASE_URL ? 'postgres' : 'sqlite';
}

/** The pg driver returns bigint columns as strings; turn them back into numbers. */
const bigintAsNumber: ValueTransformer = {
  to: (value: unknown) => value,
  from: (value: unknown) => (value === null || value === undefined ? value : Number(value)),
};

/**
 * A millisecond epoch timestamp (`Date.now()`). SQLite integers are already
 * 64-bit; PostgreSQL `integer` is 32-bit and would overflow, so it uses bigint.
 */
export function epochMsColumn(options: Pick<ColumnOptions, 'nullable' | 'default'> = {}): ColumnOptions {
  return { type: databaseKind() === 'postgres' ? 'bigint' : 'integer', transformer: bigintAsNumber, ...options };
}

/** A point in time stored as a date-time column. */
export function timestampColumnType(): ColumnType {
  return databaseKind() === 'postgres' ? 'timestamptz' : 'datetime';
}

/**
 * Raw SQL in this codebase is written with `?` placeholders (SQLite style).
 * PostgreSQL wants `$1, $2, …`. Only use this on SQL that has no literal `?`.
 */
export function sql(text: string): string {
  if (databaseKind() === 'sqlite') return text;
  let index = 0;
  return text.replace(/\?/g, () => `$${++index}`);
}
