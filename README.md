# Careledger

Careledger is a medical-records MVP for keeping track of patients, doctors, visits, and documents. It has a React + Vite frontend and a NestJS API that stores data in SQLite for local development or PostgreSQL for staging and production.

```
.
├── backend/    NestJS API (TypeORM + better-sqlite3), port 3000
├── frontend/   React 19 + Vite single-page app, port 5173
└── docs/       Product vision, roadmap, and architecture guide
```

**Project docs:**
- [docs/VISION.md](docs/VISION.md): the end goal (an AI-assisted intake → review → record workflow)
- [docs/ROADMAP.md](docs/ROADMAP.md): what's built, known issues, and what to build next
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the current code works and where to change it

## Features

- **Organizations and roles:** every record belongs to one organization (a hospital or clinic). Staff are `admin`, `doctor`, `nurse`, `receptionist`, `records` (medical records staff), or `intake` (intake inbox only). Anything a role isn't explicitly granted is denied. New accounts have no access until an admin invites them. Receptionists and intake staff can't see or edit clinical fields (diagnoses, notes, allergies, document summaries); records staff can read them but not change them.
- **Accounts:** sign up with email verification (or an invitation), log in, and log out. Sessions are JWTs that expire after 1 hour, sent as an HTTP-only `careledger_session` cookie or as an `Authorization: Bearer` header. A password reset signs the account out everywhere. Login, registration, and password-reset endpoints are rate-limited.
- **Audit trail:** record views, changes, uploads, downloads, and deletions are written to an append-only audit log.
- **Records:** create, read, update, and delete patients, doctors, visits, and documents.
- **Intake inbox:** upload PDFs and images, which are checked by file contents and malware-scanned, then match them to a patient before saving them to records.
- **Password recovery:** one-time reset links sent by email, or shown in the UI during local development.

## Prerequisites

- Node.js 20 or later, with npm
- No database server needed for local development: SQLite runs as a file at `backend/medical-records.db`. Set `DATABASE_URL` to use PostgreSQL instead. Schema changes are applied by migrations, which run automatically on startup.

## Getting started

### 1. Install dependencies

Each project has its own dependencies:

```powershell
cd backend
npm install
cd ..\frontend
npm install
```

> On Windows PowerShell, if script execution blocks `npm`, use `npm.cmd` instead.

### 2. Configure the backend

Create `backend/.env`:

```dotenv
NODE_ENV=development
FRONTEND_URL=http://localhost:5173
JWT_SECRET=<at-least-32-random-characters>

# Optional: needed only to email password-reset links
SMTP_HOST=
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
SMTP_FROM=
```

Generate a secret with:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

The backend won't start if `JWT_SECRET` is missing or shorter than 32 characters. `.env` is gitignored, so don't commit it.

| Variable | Required | Description |
| --- | --- | --- |
| `JWT_SECRET` | Yes | Signing key for session tokens (32+ characters) |
| `NODE_ENV` | Recommended | `development` shows reset and sign-up confirmation links in the UI. `production` turns on secure cookies, requires SMTP for sign-up and password resets, and requires a malware scanner for uploads |
| `FRONTEND_URL` | Recommended | Base URL used in reset links (default `http://localhost:5173`) |
| `PORT` | No | API port (default `3000`) |
| `DATABASE_URL` | No | PostgreSQL connection string, e.g. `postgres://user:pass@host:5432/careledger`. When set, PostgreSQL is used instead of SQLite (use it for staging and production) |
| `DATABASE_SSL` | No | `true` to connect to PostgreSQL over TLS (verifies the certificate unless `DATABASE_SSL_REJECT_UNAUTHORIZED=false`) |
| `DATABASE_PATH` | No | SQLite file when `DATABASE_URL` is not set (default `medical-records.db`) |
| `DB_MIGRATIONS_RUN` | No | Set to `false` to stop migrations running at startup; then run `npm run migration:run` as a deployment step |
| `UPLOAD_ROOT` | No | Upload directory (default `backend/uploads`). It holds `quarantine/` and `intake/` |
| `MALWARE_SCANNER` | Production | `clamav` or `none` (default). With `none`, uploads are refused when `NODE_ENV=production` |
| `CLAMAV_HOST`, `CLAMAV_PORT`, `CLAMAV_TIMEOUT_MS` | With ClamAV | clamd address (default `127.0.0.1:3310`) and timeout (default 30000 ms) |
| `TRUST_PROXY` | Behind a proxy | Express `trust proxy` value (e.g. `1` or `loopback`) so rate limits see real client IPs. Leave unset when not behind a proxy you control |
| `RATE_LIMIT_<POLICY>_<SCOPE>` | No | Override limits as `count/seconds`, e.g. `RATE_LIMIT_LOGIN_IP=100/900`. See `src/rate-limit/rate-limit.service.ts` |
| `INVITATION_TTL_HOURS` | No | Invitation lifetime (default 72) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | No | Mail settings for password-reset email. `SMTP_PORT` defaults to 587; port 465 implies TLS. |

