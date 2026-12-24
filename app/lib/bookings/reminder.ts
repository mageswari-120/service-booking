/**
 * Which bookings are due a reminder.
 *
 * Pure (no DB, no network) so the rules are unit-tested in reminder.test.ts;
 * reminder.server.ts does the querying and sending around them.
 */

/**
 * The furthest ahead any shop's lead time is honoured. It bounds the query
 * that pulls candidate bookings, so one shop setting a wild value can't make
 * every pass scan the whole table.
 */
export const MAX_LEAD_HOURS = 24 * 14;

/** Shops that send no reminders at all use a lead time of 0. */
export function leadHoursFor(reminderLeadHours: number): number {
  if (!Number.isFinite(reminderLeadHours) || reminderLeadHours <= 0) return 0;
  return Math.min(Math.round(reminderLeadHours), MAX_LEAD_HOURS);
}

export interface ReminderCandidate {
  startsAt: Date;
  reminderSentAt: Date | null;
  status: string;
  customerEmail: string | null;
  /** The booking's shop setting, in hours. 0 turns reminders off. */
  reminderLeadHours: number;
}

/**
 * Whether this booking's reminder is due now.
 *
 * Deliberately a pure function, so the rules are testable without a database.
 * "Due" is a window, not an instant: if the app was down when the reminder
 * should have gone out, it still goes out on the next pass, right up until the
 * appointment starts. After that it is too late to be useful and is skipped —
 * which is also what stops a permanently failing address being retried
 * forever.
 */
export function isReminderDue(booking: ReminderCandidate, now: Date): boolean {
  if (booking.status !== "CONFIRMED") return false;
  if (!booking.customerEmail) return false;
  if (booking.reminderSentAt) return false;

  const lead = leadHoursFor(booking.reminderLeadHours);
  if (lead === 0) return false;

  const startsAt = booking.startsAt.getTime();
  const nowMs = now.getTime();
  if (startsAt <= nowMs) return false; // already started or past
  return startsAt - nowMs <= lead * 60 * 60 * 1000;
}
