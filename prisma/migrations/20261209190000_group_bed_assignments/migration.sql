-- Additive migration: existing reservations and physical bed fields remain untouched.
CREATE TABLE "BookingBedAssignment" (
  "id" TEXT NOT NULL,
  "bookingId" TEXT NOT NULL,
  "bedNumber" INTEGER NOT NULL,
  "bedLevel" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BookingBedAssignment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BookingBedAssignment_valid_number" CHECK ("bedNumber" > 0),
  CONSTRAINT "BookingBedAssignment_valid_level" CHECK ("bedLevel" IN ('BAIXA','MEDIA','ALTA'))
);
CREATE UNIQUE INDEX "BookingBedAssignment_bookingId_bedNumber_bedLevel_key" ON "BookingBedAssignment"("bookingId","bedNumber","bedLevel");
CREATE INDEX "BookingBedAssignment_bedNumber_bedLevel_idx" ON "BookingBedAssignment"("bedNumber","bedLevel");
ALTER TABLE "BookingBedAssignment" ADD CONSTRAINT "BookingBedAssignment_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "BookingLead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
