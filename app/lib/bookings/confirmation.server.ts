import db from "../../db.server";
import { parseAnswers } from "../booking/details";
import { policyFor, type ManagePolicySource } from "./manage-policy";
import { limitsFor } from "../plan/plans";
import { manageUrls } from "./manage-token";
import { buildBookingIcs, ICS_FILENAME, icsContentType } from "../email/calendar";
import { renderBookingConfirmation } from "../email/booking-confirmation";
import { sendEmail } from "../email/send.server";
import { resolveTimezone } from "../shop.server";

const SHOP_NAME_QUERY = `#graphql
  query ServiceBookingShopName { shop { name } }
`;

type GraphqlClient = { graphql: (query: string) => Promise<Response> } | null | undefined;

/** The store's display name, falling back to the myshopify handle. */
export async function lookupShopName(shopDomain: string, admin: GraphqlClient): Promise<string> {
  const fallback = shopDomain.replace(/\.myshopify\.com$/, "");
  if (!admin) return fallback;
  try {
    const res = await admin.graphql(SHOP_NAME_QUERY);
    const body = (await res.json()) as { data?: { shop?: { name?: string } } };
    return body.data?.shop?.name || fallback;
  } catch (error) {
    console.error(`[bookings] shop name lookup failed for ${shopDomain}`, error);
    return fallback;
  }
}

/**
 * The self-service links for one booking's email, or null when the service has
 * them switched off. Null is also returned when BOOKING_MANAGE_SECRET is not
 * set: a booking email that reaches the customer without links is a smaller
 * failure than one that doesn't reach them at all.
 */
function manageLinks(
  shopDomain: string,
  bookingId: string,
  service: ManagePolicySource,
  planHandle: string | null,
): { reschedule: string; cancel: string; cutoffHours: number } | null {
  const policy = policyFor(service, limitsFor(planHandle).selfService);
  if (!policy.enabled) return null;
  try {
    const urls = manageUrls(shopDomain, bookingId);
    return { reschedule: urls.reschedule, cancel: urls.cancel, cutoffHours: policy.cutoffHours };
  } catch (error) {
    console.error(`[bookings] manage links omitted for ${bookingId}`, error);
    return null;
  }
}

export type ConfirmationResult =
  | { ok: true }
  | { ok: false; reason: "not-found" | "not-eligible" | "already-sent" | "send-failed"; error?: string };

/**
 * Send the customer's "Your Upcoming Booking" email for one booking.
 *
 * Claims the booking via confirmationSentAt before sending, so concurrent
 * webhook retries can't send twice; releases the claim if the send fails so
 * the merchant can resend it from the Bookings page.
 *
 * `force` (manual resend from the admin) sends even if one was sent before.
 */
export async function sendBookingConfirmation(
  bookingId: string,
  opts: { shopName: string; force?: boolean },
): Promise<ConfirmationResult> {
  const booking = await db.booking.findUnique({
    where: { id: bookingId },
    include: {
      service: {
        select: {
          title: true,
          timezone: true,
          manageEnabled: true,
          manageCutoffHours: true,
          maxReschedules: true,
        },
      },
      staff: { select: { name: true } },
      shop: { select: { domain: true, timezone: true, contactEmail: true, planHandle: true } },
    },
  });
  if (!booking) return { ok: false, reason: "not-found" };
  if (booking.status !== "CONFIRMED" || !booking.customerEmail) return { ok: false, reason: "not-eligible" };

  const previous = booking.confirmationSentAt;
  const claimed = await db.booking.updateMany({
    where: opts.force ? { id: booking.id } : { id: booking.id, confirmationSentAt: null },
    // A send in progress isn't a failure: the error is set again if it fails.
    data: { confirmationSentAt: new Date(), confirmationError: null },
  });
  if (!claimed.count) return { ok: false, reason: "already-sent" };

  const email = renderBookingConfirmation({
    shopName: opts.shopName,
    // What the customer bought, as named at checkout; older bookings use the service.
    serviceTitle: booking.lineTitle ?? booking.service.title,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    // The customer's own zone when the storefront sent it, else the service's.
    timezone: booking.customerTimezone ?? resolveTimezone(booking.service.timezone, booking.shop.timezone),
    seats: booking.seats,
    staffName: booking.staff?.name ?? null,
    orderName: booking.shopifyOrderName,
    bookingId: booking.id,
    customerName: booking.customerName,
    answers: parseAnswers(booking.intakeAnswers),
    signed: !!booking.signaturePng,
    // The "change the time" / "cancel" links, when the merchant allows
    // self-service for this service. This is the only place the customer is
    // given them, so a service with it switched off simply gets the old
    // "reply to this email" footer.
    manage: manageLinks(booking.shop.domain, booking.id, booking.service, booking.shop.planHandle),
  });
  // Attached so the appointment goes straight into the customer's calendar.
  const ics = buildBookingIcs({
    bookingId: booking.id,
    shopName: opts.shopName,
    serviceTitle: booking.lineTitle ?? booking.service.title,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    seats: booking.seats,
    staffName: booking.staff?.name ?? null,
    orderName: booking.shopifyOrderName,
    organizerEmail: booking.shop.contactEmail,
    customerName: booking.customerName,
    customerEmail: booking.customerEmail,
    // Rises on every reschedule, so a calendar client applies this update
    // instead of ignoring it as a repeat of one it already has.
    sequence: booking.icsSequence,
  });

  const sent = await sendEmail({
    to: booking.customerEmail,
    subject: email.subject,
    html: email.html,
    text: email.text,
    // The customer replies to the merchant, not to us.
    replyTo: booking.shop.contactEmail,
    fromName: opts.shopName,
    attachments: [{ filename: ICS_FILENAME, content: ics, contentType: icsContentType() }],
  });
  if (!sent.ok) {
    console.error(`[bookings] confirmation email for ${booking.id} not sent: ${sent.error}`);
    await db.booking.update({
      where: { id: booking.id },
      // The reason shows under "Not sent" on the admin Bookings page.
      data: { confirmationSentAt: previous, confirmationError: sent.error.slice(0, 500) },
    });
    return { ok: false, reason: "send-failed", error: sent.error };
  }
  return { ok: true };
}
