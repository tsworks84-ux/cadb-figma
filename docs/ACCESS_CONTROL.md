# Access control

Who can see and do what, and where that is decided in the code. Authorisation in CADB has **three
independent sources** — read all three before changing a permission, because a feature is usually gated
by more than one.

1. **Role** — four built-in roles plus admin-created custom roles.
2. **Permission matrix** — per role × module flags in the `RolePermission` table.
3. **Reporting line** — supervisor / department head relationships, regardless of role.

The API is the enforcement point. The web UI hides what you cannot use, but every rule must also be
checked server-side.

**Tokens.** `authenticate` (`apps/api/src/middleware/authenticate.ts`) accepts only a staff **access**
token (one carrying `role`). Staff refresh tokens (`{ sub }` only) and student tokens
(`userType: "STUDENT"`) are signed with the same key but get 401 on every staff route; students use
`/api/v1/student/*`, which checks for its own token shape.

---

## 1. Roles

| Role | Code prefix | Intent |
|---|---|---|
| `SUPER_ADMIN` | `SA` | Everything. Bypasses the permission matrix entirely (its grants are implicit and not editable). |
| `HR_ADMIN` | `HR` | HR operations: employees, leave/claim administration, payroll reports. Goes through the matrix for Academics and most modules. |
| `DEPT_HEAD` | `DH` | Head of a department; sees and approves within their scope. |
| `EMPLOYEE` | `EM` | Self-service. |
| *custom roles* | — | Created in Administration → Custom Roles (`CustomRole`). Start with **no grants** (deny-all); a Super Admin ticks modules in Roles & Permissions. Optionally limited to departments (`RoleDepartmentAccess`); a role with **zero departments** has no employee-directory access at all — used for module-only roles such as an Academic Coordinator. |

The role is carried in the JWT (`request.user.role`). Employee codes are `YYMM` + a 3-digit serial
(e.g. `2603001`); the Super Admin account is `SA0001`.

---

## 2. Permission matrix

`RolePermission(role, module)` holds six flags: `canView`, `canCreate`, `canEdit`, `canDelete`,
`canApprove`, `canAppraise`. The module list and **default grants per built-in role** are in
`apps/api/src/routes/v1/roles.ts` (`MODULES`, `DEFAULT_PERMISSIONS`). When a module is added to
`MODULES`, `backfillMissingModules` creates the missing rows with the defaults the next time a role's
permissions are read — so a new module needs its defaults written there.

