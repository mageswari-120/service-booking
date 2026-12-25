import { describe, expect, it } from "vitest";

import {
  DEFAULT_CUTOFF_HOURS,
  cutoffAt,
  pastCutoff,
  policyFor,
  rescheduleLimitReached,
} from "./manage-policy";

const START = new Date("2026-12-25T10:00:00Z");

describe("policyFor", () => {
  it("falls back to the 24h default when the service sets no cutoff", () => {
    expect(policyFor({ manageEnabled: true, manageCutoffHours: null, maxReschedules: null }))
      .toEqual({ enabled: true, cutoffHours: DEFAULT_CUTOFF_HOURS, maxReschedules: null });
  });

  it("takes the service's override, including zero", () => {
    expect(
      policyFor({ manageEnabled: true, manageCutoffHours: 0, maxReschedules: 2 }).cutoffHours,
    ).toBe(0);
  });

  it("ignores a negative cutoff, which would allow cancelling after the start", () => {
    expect(
      policyFor({ manageEnabled: true, manageCutoffHours: -5, maxReschedules: null }).cutoffHours,
    ).toBe(DEFAULT_CUTOFF_HOURS);
  });

  it("reads a negative reschedule cap as unlimited", () => {
    expect(
      policyFor({ manageEnabled: true, manageCutoffHours: null, maxReschedules: -1 })
        .maxReschedules,
    ).toBeNull();
  });

  it("carries the merchant's off switch through", () => {
    expect(
      policyFor({ manageEnabled: false, manageCutoffHours: null, maxReschedules: null }).enabled,
    ).toBe(false);
  });
});

describe("cutoffAt", () => {
  it("is the start less the cutoff hours", () => {
    expect(cutoffAt(START, 24).toISOString()).toBe("2026-12-24T10:00:00.000Z");
  });
});

describe("pastCutoff", () => {
  it("allows a cancellation comfortably ahead of the cutoff", () => {
    expect(pastCutoff(START, 24, new Date("2026-12-23T10:00:00Z"))).toBe(false);
  });

  it("denies at exactly 24 hours: 'at least 24 hours before' is read strictly", () => {
    expect(pastCutoff(START, 24, new Date("2026-12-24T10:00:00Z"))).toBe(true);
  });

  it("allows one millisecond before the cutoff", () => {
    expect(pastCutoff(START, 24, new Date("2026-12-24T09:59:59.999Z"))).toBe(false);
  });

  it("denies inside the window and after the appointment has begun", () => {
    expect(pastCutoff(START, 24, new Date("2026-12-25T09:00:00Z"))).toBe(true);
    expect(pastCutoff(START, 24, new Date("2026-12-26T00:00:00Z"))).toBe(true);
  });

  it("with a zero cutoff, allows right up to the start and denies on it", () => {
    expect(pastCutoff(START, 0, new Date("2026-12-25T09:59:59Z"))).toBe(false);
    expect(pastCutoff(START, 0, START)).toBe(true);
  });
});

describe("rescheduleLimitReached", () => {
  it("never stops anyone when there is no cap", () => {
    expect(rescheduleLimitReached(99, null)).toBe(false);
  });

  it("stops on and above the cap", () => {
    expect(rescheduleLimitReached(1, 2)).toBe(false);
    expect(rescheduleLimitReached(2, 2)).toBe(true);
    expect(rescheduleLimitReached(3, 2)).toBe(true);
  });

  it("a cap of zero blocks the first move", () => {
    expect(rescheduleLimitReached(0, 0)).toBe(true);
  });
});
