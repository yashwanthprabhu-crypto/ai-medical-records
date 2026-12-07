# Department filters for doctors and patients

Date: 2026-12-07
Status: implemented on branch feature/departments

## Intent

Staff want to narrow the Doctors and Patients lists to one hospital department
(Cardiology, Pediatrics, …). Today there is no department concept: doctors have a
free-text `specialization`, so "Cardiology", "cardiology" and "Cardio" would be three
different values, and patients have no department at all.

Each hospital defines its own departments, so they become a list that each
organization manages. Later the AI intake pipeline can use the same list (for
example to route an incoming cardiology referral), which is a reason to get the
data model right now rather than filtering on free text.

## Decisions made with the user

- **Approach A: departments are a managed list per organization.** Admins add,
  rename and remove departments. Each doctor is assigned one department from a
  dropdown.
- **A patient's departments are derived, not stored:** a patient belongs to every
  department in which they have at least one visit with a doctor of that
  department. A patient seen in Cardiology and ENT appears under both filters.
  (Proposed by Claude and not objected to; a stored "admitted to" department is a
  possible later addition, see non-goals.)
- **Existing specializations are converted automatically** into departments, so
  current doctors keep their department.

## Approaches considered

| | Approach | Trade-off | Outcome |
|---|---|---|---|
| A | Managed department list per organization; doctors get `departmentId` | Most work: new table, admin UI, migration on SQLite and PostgreSQL. Clean data, each hospital names its own | **Chosen** |
| B | Fixed department list built into the code | Quicker, but every clinic gets the same list and adding one needs a code change | Rejected |
| C | Filter on existing free-text `specialization` | Almost no work, but duplicates from spelling and case | Rejected |

## Goals

1. A `Department` record per organization: name, unique within the organization
   regardless of case and surrounding spaces.
2. Admins manage departments in Settings, next to the existing team section
   (`AccountSettings.tsx` → `TeamAdmin`): add, rename, delete.
3. Doctors have an optional department, chosen from a dropdown on the doctor form,
   shown on doctor rows and the doctor detail page.
4. Doctors list: filter by department, plus "No department".
5. Patients list: filter by department (derived from visits as above).
6. Filters work together with the existing search, sort and paging, and the
   `X-Total-Count` total reflects the filter.
7. The selected filter is in the URL query string (`?department=<id>`) so a
   filtered list can be bookmarked and survives reload.
8. Existing doctors' `specialization` values become departments in the migration.

## Non-goals

- A department stored on the patient (admission, ward, bed). Derived only for now.
- Restricting what staff can see by department (department-based access control).
- Assigning staff user accounts to departments.
- Department filters on Visits or Documents lists.
- AI routing by department (later, in the AI pipeline work).

## Anti-goals (would make this a failure even if it "works")

- One organization ever seeing, filtering by, or assigning another organization's
  departments (including by guessing an id).
- Duplicate departments that differ only by case or spaces.
- Deleting a department silently un-assigning doctors.
- A patient becoming hard to find: the "All departments" view must still show every
  patient, including those with no visits.

## Design

### Data

New entity `Department` (`backend/src/departments/`):

| Column | Notes |
|---|---|
| `id` | primary key |
| `organizationId` | FK → organization, not null, `ON DELETE RESTRICT` (same as other records) |
| `name` | text, trimmed, 1–100 characters |
| `normalizedName` | lower-cased trimmed name; **unique together with `organizationId`** (enforces "no duplicates by case", works the same on SQLite and PostgreSQL) |
| `createdAt`, `updatedAt` | as on other entities |

`Doctor` gets `departmentId` (nullable FK → department, `ON DELETE RESTRICT`).

`specialization` stays as an optional free-text field, relabelled "Sub-specialty"
in the UI (e.g. "Interventional cardiology" inside Cardiology). It is no longer the
department.

### Migration

One new migration in **each** list in `data-source.ts`: `SQLITE_MIGRATIONS` and
`POSTGRES_MIGRATIONS` (the file says every schema change needs both).

1. Create `department`.
2. Add `doctor.departmentId`.
3. For each organization, for each distinct non-empty `trim(lower(specialization))`
   among its doctors: create a department named after the first-seen spelling,
   trimmed, and point those doctors at it.
4. Leave `specialization` values in place (they now read as sub-specialty and can be
   cleared by hand). *Builder may instead clear them; either is acceptable.*

Must run in one transaction (the project already uses `migrationsTransactionMode:
'all'`) and keep the SQLite foreign-key checks the existing migrations use.

### API

New controller `/departments`:

