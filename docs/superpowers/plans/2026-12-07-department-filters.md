# Department Filters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Organization-managed departments, assigned to doctors, with department filters on the Doctors and Patients lists.

**Architecture:** New `departments` Nest module (entity, service, controller) scoped by organization like every other record. `Doctor` gets a nullable `departmentId`. List DTOs gain `departmentId`; patients are filtered with an `EXISTS` subquery over visits → doctors. The React list page gets a department dropdown bound to `?department=`, the doctor form a department select, and Settings a Departments admin section.

**Tech Stack:** NestJS 11, TypeORM (better-sqlite3 + PostgreSQL), class-validator, Vitest + supertest; React 19, react-router, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-07-department-filters-design.md`

## Global Constraints

- Every schema change needs a migration in BOTH `SQLITE_MIGRATIONS` and `POSTGRES_MIGRATIONS` (`backend/src/database/data-source.ts`).
- Department name: trimmed, 1–100 characters; unique per organization on `normalizedName = lower(trim(name))`.
- Department routes: GET needs `doctor:read`; POST/PATCH/DELETE need `organization:manage`.
- Another organization's department id: `404` on `/departments/:id`, `400` when assigned to a doctor, empty list when used as a filter.
- Delete with assigned doctors: `409`, message `Reassign this department's doctors before deleting it`.
- Dropdown counts are organization-wide and ignore the search text.
- All test data is synthetic (`@example.test`).
- Builds on branch `fix/patient-mrn-form` (type-based ID conversion in `frontend/src/lib/records.ts`).

## Review Focus

1. Duplicate names differing only by case/spaces (" cardiology ") must 409 on create AND on rename → Task 2 test.
2. `departmentId=abc` / `departmentId=0` / `departmentId=-1` on list routes must 400, not 500 → Task 3 test.
3. A patient with three visits in the same department must appear once, and `X-Total-Count` must count patients not visits → Task 3 test.
4. Renaming a department to its own name with different case ("ENT" → "Ent") must succeed (not 409 against itself) → Task 2 test.
5. Frontend: URL `?department=999` (deleted/unknown) falls back to "All departments" instead of an empty list → Task 5 test.

---

### Task 1: Department entity, doctor column, migrations

**Files:**
- Create: `backend/src/departments/department.entity.ts`
- Create: `backend/src/database/migrations/1764800000004-Departments.ts`
- Create: `backend/src/database/migrations/postgres/1765000000001-Departments.ts`
- Modify: `backend/src/doctors/doctor.entity.ts` (add `departmentId`, `department` relation)
- Modify: `backend/src/database/data-source.ts` (ENTITIES + both migration lists)
- Test: `backend/test/security/departments.spec.ts` (new; migration block)

**Interfaces:**
- Produces: `Department { id: number; organizationId: number; name: string; normalizedName: string; createdAt: Date; updatedAt: Date }`; `Doctor.departmentId: number | null`, `Doctor.department?: Department | null` (ManyToOne, `onDelete: 'RESTRICT'`).
- Produces: `export async function convertSpecializationsToDepartments(queryRunner: QueryRunner): Promise<void>` exported from the SQLite migration file and reused by the PostgreSQL one (SQL must be portable: only `lower`, `trim`, `INSERT … SELECT`, `UPDATE … WHERE`).

- [ ] **Step 1: Write the failing test** `describe('department migration')`: boot `createTestApp()`, create two orgs, insert doctors directly via `t.dataSource.query` with `departmentId` NULL and specializations `'Cardiology'`, `' cardiology '`, `'ENT'`, `''`, `NULL` in org A and `'Cardiology'` in org B; call `convertSpecializationsToDepartments(t.dataSource.createQueryRunner())`; expect org A has exactly 2 departments (`Cardiology`, `ENT`), both cardiology doctors share one `departmentId`, the empty/NULL doctors stay NULL, org B has its own separate `Cardiology`. Run it twice and expect no new rows (idempotent).
- [ ] **Step 2: Run** `npx vitest run test/security/departments.spec.ts` → FAIL (module not found).
- [ ] **Step 3: Implement** entity + both migrations. SQLite: `CREATE TABLE "department"` with FK to organization `ON DELETE RESTRICT`, `UNIQUE ("organizationId","normalizedName")`, index on `organizationId`; `ALTER TABLE "doctor" ADD COLUMN "departmentId" integer REFERENCES "department"("id") ON DELETE RESTRICT`; index on `doctor.departmentId`; then `convertSpecializationsToDepartments`; then `PRAGMA foreign_key_check` as in `1764800000003`. Name stored = `trim` of the lowest-id doctor's spelling. PostgreSQL: same with `SERIAL`, `character varying`, `TIMESTAMP DEFAULT now()`, named constraints. `down()` drops column/table (SQLite: drop column is supported by better-sqlite3's SQLite ≥3.35; drop index first).
- [ ] **Step 4: Run** the test → PASS; run `npm test` → all green; `TEST_DATABASE_URL` run happens in CI.
- [ ] **Step 5: Commit** `feat(departments): add department table and convert doctor specializations`