| Group | Modules | Notes |
|---|---|---|
| Employee records | `EMP_PROFILE`, `EMP_DOCUMENTS`, `EMP_SALARY`, `EMP_BANK`, `EMP_LEAVES`, `EMP_PAYOUT` | One employee's data on their profile tabs. `EMP_DOCUMENTS` (documents, qualifications, certifications) and `EMP_BANK` are enforced by the API through `utils/employeeAccess.ts`: own record always; someone else's needs the matrix action **and** reach (HR: everyone; Dept Head: departments they head; custom role: its department list). For `EMPLOYEE` these rows mean "my own" and never extend to others. Same rule for `EMP_SALARY` (`/:id/salary-config`) and `EMP_PAYOUT` (`/:id/monthly-receivables`, `/:id/salary-slips`) |
| Org-wide records | `EMP_ALL_LEAVES`, `EMP_ALL_CLAIMS` | Employees → Leaves / Claims browsers. View = list; Approve = decide |
| Self-service | `LEAVES`, `CLAIMS`, `POLICIES`, `TRAINING` | Pages every employee uses |
| MIS reports | `MIS_EMP_DIRECTORY`, `MIS_SALARY_STRUCT`, `MIS_SALARY_DISB`, `MIS_LEAVE_RECORDS`, `MIS_HOLIDAYS`, `MIS_CLAIMS` | One card each; the matrix is the **only** control (no role bypass) |
| Academics | `ACA_OVERVIEW`, `ACA_BATCH`, `ACA_SUBJECT`, `ACA_SETTINGS`, `STU_PROFILE`, `STU_ADMISSION`, `STU_ATTENDANCE`, `STU_ASSIGNMENT`, `STU_ASSESSMENT`, `STU_TIMETABLE` | Every role except Super Admin — **HR included** — goes through the matrix |
| Student fees & revenue | `STU_FEES`, `REVENUE` | `STU_FEES`: a student's fee, discount, payments, refunds and instalments (`/students/:id/payment-logs\|refunds\|instalments` are gated on it instead of `STU_PROFILE`; `GET /students/:id` drops fee fields and returns `feesHidden: true` without View; create/update/import refuse fee values without Create/Edit), plus rupee figures on the Academics Overview. Split out of `STU_PROFILE`: on first backfill each role's row copies its `STU_PROFILE` view/create/edit/delete. `REVENUE`: the Revenue page (`/api/v1/revenue/*`); Super Admin only by default (HR could reach the API before, though the page was only linked for Super Admin) |
| Student contact details | `STU_CONTACT` | Personal data under the DPDP Act: student `email`, `phone`, `dateOfBirth`, `address`, and every parent / mother / communication-contact field (`CONTACT_FIELDS` in `routes/v1/students.ts`). **No list, export or profile response carries them.** `GET /students/:id` returns `contactAccess: { view, edit }`, plus `contactMasked` (last 4 digits of phones, first letter + domain of emails, `••••••` otherwise) for holders. View = `GET /students/:id/contact` (the real values; each call writes a `STUDENT_CONTACT_VIEWED` audit row). Edit = send any contact field in `PATCH /students/:id` (`STUDENT_CONTACT_UPDATED` row with the field names only). Creating a student or importing a sheet needs only `STU_PROFILE` Create: contact values can be keyed in but not read back. Search matches email only for View holders. Nobody holds it by default and it was **not** inherited from `STU_PROFILE`. Granted by the Super Admin only, to roles (matrix) or to named people (`EmployeePermissionGrant`, Administration → Student Contact Access, which also shows the access log) |
| Administration | `ADM_DEPARTMENTS`, `ADM_DESIGNATIONS`, `ADM_LEAVE_POLICIES`, `ADM_WORK_LOCATIONS`, `ADM_CLAIM_TYPES` | One per tab, so a single tab can be delegated |
| Role management | `ADM_CUSTOM_ROLES`, `ADM_ROLES` | Custom Roles tab (Create / Edit / Delete a role) and Roles & Permissions (View / Edit the matrix). **Custom roles only** — the API refuses them for HR / Dept Head / Employee, and the matrix's bulk "select all" toggles skip both rows. A holder of `ADM_ROLES` → Edit can grant their own role anything, so treat it as near-Super-Admin. What stays out of reach: the Super Admin row, giving or removing the `SUPER_ADMIN` role (profile edit and New Employee both require a Super Admin), Reset to Defaults, and deleting the role you hold |
| Exams | `EXAMS` | View = exam board, all exams, settings read-only; Edit = set up exams and reassign (Executive level). Controller powers and editing exam settings are never granted by the matrix. Subject heads and exam types/timings are editable by Super Admin, exam-team Controllers, and anyone named Controller on any exam; the exam team itself is Super Admin only. Per-person read-only access = Exam team role `VIEWER` |
| Resources | `RESOURCES` | View = open library; Create = add own; Edit/Delete/Approve(Hide) = moderate others' |
| Vendors | `VENDORS`, `VENDOR_PAYMENTS` | `VENDORS`: View = registry; Create = register (and fix own until approved); Edit = any vendor's details/documents; Approve = approve onboarding, (de)activate; Delete = vendor with no payments. `VENDOR_PAYMENTS`: Create = raise requests (always see own); **Approve = the approving authority**; **Edit = Accounts, records payments**; View = all requests; Delete = void a payment entry. Defaults: Super Admin only — nobody else gains access on deploy. Full bank account numbers only for Vendors Edit/Approve or Payments Edit/Approve. Rules in `BUSINESS_RULES.md` §8 |

### Financial data — only the Super Admin changes who has it
`FINANCE_MODULES` in `apps/api/src/utils/permissions.ts` (mirrored in `apps/web/src/hooks/usePermissions.ts`):
`EMP_SALARY`, `EMP_BANK`, `EMP_PAYOUT`, `MIS_SALARY_STRUCT`, `MIS_SALARY_DISB`, `STU_FEES`, `REVENUE`,
`VENDORS`, `VENDOR_PAYMENTS`. Existing grants were left as they were (2026-12-29 decision); from then on
a non–Super Admin, even one holding `ADM_ROLES` / `ADM_CUSTOM_ROLES`, gets 403 for:
- editing any of these rows in Roles & Permissions (the matrix shows them read-only and bulk toggles skip them);
- changing the department list of, or deleting, a custom role that holds any of them (department access decides whose pay a role reaches);
- creating an employee directly in a role that holds any of them (`POST /employees`), e.g. HR can no longer create an HR Admin;
- naming a plain employee a department head (which promotes them to `DEPT_HEAD`) if `DEPT_HEAD` holds any of them.

