/**
 * Runs before every test file, before any app module loads. Entity column
 * types depend on which database is used (see src/database/database-kind.ts),
 * so the choice has to be made here, not when a test app is created.
 *
 * TEST_DATABASE_URL set   → PostgreSQL (each test app gets its own schema)
 * TEST_DATABASE_URL unset → in-memory SQLite, even if backend/.env sets DATABASE_URL
 */
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
