-- CreateTable
CREATE TABLE "EmployeePermissionGrant" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "canView" BOOLEAN NOT NULL DEFAULT false,
    "canCreate" BOOLEAN NOT NULL DEFAULT false,
    "canEdit" BOOLEAN NOT NULL DEFAULT false,
    "grantedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EmployeePermissionGrant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmployeePermissionGrant_module_idx" ON "EmployeePermissionGrant"("module");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeePermissionGrant_employeeId_module_key" ON "EmployeePermissionGrant"("employeeId", "module");

-- AddForeignKey
ALTER TABLE "EmployeePermissionGrant" ADD CONSTRAINT "EmployeePermissionGrant_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