| Method | Route | Permission | Notes |
|---|---|---|---|
| GET | `/departments` | `doctor:read` | All departments of the actor's organization, sorted by name, each with `doctorCount` and `patientCount`. Not paged (expected to stay small). |
| POST | `/departments` | `organization:manage` | `{ name }`. `409` on duplicate. |
| PATCH | `/departments/:id` | `organization:manage` | `{ name }`. `409` on duplicate. |
| DELETE | `/departments/:id` | `organization:manage` | `409` with a clear message while any doctor is assigned. |

*Claude's call:* the counts are totals for the whole organization and ignore the
list's current search text, so the dropdown numbers don't jump while typing.
Assigning a doctor's department follows the existing `doctor:write` permission
(today: admins only), so no permission matrix change is needed beyond the table
above.

Every query is scoped by `organizationId`; an id from another organization is a
`404`, like other records. Create, rename and delete write audit entries
(`department.create` / `department.update` / `department.delete`) in the same
transaction, following `DoctorsService`.

Existing endpoints:

- `GET /doctors?departmentId=<id>` or `?departmentId=none` (doctors without a
  department). Combines with `search`, `sort`, `limit`, `offset`.
- `GET /patients?departmentId=<id>`: patients for whom
  `EXISTS (visit v JOIN doctor d ON d.id = v.doctorId WHERE v.patientId = patient.id
  AND d.departmentId = :id AND v.organizationId = :org)`. Combines with search,
  sort and paging; each patient appears once. `none` is not supported for patients.
- `POST/PATCH /doctors` accept `departmentId` (nullable). It must belong to the
  actor's organization, otherwise `400`.
- Doctor responses include `department: { id, name } | null`.
- `patient.list` audit metadata records the department filter id when used (add the
  key to the audit metadata allowlist).

New DTO classes `DoctorListQueryDto` and `PatientListQueryDto` extend
`ListQueryDto` in `common/list-query.ts`, following the existing
`DocumentListQueryDto` pattern.

### Frontend

- **Filter control** on `/doctors` and `/patients` (in `RecordListPage.tsx`'s
  toolbar, next to the Sort menu): a dropdown "All departments", then each
  department with its count ("Cardiology (4)"), and on doctors "No department".
  *Claude's call:* a dropdown, not the Intake inbox's chips, because a hospital can
  have 20–40 departments, which would not fit as a row of chips. The chip style
  stays for the small, fixed intake status list.
- Selecting a department resets paging and sets `?department=<id>` in the URL.
- If the URL holds an id that no longer exists, fall back to "All departments".
- **Doctor form:** "Department" dropdown (from `GET /departments`) with an empty
  option; "Specialty" becomes "Sub-specialty".
- **Doctor rows / detail:** show the department name; subtitle falls back to
  sub-specialty, then "Care team" (current behaviour).
- **Settings → Departments** (admins only, `organization:manage`): list with counts,
  add, rename inline, delete with confirmation. Delete shows the server's `409`
  message when doctors are still assigned.
- Roles without `doctor:read` never see the filter (all current staff roles have it).

### Tests

Backend (existing Vitest unit + e2e setup, runs on SQLite and PostgreSQL in CI):
- Department CRUD, duplicate names differing by case/spaces → `409`.
- Non-admin roles: read allowed, create/rename/delete → `403`.
- Tenant isolation: another organization's department id → `404` on department
  routes, `400` when assigned to a doctor, empty result (not an error) when used as
  a list filter.
- Delete blocked while a doctor is assigned.
- Doctor filter by id and `none`, combined with search and paging; totals correct.
- Patient filter: patient with visits in two departments appears under both and
  once per list; patient with no visits appears only under "All".
- Migration: specializations "Cardiology", " cardiology", "ENT" in one organization
  become two departments; same names in two organizations stay separate.

Frontend (Vitest + Testing Library):
- Filter dropdown sends `departmentId`, resets paging, reads/writes the URL.
- Doctor form sends `departmentId` as a number (uses the type-based ID conversion
  in `lib/records.ts` from the MRN fix; add a `department` field type).
- Settings section visible only with `organization:manage`.

Manual check afterwards with the existing QA data (10 doctors with specializations,
100 visits), using the Playwright scripts from the 2026-12-07 test session.

## Left to the builder

- Exact SQL for the migration on each database, and whether to clear
  `specialization` after converting it.
- Query construction for the patient filter (QueryBuilder vs `find` with a
  subquery), as long as paging totals stay correct on both databases.
- Whether counts in `GET /departments` are computed in one grouped query or several.
- Styling, reusing existing classes (`filter-button`, settings rows).
