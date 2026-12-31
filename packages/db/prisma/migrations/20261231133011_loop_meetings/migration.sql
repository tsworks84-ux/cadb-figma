-- CreateEnum
CREATE TYPE "LoopMeetingStatus" AS ENUM ('SCHEDULED', 'HELD', 'CANCELLED');

-- AlterTable
ALTER TABLE "LoopTask" ADD COLUMN     "meetingId" TEXT;

-- CreateTable
CREATE TABLE "LoopMeeting" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "location" TEXT,
    "agenda" TEXT,
    "minutes" TEXT,
    "decisions" TEXT,
    "status" "LoopMeetingStatus" NOT NULL DEFAULT 'SCHEDULED',
    "seriesId" TEXT,
    "organizerId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LoopMeeting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LoopMeetingAttendee" (
    "id" TEXT NOT NULL,
    "meetingId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "isNoteTaker" BOOLEAN NOT NULL DEFAULT false,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoopMeetingAttendee_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LoopMeeting_organizerId_idx" ON "LoopMeeting"("organizerId");

-- CreateIndex
CREATE INDEX "LoopMeeting_startsAt_idx" ON "LoopMeeting"("startsAt");

-- CreateIndex
CREATE INDEX "LoopMeeting_seriesId_idx" ON "LoopMeeting"("seriesId");

-- CreateIndex
CREATE INDEX "LoopMeetingAttendee_employeeId_idx" ON "LoopMeetingAttendee"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "LoopMeetingAttendee_meetingId_employeeId_key" ON "LoopMeetingAttendee"("meetingId", "employeeId");

-- CreateIndex
CREATE INDEX "LoopTask_meetingId_idx" ON "LoopTask"("meetingId");

-- AddForeignKey
ALTER TABLE "LoopMeeting" ADD CONSTRAINT "LoopMeeting_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoopMeetingAttendee" ADD CONSTRAINT "LoopMeetingAttendee_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "LoopMeeting"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoopMeetingAttendee" ADD CONSTRAINT "LoopMeetingAttendee_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoopTask" ADD CONSTRAINT "LoopTask_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "LoopMeeting"("id") ON DELETE SET NULL ON UPDATE CASCADE;