### Task 2: Departments API

**Files:**
- Create: `backend/src/departments/departments.module.ts`, `departments.service.ts`, `departments.controller.ts`, `dto/department.dto.ts`
- Modify: `backend/src/app.module.ts` (import module)
- Modify: `backend/src/audit/audit.service.ts` (allowlist `departmentId`)
- Test: `backend/test/security/departments.spec.ts`

**Interfaces:**
- Produces: `DepartmentsService.findAll(actor): Promise<DepartmentSummary[]>` where `DepartmentSummary = { id: number; name: string; doctorCount: number; patientCount: number }`, sorted by name (case-insensitive).
- Produces: `DepartmentsService.assertInOrganization(manager: EntityManager, organizationId: number, departmentId: number): Promise<void>` → throws `BadRequestException('Unknown department')`. Used by Task 3.
- Produces: `create(actor, {name})`, `update(actor, id, {name})`, `remove(actor, id)` returning `Department`; audit actions `department.create|update|delete`, `resourceType: 'department'`.
- DTO: `DepartmentDto { @IsString() @Transform(trim) @Length(1,100) name }`.

- [ ] **Step 1: Write failing tests**: admin creates "Cardiology" → 201; " cardiology " → 409; rename ENT→"Ent" → 200; rename to "Cardiology" → 409; nurse GET → 200 with `doctorCount`/`patientCount`; nurse POST/PATCH/DELETE → 403; org B admin GET/PATCH/DELETE org A id → 404 and org B GET lists none of A's; DELETE with an assigned doctor → 409 with the exact message; DELETE empty → 200; audit log has `department.create`. `patientCount` = distinct patients with a visit to a doctor in the department (seed 1 patient × 3 visits same dept → 1).
- [ ] **Step 2: Run** → FAIL (404 routes).
- [ ] **Step 3: Implement** following `DoctorsService` (transaction + audit in same manager, `isUniqueViolation` → 409, `isForeignKeyViolation` or explicit count check → 409). Counts via two grouped queries (`doctor GROUP BY departmentId`; `COUNT(DISTINCT v.patientId)` over visit JOIN doctor GROUP BY departmentId), both filtered by organization.
- [ ] **Step 4: Run** → PASS; `npm test`, `npm run lint`, `npx tsc -p tsconfig.json --noEmit` clean.
- [ ] **Step 5: Commit** `feat(departments): departments API with counts, audit and tenant scoping`

### Task 3: Department on doctors, list filters for doctors and patients

**Files:**
- Modify: `backend/src/common/list-query.ts` (add `DoctorListQueryDto`, `PatientListQueryDto`)
- Modify: `backend/src/doctors/dto/create-doctor.dto.ts` (`departmentId?: number | null`), `doctors.service.ts`, `doctors.controller.ts`, `doctors.module.ts` (import `DepartmentsModule`)
- Modify: `backend/src/patients/patients.service.ts`, `patients.controller.ts`
- Test: `backend/test/security/departments.spec.ts`

**Interfaces:**
- Consumes: `DepartmentsService.assertInOrganization` (Task 2).
- Produces: `DoctorListQueryDto.departmentId?: number | 'none'` (validate `^(none|[1-9]\d*)$`, transform digits to number); `PatientListQueryDto.departmentId?: number` (`@Type(() => Number) @IsInt() @Min(1)`).
- Produces: doctor responses include `departmentId` and `department: { id, name } | null` (load relation in `findAll`/`findById`).

