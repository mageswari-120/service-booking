/**
 * When a customer may still cancel or move their own appointment.
 *
 * Pure (no DB) so the rules are unit-tested, and so the same function decides
 * both what the manage page offers and what the action accepts — a page that
 * shows a "Reschedule" button the server then refuses is worse than no button.
 */

/**
 * Hours before the appointment that self-service closes. Matches the wording
 * on the FAQ page ("at least 24 hours before"); a service may override it.
 */
export const DEFAULT_CUTOFF_HOURS = 24;

export interface ManagePolicy {
  /** False: the merchant has turned self-service off for this service. */
  enabled: boolean;
  /** Hours before the start that cancelling and moving stop being allowed. */
  cutoffHours: number;
  /** Most times one booking may be moved. Null = unlimited. */
  maxReschedules: number | null;
}

/** The service row's columns, as the policy reads them. */
export interface ManagePolicySource {
  manageEnabled: boolean;
  /** Null falls back to DEFAULT_CUTOFF_HOURS. */
  manageCutoffHours: number | null;
  maxReschedules: number | null;
}

/**
 * `planAllows` is false when the shop's plan doesn't include customer
 * self-service (Free); that turns it off whatever the service says.
 */
export function policyFor(service: ManagePolicySource, planAllows = true): ManagePolicy {
  const hours = service.manageCutoffHours;
  return {
    enabled: planAllows && service.manageEnabled,
    // A negative override would let someone cancel after the appointment began.
    cutoffHours: hours == null || hours < 0 ? DEFAULT_CUTOFF_HOURS : hours,
    maxReschedules:
      service.maxReschedules == null || service.maxReschedules < 0
        ? null
        : service.maxReschedules,
  };
}

/** The last instant at which self-service is still open for `startsAt`. */
export function cutoffAt(startsAt: Date, cutoffHours: number): Date {
  return new Date(startsAt.getTime() - cutoffHours * 3_600_000);
}

/**
 * True when `now` is too late to touch an appointment starting at `startsAt`.
 *
 * "At least 24 hours before" is read strictly, so landing on the cutoff to the
 * millisecond denies. That is the safe direction: the merchant's staffing and
 * stock decisions are made at the cutoff, and a boundary case that errs toward
 * "call the shop" costs a phone call, while the other way costs an empty chair.
 */
export function pastCutoff(startsAt: Date, cutoffHours: number, now: Date): boolean {
  return startsAt.getTime() - now.getTime() <= cutoffHours * 3_600_000;
}

/** True when `count` moves already made have used up `maxReschedules`. */
export function rescheduleLimitReached(
  count: number,
  maxReschedules: number | null,
): boolean {
  return maxReschedules != null && count >= maxReschedules;
}
