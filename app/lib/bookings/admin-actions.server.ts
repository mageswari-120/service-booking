import type { AdminApiContext } from "@shopify/shopify-app-remix/server";

import db from "../../db.server";
import { getOrCreateShop } from "../shop.server";
import { cancelBooking } from "./cancel.server";
import { lookupShopName, sendBookingConfirmation } from "./confirmation.server";

/**
 * The two things a merchant does to a single booking from the admin: cancel
 * it, or (re)send its confirmation email.
 *
 * Shared by the Bookings list and the Calendar, which offer the same two
 * buttons. Keeping one copy matters beyond tidiness: the shop-ownership check
 * below is the only thing stopping one store's admin from acting on another
 * store's booking by id, and a second copy of this is a second chance to leave
 * it out.
 */

export type BookingActionResult =
  | { ok: true; message?: string; warning?: boolean }
  | { ok: false; error: string };

export const BOOKING_ACTION_INTENTS = ["resend-confirmation", "cancel-booking"] as const;

export type BookingActionIntent = (typeof BOOKING_ACTION_INTENTS)[number];

export function isBookingActionIntent(value: unknown): value is BookingActionIntent {
  return typeof value === "string" && (BOOKING_ACTION_INTENTS as readonly string[]).includes(value);
}

/**
 * Run one booking action on behalf of the authenticated merchant.
 *
 * `admin` and `shopDomain` come from `authenticate.admin(request)`, so the
 * caller has already proved who it is; this only has to prove that the booking
 * belongs to them.
 */
export async function runBookingAction(
  intent: BookingActionIntent,
  bookingId: string,
  context: { admin: AdminApiContext; shopDomain: string },
): Promise<BookingActionResult> {
  const { admin, shopDomain } = context;
  const shop = await getOrCreateShop(shopDomain, admin);

  // Only this shop's bookings: ids are guessable cuids, and the id arrives in
  // a form field.
  const owned = await db.booking.findFirst({
    where: { id: bookingId, shopId: shop.id },
    select: { id: true },
  });
  if (!owned) return { ok: false, error: "Booking not found" };

  const shopName = await lookupShopName(shopDomain, admin);

  if (intent === "cancel-booking") {
    // Only the booking: a refund is done on the order, in Shopify.
    const cancelled = await cancelBooking(bookingId, { shopName, notify: true });
    if (!cancelled.ok) {
      return {
        ok: false,
        error:
          cancelled.reason === "already-cancelled"
            ? "Booking is already cancelled"
            : "Booking not found",
      };
    }
    if (cancelled.emailed) return { ok: true, message: "Booking cancelled · email sent" };
    if (cancelled.emailError) {
      return {
        ok: true,
        warning: true,
        message: `Booking cancelled · email not sent: ${cancelled.emailError}`,
      };
    }
    return { ok: true, message: "Booking cancelled" };
  }

  const result = await sendBookingConfirmation(bookingId, { shopName, force: true });
  if (result.ok) return { ok: true, message: "Confirmation email sent" };
  if (result.reason === "not-eligible") {
    return { ok: false, error: "Only confirmed bookings with an email can be sent" };
  }
  return { ok: false, error: result.error ?? "Email could not be sent" };
}