"Holds" = any of View / Create / Edit / Delete / Approve ticked (`roleHoldsFinanceAccess`); Appraise is
not read by any route so it doesn't count, and `EMPLOYEE`'s own-record `EMP_SALARY/BANK/PAYOUT` rows are
self-service. Employees always see their own salary and bank details and students their own fees.

`STU_CONTACT` is under the same lock (`SUPER_ADMIN_GRANTED_MODULES`, `roleHoldsSuperAdminGrantedAccess`,
error `SUPER_ADMIN_GRANT_ERROR`), and it is left out of "select all" even for the Super Admin. Every change
to a role's `STU_CONTACT` row or to a person grant is audit-logged (`STUDENT_CONTACT_ROLE_ACCESS`,
`STUDENT_CONTACT_GRANT`).

### Per-person grants
`EmployeePermissionGrant` (employee × module, View / Create / Edit) adds to what the person's role allows;
it never narrows it. `hasPermission` / `hasAnyPermission` read it only for `PERSON_GRANT_MODULES`
(today `STU_CONTACT`), and `/roles/my-permissions` merges it in so the web sees one map. Managed at
`/api/v1/student-contact-access` (Super Admin only). Student Feedback (`/api/v1/feedback`) is also Super
Admin only.

**Helpers** (`apps/api/src/utils/permissions.ts`): `hasPermission(user, module, action)`,
`hasAnyPermission`, `requirePermission(module, action)` (route preHandler), `isCustomRole(role)`,
academics helpers. The web reads the caller's grants from `GET /api/v1/roles/my-permissions`
(`hooks/usePermissions.ts`; Super Admin short-circuits to allow-all and skips the call).

