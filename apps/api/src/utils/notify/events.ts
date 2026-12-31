/**
 * Every event the outbox can carry, and the Super-Admin toggle that gates it.
 *
 * `GLOBAL` is reserved: it is not an event anything emits, it is the master
 * switch checked alongside each real event. Both must be on for a channel to
 * produce a row.
 */

export const NOTIFY_EVENTS = [
  "LEAVE_APPLIED",
  "LEAVE_CANCEL_REQUESTED",
  "LEAVE_APPROVED",
  "LEAVE_REJECTED",
  "COMP_OFF_REQUESTED",
  "COMP_OFF_APPROVED",
  "COMP_OFF_REJECTED",
  "CLAIM_SUBMITTED",
  "CLAIM_CANCEL_REQUESTED",
  "CLAIM_APPROVED",
  "CLAIM_REJECTED",
  "CLAIM_PAID",
  "ANNOUNCEMENT_POSTED",
  "EXAM_TASKS_ASSIGNED",
  "EXAM_STAGE_DUE_SOON",
  "EXAM_STAGE_OVERDUE",
  "EXAM_APPROVAL_REQUESTED",
  "EXAM_APPROVAL_DECIDED",
  "EXAM_SCHEDULED",
  "EXAM_RESULTS_RELEASED",
  "VENDOR_REGISTERED",
  "VENDOR_PAYMENT_REQUESTED",
  "VENDOR_PAYMENT_APPROVED",
  "VENDOR_PAYMENT_REJECTED",
  "VENDOR_PAYMENT_PAID",
  "LOOP_TASK_ASSIGNED",
  "LOOP_TASK_SHARED",
  "LOOP_TASK_STATUS_CHANGED",
  "LOOP_TASK_COMMENTED",
  "LOOP_TASK_MENTIONED",
  "LOOP_TASK_DUE_SOON",
  "LOOP_TASK_OVERDUE",
  "LOOP_MEETING_INVITED",
  "LOOP_MEETING_CHANGED",
  "LOOP_MEETING_MINUTES",
] as const;

export type NotifyEvent = (typeof NOTIFY_EVENTS)[number];

export const GLOBAL_SETTING_KEY = "GLOBAL";

/** Every channel an event can be delivered on. */
export const NOTIFY_CHANNELS = ["EMAIL", "WHATSAPP", "IN_APP"] as const;
export type NotifyChannel = (typeof NOTIFY_CHANNELS)[number];

const ALL_CHANNELS: readonly NotifyChannel[] = NOTIFY_CHANNELS;

type EventMeta = {
  group: "Leaves" | "Comp-off" | "Claims" | "Announcements" | "Examinations" | "Vendors" | "Loop";
  label: string;
  audience: string;
  /**
   * Which channels this event may ever use. The Administration grid renders a
   * dash instead of a checkbox for the rest, so nobody toggles a switch that
   * cannot do anything.
   */
  channels: readonly NotifyChannel[];
};

