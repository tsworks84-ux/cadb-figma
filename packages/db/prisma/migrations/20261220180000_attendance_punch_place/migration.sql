-- Place name/address shown next to each punch. Additive, nullable.
ALTER TABLE "AttendancePunch" ADD COLUMN "placeName" TEXT,
ADD COLUMN "placeAddress" TEXT;
