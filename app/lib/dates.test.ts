import { describe, expect, it } from "vitest";

import { formatDay, todayIn } from "./dates";

describe("formatDay", () => {
  it("prints a day in the Bookings list's style", () => {
    expect(formatDay("2026-11-20")).toBe("Fri, Nov 20, 2026");
    expect(formatDay("2026-01-01")).toBe("Thu, Jan 1, 2026");
  });
  it("leaves anything that isn't YYYY-MM-DD alone", () => {
    expect(formatDay("20-11-2026")).toBe("20-11-2026");
    expect(formatDay("")).toBe("");
  });
});

describe("todayIn", () => {
  it("is the calendar day in the given zone", () => {
    // 03:00 UTC on Dec 8 is still Dec 7 in New York, already Dec 8 in Kolkata.
    const now = new Date("2026-12-08T03:00:00Z");
    expect(todayIn("America/New_York", now)).toBe("2026-12-07");
    expect(todayIn("Asia/Kolkata", now)).toBe("2026-12-08");
  });
});
