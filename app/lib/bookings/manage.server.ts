import db from "../../db.server";
import { bookableInclude, buildSlotParams, toBookableService } from "../booking/context.server";
import { computeSlots } from "../slots/engine";
import { cancelBooking, sendCancellationEmail } from "./cancel.server";
import { sendBookingConfirmation } from "./confirmation.server";
import { policyFor } from "./manage-policy";
import { limitsFor } from "../plan/plans";
import { manageSecret } from "./manage-token";
import type { ManageBooking, ManageDeps, MoveOutcome } from "./manage";

/**
 * The I/O behind manage.ts: database reads, the transactional move, and the
 * emails. manage.ts holds the rules and imports none of this, so the rules
 * are tested without a database.
 */

/** The relations loadBooking needs. */
const manageInclude = {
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
  shop: { select: { domain: true, name: true, timezone: true, planHandle: true } },
} as const;

/** The booking as the manage page sees it. */
async function loadBooking(bookingId: string): Promise<ManageBooking | null> {
  const booking = await db.booking.findUnique({
    where: { id: bookingId },
    include: manageInclude,
  });
  if (!booking) return null;

  return {
    id: booking.id,
    status: booking.status,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    // The booking's own length, not the service's current duration: a merchant
    // who shortens a service later must not silently shorten appointments
    // already sold at the old length.
    durationMinutes: Math.round((booking.endsAt.getTime() - booking.startsAt.getTime()) / 60_000),
    // Named as at checkout, as the confirmation email names it.
    serviceTitle: booking.lineTitle ?? booking.service.title,
    timezone:
      booking.customerTimezone ?? booking.service.timezone ?? booking.shop.timezone ?? "UTC",
    seats: booking.seats,
    staffName: booking.staff?.name ?? null,
    orderName: booking.shopifyOrderName,
    rescheduleCount: booking.rescheduleCount,
    policy: policyFor(booking.service, limitsFor(booking.shop.planHandle).selfService),
  };
}

/** The store's display name for the emails, without an Admin API call. */
async function shopNameFor(bookingId: string): Promise<string> {
  const booking = await db.booking.findUnique({
    where: { id: bookingId },
    select: { shop: { select: { domain: true, name: true } } },
  });
  if (!booking) return "";
  return booking.shop.name || booking.shop.domain.replace(/\.myshopify\.com$/, "");
}

/**
 * Move one booking to `startsAt`, re-checking availability against fresh data.
 *
 * The check and the write are one transaction under the same advisory locks
 * `createHolds` takes, keyed on (service, start) and on the staff member. Two
 * customers moving into the last place of the same slot therefore serialise,
 * and the second one is refused rather than overbooking it. The final UPDATE
 * is conditional on the booking still being CONFIRMED *and still at the time
 * we read*, so a second move racing the first finds nothing to update and is
 * reported as a clash rather than applied twice.
 *
 * `buildSlotParams` is given the booking's own id to exclude: the appointment
 * is still CONFIRMED while its new slot is checked, and without that it blocks
 * itself — it holds its own staff member across the old window and its buffers.
 */
export async function moveBooking(
  bookingId: string,
  startsAt: Date,
  now: Date = new Date(),
): Promise<MoveOutcome> {
  const booking = await db.booking.findUnique({
    where: { id: bookingId },
    include: { service: { include: bookableInclude } },
  });
  if (!booking) return { ok: false, reason: "not-found" };
  if (booking.status !== "CONFIRMED") return { ok: false, reason: "conflict" };

  const service = toBookableService(booking.service, now);
  const durationMs = booking.endsAt.getTime() - booking.startsAt.getTime();
  const endsAt = new Date(startsAt.getTime() + durationMs);
  // Capacity units this booking occupies, the same way holds count them.
  const units = service.capacityMode === "BOOKINGS" ? 1 : booking.seats;
  const previousStart = booking.startsAt;

  return db.$transaction(async (tx) => {
    const keys = [
      `${service.id}|${startsAt.toISOString()}`,
      ...(booking.staffId ? [`staff|${booking.staffId}`] : []),
    ].sort();
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(k)) FROM unnest(${keys}::text[]) AS k`;

    // Re-run the engine for exactly this instant: opening hours, blackouts,
    // lead time, how far ahead bookings are allowed and capacity are all
    // re-checked, so a hand-typed time can't book outside business hours.
    const params = await buildSlotParams(
      service,
      startsAt,
      new Date(startsAt.getTime() + 1),
      now,
      tx,
      booking.id,
    );
    const slot = computeSlots(params).find((s) => s.startsAt.getTime() === startsAt.getTime());
    if (!slot || slot.remaining < units) return { ok: false, reason: "unavailable" } as const;
    // Keep the same person: the customer booked them, not just the time. If
    // they are not free then, this time is not on offer for this booking.
    if (booking.staffId && slot.staff && !slot.staff.includes(booking.staffId)) {
      return { ok: false, reason: "unavailable" } as const;
    }

    const sequence = booking.icsSequence + 1;
    const moved = await tx.booking.updateMany({
      // Still CONFIRMED and still where we found it: anything else means
      // another request moved or cancelled it while we were checking.
      where: { id: booking.id, status: "CONFIRMED", startsAt: previousStart },
      data: {
        startsAt,
        endsAt,
        icsSequence: sequence,
        rescheduleCount: { increment: 1 },
        rescheduledAt: now,
        // The reminder for the old time has been sent or is pending; either
        // way the customer needs one for the new time.
        reminderSentAt: null,
        reminderError: null,
      },
    });
    if (!moved.count) return { ok: false, reason: "conflict" } as const;

    return { ok: true, startsAt, endsAt, sequence } as const;
  });
}

/**
 * The deps manage.ts runs on. `now` is fixed once per request so every rule in
 * one decision is judged against the same instant.
 */
export function manageDeps(now: Date = new Date()): ManageDeps {
  return {
    loadBooking,
    async cancel(bookingId) {
      // notify: false — manage.ts sends the email through `notify`, after the
      // cancellation is committed, so a failed send is reported rather than
      // swallowed.
      const result = await cancelBooking(bookingId, { shopName: "", notify: false });
      return result.ok;
    },
    move: (bookingId, startsAt) => moveBooking(bookingId, startsAt, now),
    async notify(bookingId, kind) {
      const shopName = await shopNameFor(bookingId);
      if (kind === "cancelled") {
        const sent = await sendCancellationEmail(bookingId, shopName);
        return { ok: sent.emailed, error: sent.emailError };
      }
      // The confirmation, sent again: it carries the new time, and its .ics
      // carries the bumped SEQUENCE read from the booking row, so the
      // customer's calendar moves the existing event instead of ignoring it.
      const sent = await sendBookingConfirmation(bookingId, { shopName, force: true });
      return { ok: sent.ok, error: sent.ok ? undefined : (sent.error ?? sent.reason) };
    },
    secret: manageSecret(),
    now: () => now,
  };
}