- [ ] **Step 1: Write failing tests**: create/patch doctor with own-org `departmentId` → saved and returned with `department.name`; with org B's id → 400; `departmentId: null` clears it. `GET /doctors?departmentId=<card>` returns only cardiology doctors, `?departmentId=none` only unassigned, combined with `search` and `limit/offset` gives correct `X-Total-Count`. `GET /patients?departmentId=<card>`: patient P1 with visits in Cardiology and ENT appears under both; P2 with 3 cardiology visits appears once and total counts it once; P3 with no visits appears only unfiltered; org B's id → `[]` with total `0`. `departmentId=abc|0|-1` → 400 on both routes; `none` on patients → 400. `patient.list` audit metadata contains `departmentId` when filtered.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Doctors: add `departmentId` (or `IsNull()` for `none`) to every `where` branch. Patients: the existing `find` with `where` array can't express EXISTS; switch `findAll` to a `createQueryBuilder('patient')` with `orWhere` brackets for search, `andWhere('EXISTS (SELECT 1 FROM visit v INNER JOIN doctor d ON d.id = v."doctorId" WHERE v."patientId" = patient.id AND v."organizationId" = :org AND d."departmentId" = :dep)')`, same ordering, `skip/take`, and `getManyAndCount()`; keep `relations` (`leftJoinAndSelect` documents, visits) only when unfiltered behaviour already loaded them. Quote identifiers so it runs on PostgreSQL.
- [ ] **Step 4: Run** → PASS; full `npm test` + `npm run test:e2e` + lint + tsc clean.
- [ ] **Step 5: Commit** `feat(departments): assign departments to doctors and filter doctor and patient lists`

### Task 4: Frontend data layer — types, API, doctor form field

**Files:**
- Modify: `frontend/src/lib/records.ts` (doctor field `departmentId` type `'department'`, relabel specialization "Sub-specialty", `ID_FIELD_TYPES` add `'department'`, doctor row subtitle = department name ?? specialization ?? 'Care team')
- Modify: `frontend/src/components/RecordForm.tsx` (render `'department'` as `<DepartmentSelect>` with empty option)
- Modify: frontend types file holding `Doctor` (add `departmentId`, `department`), and add `Department` summary type
- Create: `frontend/src/lib/departments.ts` — `useDepartments(): { departments: DepartmentSummary[]; loading: boolean; reload(): void }`
- Test: `frontend/src/test/units.test.ts`

- [ ] **Step 1: Failing tests**: `buildPayload` for doctors sends `departmentId: 4` (number) from `'4'`, and `null` when cleared on edit; doctor row subtitle shows department name.
- [ ] **Step 2: Run** `npx vitest run src/test/units.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** full `npx vitest run`, `npx tsc -b`, `npm run lint` → clean.
- [ ] **Step 5: Commit** `feat(departments): department field on doctor form and rows`

### Task 5: Frontend department filter on Doctors and Patients lists

**Files:**
- Modify: `frontend/src/pages/RecordListPage.tsx` (dropdown next to Sort, only for `doctors`/`patients`)
- Modify: `frontend/src/lib/hooks.ts` / `api/client.ts` if `ListParams` needs `departmentId`
- Test: `frontend/src/test/pages.test.tsx`

**Interfaces:**
- Consumes: `useDepartments()` (Task 4).
- URL param `department` = `<id>` | `none` (doctors only).

- [ ] **Step 1: Failing tests**: dropdown lists "All departments", "Cardiology (2)", and on doctors "No department"; choosing Cardiology requests `/doctors?…departmentId=<id>&offset=0` and sets `?department=<id>`; loading `/patients?department=<id>` sends the filter on first request; `?department=999` (not in list) requests without a filter and shows "All departments".
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** with `useSearchParams`; reuse `filter-button` styling.
- [ ] **Step 4: Run** full frontend checks → clean.
- [ ] **Step 5: Commit** `feat(departments): department filter on doctor and patient lists`

### Task 6: Settings → Departments admin section

**Files:**
- Create: `frontend/src/components/DepartmentAdmin.tsx`
- Modify: `frontend/src/components/AccountSettings.tsx` (render under `can('organization:manage')`, next to `TeamAdmin`)
- Test: `frontend/src/test/pages.test.tsx`

- [ ] **Step 1: Failing tests**: hidden without `organization:manage`; add posts `{ name }` and shows it; rename via inline edit PATCHes; delete asks for confirmation then DELETEs; a 409 response shows the server message in a `role="alert"`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** full frontend checks → clean.
- [ ] **Step 5: Commit** `feat(departments): manage departments in settings`

### Task 7: Docs and live verification

**Files:**
- Modify: `docs/ROADMAP.md` (feature list), `README.md` only if routes table lists endpoints
- Modify: spec status → implemented

- [ ] **Step 1:** Restart nothing; rebuild backend (`npm run build`) so the running dev server's watcher applies the migration; check `npx typeorm query "select * from department" -d dist/database/data-source.js` shows the 10 converted QA departments.
- [ ] **Step 2:** Playwright pass (scratchpad `qa/`): admin filters doctors by Cardiology (1 row), patients by Cardiology (> 0 rows, < 50), creates/renames/deletes a department in Settings; receptionist sees the filter but not the Settings section. No browser errors.
- [ ] **Step 3:** Run both full suites once more; commit `docs: departments`.
