# Changelog

Every production release, newest first. Each version is an annotated Git tag on the commit that went live;
`git show <tag>` gives the full message and `git log <prev>..<tag>` the commits. Versioning is semantic:
minor = new capability, patch = fix.

| Version | Date | Summary |
|---|---|---|
| v1.42.2 | 2027-01-02 | Employee profile → Personal → Edit: HR Admin and Super Admin (or any role with employee-profile edit) can now correct first / middle / last name, gender, date of birth and nationality, which nobody could change after New Employee; each change is audit-logged naming the old and new value. Employees see these as managed by HR, and the server no longer lets an employee change their own date of birth, gender or nationality |
| v1.42.1 | 2027-01-02 | Meeting action items: the assignee list now closes after each pick (it stayed open over the due date, priority and Add button, so the form looked stuck); the form has Save and Save & add another, so several items can be raised in a row; the organiser sees an edit button on each item, which opens it for changes |
| v1.42.0 | 2026-12-31 | Loop → Meetings: schedule a meeting (time, place or call link, attendees, note-takers, agenda), record minutes and decisions, and raise action items that land in each assignee's My work with the usual reminders. Seen only by the organiser, attendees and the Super Admin; every attendee reads the minutes but sees only the action items they are on (organiser and note-takers see all). Mark as held, cancel or reschedule (attendees are told); Schedule next meeting starts a series, and each meeting lists the still-open items from the earlier ones as Carried over. Tasks show the meeting they came from |
| v1.41.0 | 2026-12-31 | Loop replaces Tasks and My To-Do: one place for every task, with an owner, any number of assignees and stakeholders, a due date and time, priority, files, threaded comments with @mentions and a history. A task is seen only by the people on it, the managers up their reporting line and the Super Admin; personal to-dos become private tasks only their owner sees (Google Calendar reminders kept). Anyone can assign to anyone. Tabs: My work (exam stages included), Created by me, Watching, Team (open/overdue/blocked/done this week per person). Email + bell notices for assigned, added as stakeholder, mentioned, due within 24 hours and overdue; status changes and comments in the bell only. My Team's task panel and counts now read Loop; old personal to-dos copied across. Google Calendar connect fixed (the button never worked) and its sign-in link can no longer be used to attach a calendar to someone else's account |
| v1.40.0 | 2026-12-30 | Academic year pickers now default to the current academic year (the one containing today, April–March: 2026-27 until 31 March) instead of the newest year added, across Assessments, Assignments, Schedule, Reports, Batches, student batch pickers, the admission year on New Student and Exams settings. Student search finds full names ("First Middle Last" or "First Last"), also in Feedback. Home Notice Board starts collapsed and shows a count; notices open on click. Employees list: new Location column and a filter under every column (name/email + gender, code, department, designation, location incl. Not set, type, joined from–to, status, profile), applied across the whole list; tab counts stay unfiltered |
| v1.39.0 | 2026-12-29 | Financial data access is the Super Admin's alone to change: Salary, Bank Details, Monthly Payout, Salary Structure / Disbursement reports, Student Fees, Revenue and Vendors / Vendor Payments can only be granted or revoked by a Super Admin (read-only for anyone else in Roles & Permissions, skipped by Select all); a role holding any of them can't be deleted or have its departments changed, and nobody else can create an employee straight into it (HR can no longer create an HR Admin). Existing grants kept. Student fees (fee, discount, payments, refunds, instalments, Overview revenue) are a new Student Fees permission split out of Students, carrying over each role's existing access; the Revenue page is a new Revenue permission (Super Admin by default) |
| v1.38.0 | 2026-12-29 | Access control: Custom Roles and Roles & Permissions can be delegated to custom roles (never to built-in roles, skipped by Select all; Super Admin can't be changed and only a Super Admin can create one). Documents, Bank Details, Salary and Monthly Payout boxes are now enforced: someone else's record needs the grant plus department reach (Documents had shown to every role). Uploaded files need a login except profile photos; personal files (ID documents, certificates, leave documents, receipts) follow who can see the record |
| v1.37.0 | 2026-12-24 | Employees → Attendance: everyone's attendance in one place for holders of Attendance view (Super Admin and HR by default): Daily, a new Monthly register (every employee × every day, with present/late/no-punch/leave/hours totals, department filter, search and CSV export), Centres & hours and Failed attempts; the register also appears under Leaves → Team Attendance for the same people |
| v1.36.1 | 2026-12-24 | Approved claims no longer show the approver's note as a red "Rejection Reason": the note now reads "Approver's Note" (green) unless the claim was rejected, in the claim detail and the org-wide claims browser; claims report column renamed Approver Note |
| v1.36.0 | 2026-12-24 | My Team now follows the Reporting Manager: a manager's team is exactly the on-staff people who report to them (leavers and drafts drop off automatically; adding someone to a team sets their reporting manager, removing clears it); Faculty Category on employees (JEE Main, JEE Advanced, NEET, Foundation, any number); New Schedule gives every weekday its own time with a Set time row to apply one time to the ticked days or all weekdays (Mon–Sat); Hours logged column on Team Attendance → Daily |
| v1.35.0 | 2026-12-20 | Attendance punches show where they came from: the place name/address WhatsApp sends for a picked place, or a Google Maps address for a current-location share (looked up after the reply, nearby addresses reused); shown in the day panel and under In/Out on Team Attendance → Daily |
| v1.34.0 | 2026-12-20 | Staff attendance over WhatsApp: staff send IN/OUT and their location to the academy number; geofence check per centre (off-site flagged, not rejected), late marks from the first/last class (faculty) or centre/personal hours, work-from-home punches every 2 hours, each person's own weekly off; My Attendance / Team Attendance on the Leaves page and an Attendance tab on the employee profile (EMP_ATTENDANCE module); WhatsApp leave/claim notices now opt-in (WHATSAPP_NOTIFICATIONS=1) |
| v1.33.0 | 2026-12-10 | Per-employee weekly off (any day, default Sunday): set on the employee, in New Employee, or in bulk from Employees → Weekly Offs; leave days, the sandwich rule, LoP month split and comp-off weekly-off checks follow each person's own weekly off (stored on each new leave) |
| v1.32.1 | 2026-12-10 | Exam setter/reviewer/evaluator pickers list the subject's teachers first, then all other staff (faculty not yet on a batch, e.g. Chemistry, were missing); claims report shows both Date of Claim and Date of Submission |
| v1.32.0 | 2026-11-27 | Vendor management: vendor onboarding with approval and KYC documents (bank-detail changes need re-approval); vendor payment requests → approval by the designated authority → Accounts records payments (transaction ref, amount, TDS, mode, date), part payments, Excel export; new VENDORS / VENDOR_PAYMENTS permission modules (Super Admin only by default) |
| v1.31.1 | 2026-11-26 | Marks entry: student names no longer scroll over the column titles; Exam Code optional and can repeat across exams; exam start/end times in 5-minute steps |
| v1.31.0 | 2026-11-21 | Academic Settings → Curriculum: chapter/topic/subtopic lists by subject, grade and board (xlsx import/export, manual rows), offered as tick-box topics in New Exam, Assignments and Schedule; seeded with 40 curricula (Foundation, CBSE, ICSE, JEE/NEET) |
| v1.30.1 | 2026-11-21 | Saved exam templates picked from a dropdown in the New Exam window |
| v1.30.0 | 2026-11-21 | New Exam layout (exam code, papers → sections → subjects → question ranges, Save as Template); exam ops: blueprint step removed, setter ≠ reviewer enforced, subject-faculty pickers, per-subject evaluators with evaluation windows, opt-in student/parent emails, Controllers edit exam settings; Employees Active/Archive and on-staff-only staff dropdowns |
| v1.29.0 | 2026-11-13 | Hybrid (pen & paper + online) exam mode; syllabus sign-off by every batch subject teacher before the blueprint (subject-head/Controller fallback, Controller bypass with reason) |
| v1.28.0 | 2026-11-12 | Exam operations: 16-step exam cycle with owners, deadlines, reminders, blueprint + subject-head approval, results release gate, EXAMS module + read-only exam viewers, exam tasks in My To-Do |
| v1.27.0 | 2026-11-07 | Grouped sidebar, revenue/leave overflow fixes, revenue crash fix |
| v1.26.0 | 2026-11-07 | Assessments list paging/search + import keeps attendance |
| v1.25.0 | 2026-11-04 | Auto Loss of Pay for leave beyond balance |
| v1.24.0 | 2026-10-04 | Claim expense date, team email mutes, approver leave balance |
| v1.23.0 | 2026-09-14 | Resources library |
| v1.22.0 | 2026-09-12 | Org-wide leave & claim record browsers on the Employees page (EMP_ALL_LEAVES / EMP_ALL_CLAIMS), real Super Admin home performance metrics |
| v1.21.0 | 2026-09-11 | Exam pattern presets (JEE Main, NEET, K-CET) and saved exam templates |
| v1.20.1 | 2026-09-11 | Present/absent counts on marks entry |
| v1.20.0 | 2026-09-10 | Fee refunds for cancelled admissions |
| v1.19.0 | 2026-09-06 | Team Claims column filters + live claim status; MIS reports on the permission matrix |
| v1.18.1 | 2026-09-03 | Notify only the reporting manager, HR and Super Admins |
| v1.18.0 | 2026-09-03 | Fortnight leave window with pending and approved leave |
| v1.17.3 | 2026-09-03 | Approve leaves whose balance row was never created |
| v1.17.2 | 2026-09-01 | Tab skips absent students in marks entry |
| v1.17.1 | 2026-08-28 | Trim each part of a name |
| v1.17.0 | 2026-08-28 | Student middle names everywhere; pending approvals and decisions in the notification bell |
| v1.16.0 | 2026-08-28 | Academic report Excel downloads + employee row actions menu |
| v1.15.1 | 2026-08-28 | Assessment cache invalidation fix (test edits now show without delete-and-recreate) |
| v1.15.0 | 2026-08-28 | Student form uniformity + editable create fields + matrix-driven student RBAC; student portal assessments search/date filters and inline detail |
| v1.14.0 | 2026-08-27 | Compensatory offs |
| v1.13.0 | 2026-08-26 | Leave and claim notifications: outbox, supervisor/HR routing, Super Admin channel toggles, live SMTP |
| v1.12.0 | 2026-08-21 | Searchable batch picker + subject-wise syllabus toggle on exam rows |
| v1.11.0 | 2026-08-19 | Per-exam marks import (template + validated upload); alphabetical student order |
| v1.10.3 | 2026-08-18 | Exam edit permissions honour the matrix; Apply-row checkbox and time-field alignment |
| v1.10.2 | 2026-08-18 | Reference layout for Add Multiple Schedules |
| v1.10.1 | 2026-08-18 | Weekday-grid multiple schedules + timezone fix |
| v1.10.0 | 2026-08-18 | Recurring class schedules |
| v1.9.1 | 2026-08-18 | Policy upload size fix + Settings tab for employees |
| v1.9.0 | 2026-08-17 | Sandwich leave policy, per-month LoP with tail-anchored partial LoP, on-leave-today view |
| v1.8.1 | 2026-08-17 | Reporting To picker lists every employee |
| v1.8.0 | 2026-08-13 | Per-tab Administration permissions |
| v1.7.0 | 2026-08-11 | Leave/claim cancellation with approver sign-off + deletion audit log |
| v1.6.0 | 2026-08-05 | Optional department access on custom roles + name-only staff lookup |
| v1.5.0 | 2026-08-04 | Bulk student import via spreadsheet template |
| v1.4.0 | 2026-08-04 | Academics permission matrix authoritative + full searchable faculty pickers |
| v1.3.0 | 2026-08-03 | Academics RBAC enforcement, supervisor/HoD leave approval, mobile dashboard shell |
| v1.2.0 | 2026-07-25 | Pro-rata leave accrual by joining date + policy carry-forward toggle |
| v1.1.0 | 2026-07-22 | First production promotion from staging |
| v1.0.0 | 2026-05-11 | Phase 1 Complete — Centum Academy Dashboard |
