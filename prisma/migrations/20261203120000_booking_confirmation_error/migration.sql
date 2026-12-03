-- Booking: why the last confirmation email failed, shown on the admin Bookings page.
ALTER TABLE "Booking" ADD COLUMN "confirmationError" TEXT;
