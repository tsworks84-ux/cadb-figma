-- CreateEnum
CREATE TYPE "AttendanceMode" AS ENUM ('FACULTY', 'FIXED_HOURS', 'REMOTE');

-- CreateEnum
CREATE TYPE "AttendancePunchType" AS ENUM ('IN', 'OUT', 'PUNCH');

-- CreateEnum
CREATE TYPE "AttendanceSource" AS ENUM ('WHATSAPP', 'MANUAL');

-- AlterTable
ALTER TABLE "Centre" ADD COLUMN     "defaultInTime" TEXT,
ADD COLUMN     "defaultOutTime" TEXT,
ADD COLUMN     "geofenceRadiusM" INTEGER NOT NULL DEFAULT 200,
ADD COLUMN     "latitude" DOUBLE PRECISION,
ADD COLUMN     "longitude" DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "Employee" ADD COLUMN     "attendanceInTime" TEXT,
ADD COLUMN     "attendanceMode" "AttendanceMode",
ADD COLUMN     "attendanceOutTime" TEXT;

-- CreateTable
CREATE TABLE "AttendancePunch" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "type" "AttendancePunchType" NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "centreId" TEXT,
    "distanceM" INTEGER,
    "offSite" BOOLEAN NOT NULL DEFAULT false,
    "flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "source" "AttendanceSource" NOT NULL DEFAULT 'WHATSAPP',
    "waMessageId" TEXT,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendancePunch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AttendanceConversation" (
    "phone" TEXT NOT NULL,
    "employeeId" TEXT,
    "pendingAction" "AttendancePunchType",
    "pendingSince" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastMessageId" TEXT,
    "lastInboundAt" TIMESTAMP(3),
    "reminderSentAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AttendanceConversation_pkey" PRIMARY KEY ("phone")
);

-- CreateTable
CREATE TABLE "AttendanceFailure" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT,
    "phone" TEXT NOT NULL,
    "action" "AttendancePunchType",
    "reason" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AttendanceFailure_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AttendancePunch_waMessageId_key" ON "AttendancePunch"("waMessageId");

-- CreateIndex
CREATE INDEX "AttendancePunch_employeeId_date_idx" ON "AttendancePunch"("employeeId", "date");

-- CreateIndex
CREATE INDEX "AttendancePunch_date_idx" ON "AttendancePunch"("date");

-- CreateIndex
CREATE INDEX "AttendanceFailure_createdAt_idx" ON "AttendanceFailure"("createdAt");

-- CreateIndex
CREATE INDEX "AttendanceFailure_employeeId_idx" ON "AttendanceFailure"("employeeId");

-- AddForeignKey
ALTER TABLE "AttendancePunch" ADD CONSTRAINT "AttendancePunch_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendancePunch" ADD CONSTRAINT "AttendancePunch_centreId_fkey" FOREIGN KEY ("centreId") REFERENCES "Centre"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendancePunch" ADD CONSTRAINT "AttendancePunch_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AttendanceFailure" ADD CONSTRAINT "AttendanceFailure_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE SET NULL ON UPDATE CASCADE;
