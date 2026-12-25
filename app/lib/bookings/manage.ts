import {
  pastCutoff,
  rescheduleLimitReached,
  type ManagePolicy,
} from "./manage-policy";
import { verifyManageToken, type ManageAction } from "./manage-token";

/**
 * What a customer may do with their own booking, decided here and nowhere
 * else. This file imports nothing from the app: every read and write arrives
 * through `ManageDeps`, so the rules are unit-testable without a database and
 * the wiring (manage.server.ts) stays a thin adapter.
 *
 * One rule shapes every error below: **a bad signature and an unknown booking
 * id return the same thing.** The endpoint is reachable by anyone with a URL,
 * so distinguishing them would turn it into an oracle for which booking ids
 * exist. Both are `invalid-link`.
 */

export interface ManageBooking {
  id: string;
  /** The full BookingStatus set: anything but CONFIRMED/CONFLICT is closed. */
  status: "CONFIRMED" | "CONFLICT" | "CANCELLED" | "COMPLETED" | "NO_SHOW";
  startsAt: Date;
  endsAt: Date;
  /** Minutes from start to end, used to place the new end on a move. */
  durationMinutes: number;
  serviceTitle: string;
  /** The zone the customer sees their times in. */
  timezone: string;
  seats: number;
  staffName: string | null;
  orderName: string | null;
  /** Moves already made, against policy.maxReschedules. */
  rescheduleCount: number;
  policy: ManagePolicy;
}

/** Why an attempt to move a booking failed in the database layer. */
export type MoveFailure = "unavailable" | "not-found" | "conflict";

export type MoveOutcome =
  | { ok: true; startsAt: Date; endsAt: Date; sequence: number }
  | { ok: false; reason: MoveFailure };

export interface ManageDeps {
  /** The booking, or null when no such id exists. */
  loadBooking(bookingId: string): Promise<ManageBooking | null>;
  /** Cancel it. False when it was already cancelled by someone else. */
  cancel(bookingId: string): Promise<boolean>;
  /**
   * Move it to `startsAt`, re-checking availability inside a transaction.
   * Returns the new window and the .ics SEQUENCE to send.
   */
  move(bookingId: string, startsAt: Date): Promise<MoveOutcome>;
  /**
   * Tell the customer what happened. Called after the change is committed —
   * see the note on `emailError` below.
   */
  notify(bookingId: string, kind: "cancelled" | "rescheduled", sequence?: number): Promise<{ ok: boolean; error?: string }>;
  secret: string;
  now(): Date;
}

export type ManageRefusal =
  /** Bad signature, unknown id, or the token's action isn't the one asked for. */
  | "invalid-link"
  /** The merchant has turned self-service off for this service. */
  | "disabled"
  | "already-cancelled"
  /** Marked COMPLETED or NO_SHOW: the appointment is over, nothing to change. */
  | "closed"
  | "past-cutoff"
  | "reschedule-limit"
  /** The requested time isn't a real, open slot (or someone just took it). */
  | "slot-unavailable"
  /** The new time is itself inside the cutoff window. */
  | "new-time-past-cutoff"
  | "bad-time";

export interface ManageView {
  booking: ManageBooking;
  action: ManageAction;
  /** False when the page should explain rather than offer a button. */
  allowed: boolean;
  /** Why not, when `allowed` is false. */
  refusal: ManageRefusal | null;
}

export type ManageResult<T> = { ok: true; value: T } | { ok: false; refusal: ManageRefusal };

/**
 * Resolve a token to the booking and the state of the page to render.
 *
 * Unlike the actions below, this succeeds even when the change is no longer
 * allowed: the customer should see "this is too late to cancel online, call
 * us" with their appointment in front of them, not a bare error.
 */
export async function viewBooking(
  token: string | null | undefined,
  deps: ManageDeps,
): Promise<ManageResult<ManageView>> {
  const resolved = await resolve(token, null, deps);
  if (!resolved.ok) return resolved;
  const { booking, action } = resolved.value;

  const refusal = refuseFor(booking, action, deps.now());
  return { ok: true, value: { booking, action, allowed: !refusal, refusal } };
}

