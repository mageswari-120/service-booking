-- Customer self-service: cancel and reschedule from the booking email.
--
-- Additive only. Every column has a default or is nullable, so this deploys
-- against the live database without touching a single existing row, and an
-- older build of the app keeps running against it unchanged.

-- Booking: reschedule bookkeeping.
--   icsSequence     revision of the .ics attachment. Calendar clients ignore an
--                   update whose SEQUENCE did not rise, so a second move needs
--                   a higher number than the first. Existing bookings have
--                   only ever sent SEQUENCE:0, so 0 is the correct backfill.
--   rescheduleCount moves made so far, against Service."maxReschedules".
--   rescheduledAt   when it was last moved; NULL = still at its original time.
ALTER TABLE "Booking" ADD COLUMN "icsSequence" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Booking" ADD COLUMN "rescheduleCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Booking" ADD COLUMN "rescheduledAt" TIMESTAMP(3);

-- Service: the per-service terms of self-service.
--   manageEnabled     off switch; the merchant takes changes by phone instead.
--   manageCutoffHours hours of notice required. NULL = the 24h default in
--                     manage-policy.ts, which is what the FAQ page promises.
--   maxReschedules    cap on moves per booking. NULL = unlimited.
ALTER TABLE "Service" ADD COLUMN "manageEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Service" ADD COLUMN "manageCutoffHours" INTEGER;
ALTER TABLE "Service" ADD COLUMN "maxReschedules" INTEGER;
