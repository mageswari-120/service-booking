import db from "../../db.server";
import { renderBookingCancellation } from "../email/booking-cancellation";
import { sendEmail } from "../email/send.server";
import { resolveTimezone } from "../shop.server";

export type CancelResult =
  | { ok: true; emailed: boolean; emailError?: string }
  | { ok: false; reason: "not-found" | "already-cancelled" };

/**
 * Cancel one booking: it stops counting against its slot and staff member
 * (only CONFIRMED bookings do), and with `notify` the customer gets the
 * "Your Booking Is Cancelled" email. Only the booking changes: refunding or
 * cancelling the Shopify order stays with the merchant, in Shopify.
 *
 * The status change is one conditional update, so two clicks (or a click and
 * the orders/cancelled webhook) can't cancel — and email — twice. A failed
 * email doesn't undo the cancellation; the reason comes back in `emailError`.
 */
export async function cancelBooking(
  bookingId: string,
  opts: { shopName: string; notify: boolean },
): Promise<CancelResult> {
  const claimed = await db.booking.updateMany({
    where: { id: bookingId, status: { in: ["CONFIRMED", "CONFLICT"] } },
    data: { status: "CANCELLED", cancelledAt: new Date() },
  });
  if (!claimed.count) {
    const exists = await db.booking.count({ where: { id: bookingId } });
    return { ok: false, reason: exists ? "already-cancelled" : "not-found" };
  }
  if (!opts.notify) return { ok: true, emailed: false };

  const booking = await db.booking.findUnique({
    where: { id: bookingId },
    include: {
      service: { select: { title: true, timezone: true } },
      staff: { select: { name: true } },
      shop: { select: { timezone: true, contactEmail: true } },
    },
  });
  if (!booking?.customerEmail) return { ok: true, emailed: false };

  const email = renderBookingCancellation({
    shopName: opts.shopName,
    // Named as at checkout, in the customer's own zone (as the confirmation).
    serviceTitle: booking.lineTitle ?? booking.service.title,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    timezone: booking.customerTimezone ?? resolveTimezone(booking.service.timezone, booking.shop.timezone),
    seats: booking.seats,
    staffName: booking.staff?.name ?? null,
    orderName: booking.shopifyOrderName,
    bookingId: booking.id,
    customerName: booking.customerName,
  });
  const sent = await sendEmail({
    to: booking.customerEmail,
    subject: email.subject,
    html: email.html,
    text: email.text,
    replyTo: booking.shop.contactEmail,
  });
  if (!sent.ok) {
    console.error(`[bookings] cancellation email for ${booking.id} not sent: ${sent.error}`);
    return { ok: true, emailed: false, emailError: sent.error };
  }
  return { ok: true, emailed: true };
}

/** orders/cancelled: cancel every still-active booking of that order and email each customer. */
export async function cancelBookingsForOrder(shopDomain: string, orderGid: string, shopName: string) {
  const bookings = await db.booking.findMany({
    where: {
      shopifyOrderId: orderGid,
      shop: { domain: shopDomain },
      status: { in: ["CONFIRMED", "CONFLICT"] },
    },
    select: { id: true },
  });
  const results: CancelResult[] = [];
  for (const { id } of bookings) results.push(await cancelBooking(id, { shopName, notify: true }));
  return results;
}
