-- CreateEnum
CREATE TYPE "LoopTaskStatus" AS ENUM ('TODO', 'IN_PROGRESS', 'BLOCKED', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LoopMemberRole" AS ENUM ('ASSIGNEE', 'STAKEHOLDER');

-- CreateTable
CREATE TABLE "LoopTask" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "LoopTaskStatus" NOT NULL DEFAULT 'TODO',
    "priority" "TaskPriority" NOT NULL DEFAULT 'MEDIUM',
    "dueDate" TIMESTAMP(3),
    "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    "category" TEXT,
    "ownerId" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3),
    "reminderType" "ReminderType" NOT NULL DEFAULT 'NONE',
    "reminderAt" TIMESTAMP(3),
    "googleEventId" TEXT,
    "dueSoonSentAt" TIMESTAMP(3),
    "overdueSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LoopTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoopTaskMember" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "role" "LoopMemberRole" NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoopTaskMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoopComment" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "parentId" TEXT,
    "mentionIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "editedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoopComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoopActivity" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "actorId" TEXT,
    "type" TEXT NOT NULL,
    "data" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoopActivity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoopAttachment" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "uploadedById" TEXT,
    "url" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "size" INTEGER,
    "mimeType" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoopAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LoopTask_ownerId_idx" ON "LoopTask"("ownerId");

-- CreateIndex
CREATE INDEX "LoopTask_status_idx" ON "LoopTask"("status");

-- CreateIndex
CREATE INDEX "LoopTask_dueDate_idx" ON "LoopTask"("dueDate");

-- CreateIndex
CREATE INDEX "LoopTask_isPrivate_idx" ON "LoopTask"("isPrivate");

-- CreateIndex
CREATE INDEX "LoopTaskMember_employeeId_role_idx" ON "LoopTaskMember"("employeeId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "LoopTaskMember_taskId_employeeId_key" ON "LoopTaskMember"("taskId", "employeeId");

-- CreateIndex
CREATE INDEX "LoopComment_taskId_idx" ON "LoopComment"("taskId");

-- CreateIndex
CREATE INDEX "LoopActivity_taskId_createdAt_idx" ON "LoopActivity"("taskId", "createdAt");

-- CreateIndex
CREATE INDEX "LoopAttachment_taskId_idx" ON "LoopAttachment"("taskId");

-- CreateIndex
CREATE INDEX "LoopAttachment_url_idx" ON "LoopAttachment"("url");

-- AddForeignKey
ALTER TABLE "LoopTask" ADD CONSTRAINT "LoopTask_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoopTaskMember" ADD CONSTRAINT "LoopTaskMember_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "LoopTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoopTaskMember" ADD CONSTRAINT "LoopTaskMember_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoopComment" ADD CONSTRAINT "LoopComment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "LoopTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoopComment" ADD CONSTRAINT "LoopComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoopComment" ADD CONSTRAINT "LoopComment_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "LoopComment"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "LoopActivity" ADD CONSTRAINT "LoopActivity_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "LoopTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoopActivity" ADD CONSTRAINT "LoopActivity_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoopAttachment" ADD CONSTRAINT "LoopAttachment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "LoopTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoopAttachment" ADD CONSTRAINT "LoopAttachment_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ─── Carry existing work into Loop ─────────────────────────────────────────
-- Old Task / TaskComment / PersonalTodo tables are left untouched (rollback);
-- rows keep their ids so this is traceable. Both due-date stamps are set so
-- the first sweep after deploy does not alert everyone about old deadlines.

-- Manager-assigned tasks → shared Loop tasks (assigner = owner, assignee = assignee)
INSERT INTO "LoopTask" ("id", "title", "description", "status", "priority", "dueDate", "isPrivate",
                        "ownerId", "completedAt", "dueSoonSentAt", "overdueSentAt", "createdAt", "updatedAt")
SELECT t."id", t."title", t."description",
       CASE t."status" WHEN 'OPEN' THEN 'TODO' WHEN 'IN_PROGRESS' THEN 'IN_PROGRESS'
                       WHEN 'COMPLETED' THEN 'DONE' ELSE 'CANCELLED' END::"LoopTaskStatus",
       t."priority", t."dueDate", false,
       t."assignedById",
       CASE WHEN t."status" = 'COMPLETED' THEN t."updatedAt" END,
       now(), now(), t."createdAt", t."updatedAt"
FROM "Task" t;

-- Old task due dates are calendar dates saved as midnight UTC (05:30 IST). In Loop a
-- date-only deadline means the end of that day in IST (23:59:59 IST = 18:29:59 UTC).
UPDATE "LoopTask" SET "dueDate" = date_trunc('day', "dueDate") + interval '18 hours 29 minutes 59 seconds'
WHERE "isPrivate" = false AND "dueDate"::time = '00:00:00';

INSERT INTO "LoopTaskMember" ("id", "taskId", "employeeId", "role", "addedAt")
SELECT 'mig_m_' || t."id", t."id", t."assignedToId", 'ASSIGNEE', t."assignedDate"
FROM "Task" t;

INSERT INTO "LoopAttachment" ("id", "taskId", "uploadedById", "url", "name", "createdAt")
SELECT 'mig_a_' || t."id", t."id", t."assignedById", t."attachmentUrl", COALESCE(t."attachmentName", 'Attachment'), t."createdAt"
FROM "Task" t
WHERE t."attachmentUrl" IS NOT NULL;

INSERT INTO "LoopComment" ("id", "taskId", "authorId", "body", "parentId", "createdAt")
SELECT c."id", c."taskId", c."authorId", c."body", c."parentId", c."createdAt"
FROM "TaskComment" c;

INSERT INTO "LoopActivity" ("id", "taskId", "actorId", "type", "data", "createdAt")
SELECT 'mig_l_' || t."id", t."id", t."assignedById", 'IMPORTED', '{"from":"Task"}'::jsonb, t."createdAt"
FROM "Task" t;

-- Personal to-dos → private Loop tasks (owner is also the only assignee)
INSERT INTO "LoopTask" ("id", "title", "description", "status", "priority", "dueDate", "isPrivate", "category",
                        "ownerId", "completedAt", "reminderType", "reminderAt", "googleEventId",
                        "dueSoonSentAt", "overdueSentAt", "createdAt", "updatedAt")
SELECT p."id", p."title", p."description",
       CASE WHEN p."completed" THEN 'DONE' ELSE 'TODO' END::"LoopTaskStatus",
       p."priority"::text::"TaskPriority", p."dueDate", true, p."category",
       p."employeeId", p."completedAt", p."reminderType", p."reminderAt", p."googleEventId",
       now(), now(), p."createdAt", p."updatedAt"
FROM "PersonalTodo" p;

INSERT INTO "LoopTaskMember" ("id", "taskId", "employeeId", "role", "addedAt")
SELECT 'mig_m_' || p."id", p."id", p."employeeId", 'ASSIGNEE', p."createdAt"
FROM "PersonalTodo" p;

INSERT INTO "LoopActivity" ("id", "taskId", "actorId", "type", "data", "createdAt")
SELECT 'mig_l_' || p."id", p."id", p."employeeId", 'IMPORTED', '{"from":"PersonalTodo"}'::jsonb, p."createdAt"
FROM "PersonalTodo" p;
