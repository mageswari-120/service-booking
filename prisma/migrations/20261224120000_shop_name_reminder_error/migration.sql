-- Shop.name: the store's display name, so background work (reminder emails)
-- can name the shop without an Admin API call. Backfilled the next time each
-- merchant opens the app; until then the code falls back to the myshopify
-- handle.
ALTER TABLE "Shop" ADD COLUMN "name" TEXT;

-- Booking.reminderError: why the last reminder email failed, mirroring
-- confirmationError. Cleared once the reminder is sent.
ALTER TABLE "Booking" ADD COLUMN "reminderError" TEXT;

-- Reminder passes ask for CONFIRMED bookings that start soon and have no
-- reminder yet. Without this they scan the whole table on every pass.
CREATE INDEX "Booking_reminderSentAt_startsAt_idx" ON "Booking" ("reminderSentAt", "startsAt");
