-- CreateEnum
CREATE TYPE "FacultyCategory" AS ENUM ('JEE_MAIN', 'JEE_ADVANCED', 'NEET', 'FOUNDATION');

-- AlterTable
ALTER TABLE "Employee" ADD COLUMN "facultyCategories" "FacultyCategory"[] DEFAULT ARRAY[]::"FacultyCategory"[];
