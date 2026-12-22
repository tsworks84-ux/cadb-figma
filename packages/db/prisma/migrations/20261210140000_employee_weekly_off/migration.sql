-- Per-employee weekly off (0 = Sunday … 6 = Saturday). Default Sunday keeps every
-- existing employee on the rule that applied until now.
ALTER TABLE "Employee" ADD COLUMN "weeklyOffDay" INTEGER NOT NULL DEFAULT 0;

-- Weekly off snapshot on each leave; NULL = legacy (Sunday).
ALTER TABLE "LeaveApplication" ADD COLUMN "weeklyOffDay" INTEGER;