### 3. Run it

Start each project in its own terminal:

```powershell
# Terminal 1
cd backend
npm run start:dev
```

```powershell
# Terminal 2
cd frontend
npm run dev
```

The Vite dev server proxies `/api/*` to the backend at `http://localhost:3000`, removing the `/api` prefix along the way.

### 4. Give yourself access

New accounts can't see any records until they belong to an organization. Build the backend once (`npm run build` in `backend/`), then do **one** of the following:

- **Fresh install:** create an organization and an admin invitation:
  ```powershell
  cd backend
  npm run cli -- create-organization --name "My Clinic" --admin-email you@clinic.com
  ```
  Open the printed link, register with that email, and you're the admin (invited sign-ups don't need email confirmation). Invite colleagues from **Settings → Team**.
- **Upgrading an existing database:** the migration puts all existing records in a "Default organization" (id 1) and sets every existing account to `pending`. Nobody is promoted automatically. Existing accounts are treated as email-verified. Grant yourself admin:
  ```powershell
  npm run cli -- assign-user --email you@clinic.com --organization-id 1 --role admin
  ```

**Back up `medical-records.db` and `uploads/` before the first start on this version.** The migration rebuilds tables. It runs in one transaction and checks foreign keys before committing.

## Scripts

| Location | Command | Purpose |
| --- | --- | --- |
| `backend/` | `npm run start:dev` | Start the API in watch mode |
| `backend/` | `npm run build` / `npm run start:prod` | Compile to `dist/` and run the compiled API |
| `backend/` | `npm test` | Run unit tests (Vitest) |
| `backend/` | `npm run test:e2e` | Run end-to-end tests |
| `backend/` | `TEST_DATABASE_URL=postgres://… npm test` | Run the backend tests against PostgreSQL (each test app gets its own schema) |
| `backend/` | `npm run lint` | Run oxlint |
| `backend/` | `npm run migration:run` / `migration:show` / `migration:revert` | Manage database migrations (after `npm run build`) |
| `backend/` | `npm run cli -- <command>` | Operator commands: `create-organization`, `assign-user`, `backup [--out <dir>]` (after `npm run build`). In PowerShell, use `node dist/cli.js <command> ...` |
| `frontend/` | `npm run dev` | Start the Vite dev server |
| `frontend/` | `npm run build` | Type-check and build for production |
| `frontend/` | `npm run lint` | Run oxlint |
| `frontend/` | `npm test` | Run frontend tests (Vitest + Testing Library) |

## API overview

Every route requires authentication unless it is marked public, and every authenticated route must declare the permission it needs. Routes that don't are denied. Records from another organization return `404`. The permission matrix is in [backend/src/auth/roles.ts](backend/src/auth/roles.ts).

| Resource | Routes |
| --- | --- |
| Users | `POST /users/register`, `POST /users/verify-email`, `POST /users/login`, `POST /users/logout`, `POST /users/forgot-password`, `POST /users/reset-password` (all public); `GET /users/me`, `POST /users/accept-invitation`, `POST /users/change-password` |
| Organization (admin) | `POST /organization/invitations`, `GET /organization/members`, `PATCH /organization/members/:id/role` |
| Audit (admin) | `GET /audit-logs` (read-only) |
| Patients | `GET/POST /patients`, `GET/PATCH/DELETE /patients/:id` |
| Doctors | `GET/POST /doctors`, `GET/PATCH/DELETE /doctors/:id` |
| Departments | `GET/POST /departments`, `PATCH/DELETE /departments/:id` (changes: admins only; delete refused while doctors are assigned) |
| Visits | `GET/POST /visits`, `GET /visits/patient/:patientId`, `GET/PATCH/DELETE /visits/:id` |
| Documents | `GET/POST /documents`, `GET /documents/patient/:patientId`, `GET/PATCH/DELETE /documents/:id`, `GET /documents/:id/file`, `POST /documents/intake` |