/** Labels for the Administration grid, so the API and UI can't drift apart. */
export const EVENT_META: Record<NotifyEvent, EventMeta> = {
  LEAVE_APPLIED:          { group: "Leaves", label: "Leave applied",              audience: "Reporting manager, HR, Super Admin", channels: ALL_CHANNELS },
  LEAVE_CANCEL_REQUESTED: { group: "Leaves", label: "Leave cancellation request", audience: "Reporting manager, HR, Super Admin", channels: ALL_CHANNELS },
  LEAVE_APPROVED:         { group: "Leaves", label: "Leave approved",             audience: "The employee",                    channels: ALL_CHANNELS },
  LEAVE_REJECTED:         { group: "Leaves", label: "Leave rejected",             audience: "The employee",                    channels: ALL_CHANNELS },
  COMP_OFF_REQUESTED:     { group: "Comp-off", label: "Comp-off claimed",  audience: "Reporting manager, HR, Super Admin", channels: ALL_CHANNELS },
  COMP_OFF_APPROVED:      { group: "Comp-off", label: "Comp-off approved", audience: "The employee",                    channels: ALL_CHANNELS },
  COMP_OFF_REJECTED:      { group: "Comp-off", label: "Comp-off rejected", audience: "The employee",                    channels: ALL_CHANNELS },
  CLAIM_SUBMITTED:        { group: "Claims", label: "Claim submitted",            audience: "Reporting manager, HR, Super Admin", channels: ALL_CHANNELS },
  CLAIM_CANCEL_REQUESTED: { group: "Claims", label: "Claim cancellation request", audience: "Reporting manager, HR, Super Admin", channels: ALL_CHANNELS },
  CLAIM_APPROVED:         { group: "Claims", label: "Claim approved",             audience: "The employee",                    channels: ALL_CHANNELS },
  CLAIM_REJECTED:         { group: "Claims", label: "Claim rejected",             audience: "The employee",                    channels: ALL_CHANNELS },
  CLAIM_PAID:             { group: "Claims", label: "Claim paid out",             audience: "The employee",                    channels: ALL_CHANNELS },
  // Bell only. A notice already reaches everyone on the Notice Board, so
  // mailing all staff on every announcement would be a new kind of spam.
  ANNOUNCEMENT_POSTED:    { group: "Announcements", label: "Announcement published", audience: "Everyone",                     channels: ["IN_APP"] },
  // Exam operations. Staff notices go to the stage owner (overdue also to the
  // exam's Controller and Executive). Student notices are email-only and go to
  // the student and their parents; they ship switched off (see the migration).
  EXAM_TASKS_ASSIGNED:    { group: "Examinations", label: "Exam tasks assigned",     audience: "Stage owner",                          channels: ["EMAIL", "IN_APP"] },
  EXAM_STAGE_DUE_SOON:    { group: "Examinations", label: "Exam task due in 2 days", audience: "Stage owner",                          channels: ["EMAIL", "IN_APP"] },
  EXAM_STAGE_OVERDUE:     { group: "Examinations", label: "Exam task overdue",       audience: "Stage owner, Controller, Executive",   channels: ["EMAIL", "IN_APP"] },
  EXAM_APPROVAL_REQUESTED: { group: "Examinations", label: "Exam stage awaiting approval", audience: "Approver (subject head / Controller)", channels: ["EMAIL", "IN_APP"] },
  EXAM_APPROVAL_DECIDED:  { group: "Examinations", label: "Exam stage approved / sent back", audience: "Stage owner",            channels: ["EMAIL", "IN_APP"] },
  EXAM_SCHEDULED:         { group: "Examinations", label: "Exam notice to students", audience: "Students and parents",                 channels: ["EMAIL"] },
  EXAM_RESULTS_RELEASED:  { group: "Examinations", label: "Results to students",     audience: "Students and parents",                 channels: ["EMAIL"] },
  // Vendor management. Recipients come from the permission matrix: whoever holds
  // the approving grant (Super Admins only when nobody else does), and Accounts
  // (VENDOR_PAYMENTS edit) once a request is cleared for payment.
  VENDOR_REGISTERED:        { group: "Vendors", label: "Vendor awaiting approval",      audience: "Vendor approvers",                      channels: ["EMAIL", "IN_APP"] },
  VENDOR_PAYMENT_REQUESTED: { group: "Vendors", label: "Vendor payment awaiting approval", audience: "Payment approvers",                 channels: ["EMAIL", "IN_APP"] },
  VENDOR_PAYMENT_APPROVED:  { group: "Vendors", label: "Vendor payment cleared for payment", audience: "Requester, Accounts",            channels: ["EMAIL", "IN_APP"] },
  VENDOR_PAYMENT_REJECTED:  { group: "Vendors", label: "Vendor payment rejected",       audience: "Requester",                             channels: ["EMAIL", "IN_APP"] },
  VENDOR_PAYMENT_PAID:      { group: "Vendors", label: "Vendor paid in full",           audience: "Requester",                             channels: ["EMAIL", "IN_APP"] },
  // Loop (tasks). Nobody is told about their own action, and private tasks
  // notify no one. Status changes and comments are bell-only: on a busy task
  // they would otherwise flood inboxes.
  LOOP_TASK_ASSIGNED:       { group: "Loop", label: "Task assigned to you",       audience: "New assignees",                       channels: ["EMAIL", "IN_APP"] },
  LOOP_TASK_SHARED:         { group: "Loop", label: "Added as stakeholder",       audience: "New stakeholders",                    channels: ["EMAIL", "IN_APP"] },
  LOOP_TASK_STATUS_CHANGED: { group: "Loop", label: "Task status changed",        audience: "Owner, assignees, stakeholders",      channels: ["IN_APP"] },
  LOOP_TASK_COMMENTED:      { group: "Loop", label: "New comment on a task",      audience: "Owner, assignees, stakeholders",      channels: ["IN_APP"] },
  LOOP_TASK_MENTIONED:      { group: "Loop", label: "Mentioned in a comment",     audience: "The person mentioned",                channels: ["EMAIL", "IN_APP"] },
  LOOP_TASK_DUE_SOON:       { group: "Loop", label: "Task due within 24 hours",   audience: "Assignees",                           channels: ["EMAIL", "IN_APP"] },
  LOOP_TASK_OVERDUE:        { group: "Loop", label: "Task overdue",               audience: "Assignees, owner",                    channels: ["EMAIL", "IN_APP"] },
  LOOP_MEETING_INVITED:     { group: "Loop", label: "Invited to a meeting",       audience: "New attendees",                       channels: ["EMAIL", "IN_APP"] },
  LOOP_MEETING_CHANGED:     { group: "Loop", label: "Meeting rescheduled or cancelled", audience: "Attendees",                     channels: ["EMAIL", "IN_APP"] },
  LOOP_MEETING_MINUTES:     { group: "Loop", label: "Meeting minutes posted",     audience: "Attendees",                           channels: ["IN_APP"] },
};

/** Events whose notice goes back to the person who raised the request. */
export const GOES_TO_APPLICANT: ReadonlySet<NotifyEvent> = new Set<NotifyEvent>([
  "LEAVE_APPROVED",
  "LEAVE_REJECTED",
  "COMP_OFF_APPROVED",
  "COMP_OFF_REJECTED",
  "CLAIM_APPROVED",
  "CLAIM_REJECTED",
  "CLAIM_PAID",
]);

/**
 * Approval-chain events whose EMAIL a recipient can mute for themselves from
 * Settings, and the Employee flag that does it. Only notices about someone
 * else's request are listed — nobody can mute word of their own leave being
 * decided. Comp-off rides on the leave switch: to a manager it is a leave
 * request like any other.
 */
export const TEAM_ALERT_PREF: Partial<Record<NotifyEvent, "emailTeamLeaveAlerts" | "emailTeamClaimAlerts">> = {
  LEAVE_APPLIED:          "emailTeamLeaveAlerts",
  LEAVE_CANCEL_REQUESTED: "emailTeamLeaveAlerts",
  COMP_OFF_REQUESTED:     "emailTeamLeaveAlerts",
  CLAIM_SUBMITTED:        "emailTeamClaimAlerts",
  CLAIM_CANCEL_REQUESTED: "emailTeamClaimAlerts",
};