/** Cancel a booking from a `cancel` link. */
export async function cancelFromLink(
  token: string | null | undefined,
  deps: ManageDeps,
): Promise<ManageResult<{ booking: ManageBooking; emailError?: string }>> {
  const resolved = await resolve(token, "cancel", deps);
  if (!resolved.ok) return resolved;
  const { booking } = resolved.value;

  const refusal = refuseFor(booking, "cancel", deps.now());
  if (refusal) return { ok: false, refusal };

  // Lost the race with the merchant (or a second tab): the outcome the
  // customer wanted is the outcome they have, so this isn't an error page.
  if (!(await deps.cancel(booking.id))) return { ok: false, refusal: "already-cancelled" };

  const sent = await deps.notify(booking.id, "cancelled");
  return { ok: true, value: { booking, emailError: sent.ok ? undefined : sent.error } };
}

/** Move a booking to `startsAt` from a `reschedule` link. */
export async function rescheduleFromLink(
  token: string | null | undefined,
  startsAt: Date | null,
  deps: ManageDeps,
): Promise<
  ManageResult<{ booking: ManageBooking; startsAt: Date; endsAt: Date; emailError?: string }>
> {
  const resolved = await resolve(token, "reschedule", deps);
  if (!resolved.ok) return resolved;
  const { booking } = resolved.value;

  const now = deps.now();
  const refusal = refuseFor(booking, "reschedule", now);
  if (refusal) return { ok: false, refusal };

  if (!startsAt || Number.isNaN(startsAt.getTime())) {
    return { ok: false, refusal: "bad-time" };
  }
  // The *new* slot has to clear the cutoff as well. Without this, someone 48
  // hours out could hop to a slot ten minutes away — the merchant would have
  // had no notice of the appointment they are now expected to staff.
  if (pastCutoff(startsAt, booking.policy.cutoffHours, now)) {
    return { ok: false, refusal: "new-time-past-cutoff" };
  }

  const moved = await deps.move(booking.id, startsAt);
  if (!moved.ok) {
    // "Someone took it" and "that was never a slot" look the same to the
    // customer, and both have the same remedy: pick another time.
    return { ok: false, refusal: moved.reason === "not-found" ? "invalid-link" : "slot-unavailable" };
  }

  // The move is committed. A failed email does not roll it back: the customer
  // asked for the appointment to move, it has moved, and undoing it to keep a
  // notification honest would be the worse outcome. The error is surfaced on
  // the page instead, so they know to expect no mail.
  const sent = await deps.notify(booking.id, "rescheduled", moved.sequence);
  return {
    ok: true,
    value: {
      booking,
      startsAt: moved.startsAt,
      endsAt: moved.endsAt,
      emailError: sent.ok ? undefined : sent.error,
    },
  };
}

/**
 * Token -> booking. `require` pins the action the caller is performing; null
 * accepts either (the page itself).
 */
async function resolve(
  token: string | null | undefined,
  require: ManageAction | null,
  deps: ManageDeps,
): Promise<ManageResult<{ booking: ManageBooking; action: ManageAction }>> {
  const claim = verifyManageToken(token, deps.secret);
  if (!claim) return { ok: false, refusal: "invalid-link" };
  // A cancel link must not be usable to move an appointment, or the other way
  // round, however it was forwarded.
  if (require && claim.action !== require) return { ok: false, refusal: "invalid-link" };

  const booking = await deps.loadBooking(claim.bookingId);
  // Same refusal as a forged signature, on purpose: see the header note.
  if (!booking) return { ok: false, refusal: "invalid-link" };

  return { ok: true, value: { booking, action: claim.action } };
}

/** Why `action` is not available on `booking` right now, or null when it is. */
function refuseFor(booking: ManageBooking, action: ManageAction, now: Date): ManageRefusal | null {
  if (!booking.policy.enabled) return "disabled";
  if (booking.status === "CANCELLED") return "already-cancelled";
  // COMPLETED / NO_SHOW: the appointment has been and gone, and the merchant
  // has said so. pastCutoff would usually catch these on time alone, but a
  // booking closed early must not be cancellable just because the clock
  // hasn't caught up.
  if (booking.status !== "CONFIRMED" && booking.status !== "CONFLICT") return "closed";
  if (pastCutoff(booking.startsAt, booking.policy.cutoffHours, now)) return "past-cutoff";
  if (
    action === "reschedule" &&
    rescheduleLimitReached(booking.rescheduleCount, booking.policy.maxReschedules)
  ) {
    return "reschedule-limit";
  }
  return null;
}
