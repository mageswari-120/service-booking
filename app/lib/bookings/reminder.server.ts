import db from "../../db.server";
import { buildBookingIcs, ICS_FILENAME, icsContentType } from "../email/calendar";
import { renderBookingReminder } from "../email/booking-reminder";
import { sendEmail } from "../email/send.server";
import { resolveTimezone } from "../shop.server";
import { MAX_LEAD_HOURS, isReminderDue } from "./reminder";

/**
 * "Your appointment is coming up" emails.
 *
 * There is no in-memory queue: the Booking table IS the queue. Every pass
 * re-asks the database which bookings are due, so a restart mid-pass loses
 * nothing and the next pass picks up exactly where this one stopped. Each
 * booking is claimed with a conditional update before its email is sent, so
 * two overlapping passes — or two app instances — cannot send twice.
 *
 * A pass is driven either by the in-process scheduler (scheduler.server.ts) or
 * by an external cron hitting POST /tasks/reminders.
 */

export type ReminderResult =
  | { ok: true }
  | { ok: false; reason: "not-found" | "not-due" | "already-sent" | "send-failed"; error?: string };

/**
 * Send one booking's reminder. Claims it via reminderSentAt first, and
 * releases the claim if the send fails so a later pass can try again.
 */
export async function sendBookingReminder(bookingId: string, now = new Date()): Promise<ReminderResult> {
  const booking = await db.booking.findUnique({
    where: { id: bookingId },
    include: {
      service: { select: { title: true, timezone: true } },
      staff: { select: { name: true } },
      shop: { select: { domain: true, name: true, timezone: true, contactEmail: true, reminderLeadHours: true } },
    },
  });
  if (!booking) return { ok: false, reason: "not-found" };

  if (!isReminderDue({ ...booking, reminderLeadHours: booking.shop.reminderLeadHours }, now)) {
    return { ok: false, reason: booking.reminderSentAt ? "already-sent" : "not-due" };
  }

  const claimed = await db.booking.updateMany({
    where: { id: booking.id, reminderSentAt: null },
    data: { reminderSentAt: now },
  });
  if (!claimed.count) return { ok: false, reason: "already-sent" };

  const shopName = booking.shop.name || booking.shop.domain.replace(/\.myshopify\.com$/, "");
  const serviceTitle = booking.lineTitle ?? booking.service.title;
  // The customer's own zone when the storefront sent it, else the service's.
  const timezone = booking.customerTimezone ?? resolveTimezone(booking.service.timezone, booking.shop.timezone);

  const email = renderBookingReminder({
    shopName,
    serviceTitle,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    timezone,
    seats: booking.seats,
    staffName: booking.staff?.name ?? null,
    orderName: booking.shopifyOrderName,
    bookingId: booking.id,
    customerName: booking.customerName,
    now,
  });

  // The same event as the confirmation's file: same UID, and the booking's
  // current revision rather than a fixed 0 — after a reschedule the live event
  // is already at a higher SEQUENCE, and a lower one here would read as a
  // stale copy. A customer who deleted it can add it back, and nobody ends up
  // with two.
  const ics = buildBookingIcs({
    bookingId: booking.id,
    shopName,
    serviceTitle,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    seats: booking.seats,
    staffName: booking.staff?.name ?? null,
    orderName: booking.shopifyOrderName,
    organizerEmail: booking.shop.contactEmail,
    customerName: booking.customerName,
    customerEmail: booking.customerEmail,
    sequence: booking.icsSequence,
  });

  const sent = await sendEmail({
    to: booking.customerEmail!,
    subject: email.subject,
    html: email.html,
    text: email.text,
    replyTo: booking.shop.contactEmail,
    fromName: shopName,
    attachments: [{ filename: ICS_FILENAME, content: ics, contentType: icsContentType() }],
  });

  if (!sent.ok) {
    console.error(`[reminders] ${booking.id} not sent: ${sent.error}`);
    // Release the claim so the next pass retries, until the appointment starts.
    await db.booking.update({
      where: { id: booking.id },
      data: { reminderSentAt: null, reminderError: sent.error.slice(0, 500) },
    });
    return { ok: false, reason: "send-failed", error: sent.error };
  }

  if (booking.reminderError) {
    await db.booking.update({ where: { id: booking.id }, data: { reminderError: null } });
  }
  return { ok: true };
}

export interface ReminderPass {
  considered: number;
  sent: number;
  failed: number;
}

/**
 * One pass: send every reminder that is due.
 *
 * The query is bounded by MAX_LEAD_HOURS and by reminderSentAt, so it stays
 * small however long the booking table grows; the per-shop lead time is then
 * applied in isReminderDue.
 */
export async function runDueReminders(now = new Date()): Promise<ReminderPass> {
  const horizon = new Date(now.getTime() + MAX_LEAD_HOURS * 60 * 60 * 1000);

  const candidates = await db.booking.findMany({
    where: {
      status: "CONFIRMED",
      reminderSentAt: null,
      customerEmail: { not: null },
      startsAt: { gt: now, lte: horizon },
      shop: { uninstalledAt: null },
    },
    select: {
      id: true,
      startsAt: true,
      reminderSentAt: true,
      status: true,
      customerEmail: true,
      shop: { select: { reminderLeadHours: true } },
    },
    orderBy: { startsAt: "asc" },
    take: 500,
  });

  const due = candidates.filter((b) =>
    isReminderDue({ ...b, reminderLeadHours: b.shop.reminderLeadHours }, now),
  );

  let sent = 0;
  let failed = 0;
  for (const booking of due) {
    const result = await sendBookingReminder(booking.id, now);
    if (result.ok) sent += 1;
    else if (result.reason === "send-failed") failed += 1;
  }

  return { considered: candidates.length, sent, failed };
}
