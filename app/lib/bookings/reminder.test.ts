import { describe, expect, it } from "vitest";

import { MAX_LEAD_HOURS, isReminderDue, leadHoursFor } from "./reminder";

const HOUR = 60 * 60 * 1000;
const now = new Date("2026-11-12T09:00:00Z");

const base = {
  // 24 hours after `now`
  startsAt: new Date("2026-11-13T09:00:00Z"),
  reminderSentAt: null,
  status: "CONFIRMED",
  customerEmail: "mageswari@example.com",
  reminderLeadHours: 24,
};

describe("isReminderDue", () => {
  it("is due once the appointment is inside the lead time", () => {
    expect(isReminderDue(base, now)).toBe(true);
  });

  it("is not due while the appointment is further off than the lead time", () => {
    expect(isReminderDue({ ...base, startsAt: new Date(now.getTime() + 25 * HOUR) }, now)).toBe(false);
  });

  it("still goes out late, if a pass was missed", () => {
    // The app was down when the 24-hour mark passed; two hours before the
    // appointment it is still worth sending.
    expect(isReminderDue({ ...base, startsAt: new Date(now.getTime() + 2 * HOUR) }, now)).toBe(true);
  });

  it("stops once the appointment has started", () => {
    expect(isReminderDue({ ...base, startsAt: now }, now)).toBe(false);
    expect(isReminderDue({ ...base, startsAt: new Date(now.getTime() - HOUR) }, now)).toBe(false);
  });

  it("sends only once", () => {
    expect(isReminderDue({ ...base, reminderSentAt: new Date() }, now)).toBe(false);
  });

  it("skips bookings that are not confirmed", () => {
    for (const status of ["CANCELLED", "CONFLICT", "COMPLETED", "NO_SHOW"]) {
      expect(isReminderDue({ ...base, status }, now)).toBe(false);
    }
  });

  it("skips bookings with no email to send to", () => {
    expect(isReminderDue({ ...base, customerEmail: null }, now)).toBe(false);
    expect(isReminderDue({ ...base, customerEmail: "" }, now)).toBe(false);
  });

  it("treats a lead time of zero as reminders off", () => {
    expect(isReminderDue({ ...base, reminderLeadHours: 0 }, now)).toBe(false);
  });
});

describe("leadHoursFor", () => {
  it("passes a sensible setting through", () => {
    expect(leadHoursFor(24)).toBe(24);
    expect(leadHoursFor(1)).toBe(1);
  });

  it("treats zero and nonsense as off", () => {
    expect(leadHoursFor(0)).toBe(0);
    expect(leadHoursFor(-5)).toBe(0);
    expect(leadHoursFor(Number.NaN)).toBe(0);
  });

  it("caps a wild setting, so one shop can't widen every query", () => {
    expect(leadHoursFor(100_000)).toBe(MAX_LEAD_HOURS);
  });
});