### Uploaded files (`/uploads/*`)
Rule in `apps/api/src/utils/fileAccess.ts`, applied by the handler in `server.ts`:
- **Public:** profile photos (`photo_*`, `student_photo_*`, or any file that is someone's `photoUrl` — a passport photo doubles as the avatar). They sit in `<img>` tags, which can't send a token.
- **Everything else needs a staff or student access token** (refresh tokens are refused) and is served `Cache-Control: private, no-store`.
- **Personal files follow their record:** employee documents and qualification/certification certificates need `EMP_DOCUMENTS` view + reach; a leave's supporting document is also open to whoever has authority over that leave; claim receipts to the owner and anyone who can see all or review claims.
- **Loop task files** follow the task: only people who can see the task (see §3.1) may open them.
- **Organisation material** (policies, announcements, assignment/feedback attachments): any staff member.
- **Students** reach only assignment files, their own submissions and attachments in their own feedback threads.
- The web never links to these directly: use `FileLink` / `openFile` / `useFileObjectUrl` from `apps/web/src/lib/files.tsx` (pass `who="student"` in the student portal).

### Things that are deliberately *not* in the matrix (Super Admin only)
Administration → Notifications channel toggles, Reset to Defaults on the permission matrix, assigning
the `SUPER_ADMIN` role, Student Feedback, the unfiltered Academics view. (Revenue moved into the matrix
as `REVENUE` in 2026-12, locked to the Super Admin like the other financial modules.)

### Super Admin + HR only, also deliberately outside the matrix
Force-cancel and permanent delete of leaves/claims, and the Deletion Log (`/api/v1/audit-logs`) that
records them — whoever can delete can always see what was deleted. An old `canDelete` flag on
`EMP_LEAVES` exists in the matrix but is intentionally ignored here.

---

## 3. Reporting-line authority

Some powers come from the org chart, whatever the role (`apps/api/src/utils/orgHierarchy.ts`):

- **Immediate supervisor** — `Employee.reportingToId`.
- **Department head** — stored twice and kept in sync by `employees.ts`: `EmployeeDepartment.isHead`
  (the multi-department source of truth) and the legacy single `Department.headId`. Both are read, and a
  head has authority over anyone whose primary *or* secondary department they head.

Self never counts: nobody supervises or approves themselves, even as a department head.

| Action | Who may do it |
|---|---|
| View / approve / reject a leave | the applicant's supervisor or department head; HR Admin / Super Admin; custom roles with `EMP_LEAVES` (view/approve); roles with `EMP_ALL_LEAVES` (`hasLeaveAuthorityOver` in `leaves.ts`) |
| See the applicant's balance while deciding | the same people (`GET /leaves/balances/employee/:id`) |
| **Approve a leave with less Loss of Pay than its balance shortfall** (a waiver) | **only** the immediate supervisor, HR Admin or Super Admin (`canWaiveLop` in `leaves.ts`). Department heads and custom roles can approve but cannot excuse the pay |
| Review claims | roles holding `EMP_ALL_CLAIMS` approve (no longer hard-coded to SA/HR) |
| Receive approval notifications | supervisor + every HR Admin + every Super Admin (see ARCHITECTURE §7) |

Employee profile access (`assertCanAccess` in `employees.ts`) combines role, department scope of custom
roles, and the reporting line; your own profile is always reachable.

**Identity details** — first / middle / last name, gender, date of birth, nationality — are set on New Employee
and afterwards changed **only** by the Super Admin or a role with `EMP_PROFILE` edit (HR Admin by default), on
any record including their own (`IDENTITY_FIELDS` in `employees.ts`; 403 otherwise). They must match Aadhaar,
PAN and payroll, so employees cannot change them on their own profile (the API drops them silently from an
`EMPLOYEE` self-update). Each change is audit-logged with a "Identity details changed — …" summary.

---

### 3.1 Loop (tasks) — visibility by involvement
Rule in `apps/api/src/utils/loop.ts`; the permission matrix is **not** consulted and no grant lets a role read other
people's tasks. A task is visible to its **owner**, **assignees** and **stakeholders**, to every manager **up the
reporting chain** (`reportingToId`, any depth — not department heads) of the owner or of any assignee, and to the
**Super Admin**. A **private** task (personal to-do) is the owner's alone: no managers, no Super Admin.
- Owner (and Super Admin): edit everything, change people, hand over ownership, cancel, delete.
- Assignee: move the status (not to Cancelled), attach files, comment.
- Stakeholder / manager up the chain: read and comment.
- Anyone on staff can put anyone on a task. A task someone may not see answers **404**, not 403.
- @mentions only reach people already on the task, so a mention never exposes a task.

**Meetings** (`routes/v1/loopMeetings.ts`, rule `meetingAccess` in `utils/loop.ts`). A meeting is visible only to its
**organiser**, its **attendees** and the **Super Admin** — managers up the chain do *not* see their people's meetings
(404). Inside a meeting:
- Organiser (and Super Admin): edit details and people, mark held / cancel / restore, schedule the next one, delete,
  add action items; sees every action item.
- Note-taker (an attendee the organiser ticks): write agenda, minutes and decisions, add action items; sees every
  action item of that meeting and can open each one read-and-comment (`taskAccess` VIEW).
- Attendee: reads the meeting and its minutes, and sees **only the action items they are on**.
- An action item is an ordinary Loop task with `meetingId`, owned by the organiser, who keeps MANAGE on it even after
  handing it on. Everyone else's access to it is the normal task rule; the meeting's name is shown on the task only to
  people in the meeting.
- "Carried over" items (still-open items from earlier meetings in the series) follow the same rules: the organiser
  sees all; others see those they are on or could see as that earlier meeting's organiser / note-taker.

## 4. Known traps

1. **Hard-coded role checks.** Many endpoints were written as `requireRole("SUPER_ADMIN", "HR_ADMIN")`
   before the matrix existed. Where that survives, a custom role can have a ticked checkbox that grants
   nothing (silent 403). When converting one, follow the guardrail below.
2. **Guardrail: extend matrix checks to custom roles only** (`isCustomRole`) unless the area is meant to be
   matrix-only. Built-in `DEPT_HEAD`/`EMPLOYEE` carry broad default `canView` flags (e.g. `EMP_LEAVES`) that
   are *meant* to be team-scoped by the reporting line; gating purely on the flag would widen them.
   Exceptions where the matrix is the sole control: Academics and MIS.
3. **UI gate ≠ API gate.** Hiding a sidebar link does not protect a page; the Settings page, for example, is
   intentionally self-service for everyone and was once only "protected" by the sidebar.
4. **Do not re-add a blanket HR bypass to Academics.** It used to override the matrix and made the
   checkboxes decorative for HR.
5. **Test every permission change with a custom role** that holds exactly the grant you expect, on staging.