Requests are validated with `class-validator`, and fields that aren't on the DTO are rejected.

List routes (`GET /patients`, `/doctors`, `/visits`, `/documents`) accept `search`, `limit` (1–500, default 100), `offset`, and `sort` (`newest`, `oldest`, `name`); documents also accept `status`, visits `date` (`YYYY-MM-DD`), doctors `departmentId` (an id, or `none`), and patients `departmentId` (patients with a visit to a doctor in that department). The response body is an array and the total count is in the `X-Total-Count` header. Unknown query parameters return `400`.

CI (GitHub Actions, `.github/workflows/ci.yml`) runs lint, type checks, tests, and builds for both projects on pushes to `master` and on pull requests.

## Intake inbox

`POST /documents/intake` accepts up to **10 files per request, 15 MB each**, as multipart field `files`. Only PDF, JPG, JPEG, and PNG files are accepted.

- Uploads land in `uploads/quarantine/` under random names. The **file contents** are checked against PDF/PNG/JPEG signatures, including end markers, and must match the extension and declared MIME type. Then the file is malware-scanned. Only then is it moved to `uploads/intake/` under a new server-generated name. If any file in a batch fails, the whole batch is rejected and its files are deleted.
- If the scanner is unreachable, uploads are rejected (fail closed). Files accepted with `MALWARE_SCANNER=none` are labeled `not_scanned`, and can't be downloaded in production.
- Downloads are sent as attachments with `nosniff`, a sandbox CSP, and `no-store`.
- Deleting a document removes its file. If the file can't be removed straight away, a retry entry is kept in the database and a background sweeper retries it.
- Both upload folders are gitignored. Back up `uploads/intake/` along with `medical-records.db`.
- A new upload has to be matched to a patient before it can be saved to records. No OCR or AI classification is done yet.

## Sign-up

- **With an invitation** (link from an admin, or the CLI): the account is created, verified, and joins the organization immediately.
- **Without an invitation:** `register` always returns the same `202` "check your email" response, whether or not the address is already registered, so it can't be used to discover accounts. The owner of the address gets either a 24-hour, single-use confirmation link, or, if an account already exists, a "you already have an account" email (that account is never changed). Signing in is blocked until the email is confirmed, and the account then waits for an invitation. Signing up again with an unconfirmed address sends a new link and replaces the unconfirmed password. At most 3 sign-up emails per address per hour.
- When `NODE_ENV` is `development` or `test`, the API also returns the confirmation link and the UI shows it.

## Password recovery

- `forgot-password` always returns the same `200` response, whether or not the account exists and whether or not email delivery works. The account lookup and the email are sent after the response. Delivery errors are logged server-side by user ID only.
- The link is single-use and expires after **15 minutes**. Each account gets at most 3 reset emails per hour; extra requests are dropped silently.
- Resetting the password signs the account out of every existing session.
- If SMTP is configured, the link is sent by email. When `NODE_ENV` is `development` or `test`, the API also returns the link and the UI shows it.
- If `NODE_ENV` is anything else (including unset or `production`), SMTP must be configured.

## Backups

`npm run cli -- backup` (or `node dist/cli.js backup --out <dir>`) writes a consistent snapshot of the database (safe while the app is running) and a copy of `uploads/intake/` to `backend/backups/<timestamp>/`, which is gitignored. **The backup holds patient data unencrypted.** Move it to encrypted storage, restrict access, and test restoring it. To restore, stop the app and put `medical-records.db` and `uploads/intake/` back in place. With PostgreSQL the command copies only the uploads; back up the database with `pg_dump` or your provider's snapshots.

## Notes and limitations

- **MVP only.** The controls above are not a compliance certification. Don't use it with real patient data without a proper security, legal, and compliance review (for example HIPAA or GDPR). Uploaded files, backups, and the SQLite database are stored unencrypted on local disk; use an encrypted disk or volume, and an encrypted PostgreSQL service in production.
- Rate limits and audit entries are stored in the database. With SQLite, multiple app instances must share one database file on one host. Use PostgreSQL (`DATABASE_URL`) to run several instances. Uploaded files are still stored on local disk, so instances also need shared storage.
