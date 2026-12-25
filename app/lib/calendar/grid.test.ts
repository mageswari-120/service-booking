import { describe, expect, it } from "vitest";

import {
  DEFAULT_END_MINUTE,
  DEFAULT_START_MINUTE,
  MIN_EVENT_MINUTES,
  calendarRange,
  gridBounds,
  isCalendarView,
  layoutDay,
  safeZone,
  splitByDay,
  type CalendarEvent,
} from "./grid";

const IST = "Asia/Kolkata";

/** An appointment, given in UTC. */
function at(startIso: string, minutes: number): CalendarEvent & { id: string } {
  const startsAt = new Date(startIso);
  return {
    id: startIso,
    startsAt,
    endsAt: new Date(startsAt.getTime() + minutes * 60_000),
  };
}

describe("isCalendarView / safeZone", () => {
  it("accepts only the three views", () => {
    expect(isCalendarView("day")).toBe(true);
    expect(isCalendarView("week")).toBe(true);
    expect(isCalendarView("month")).toBe(true);
    for (const bad of ["year", "", null, undefined, "WEEK"]) {
      expect(isCalendarView(bad)).toBe(false);
    }
  });

  it("falls back to UTC for a zone the database can't be trusted to hold", () => {
    expect(safeZone(IST)).toBe(IST);
    expect(safeZone("Mars/Olympus")).toBe("UTC");
    expect(safeZone(null)).toBe("UTC");
    expect(safeZone("")).toBe("UTC");
  });
});

describe("calendarRange", () => {
  // 2026-12-25 is a Friday.
  const now = new Date("2026-12-25T04:00:00Z"); // 9:30 am in Kolkata

  it("a day view covers exactly its own local day", () => {
    const range = calendarRange("day", "2026-12-25", IST, now);
    expect(range.days).toEqual(["2026-12-25"]);
    // Midnight in Kolkata is 18:30 UTC the day before.
    expect(range.from.toISOString()).toBe("2026-12-24T18:30:00.000Z");
    expect(range.to.toISOString()).toBe("2026-12-25T18:30:00.000Z");
  });

  it("a week view runs Monday to Sunday and covers seven days", () => {
    const range = calendarRange("week", "2026-12-25", IST, now);
    expect(range.anchor).toBe("2026-12-21");
    expect(range.days).toEqual([
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
      "2026-12-26",
      "2026-12-27",
    ]);
    expect(range.from.toISOString()).toBe("2026-12-20T18:30:00.000Z");
    expect(range.to.toISOString()).toBe("2026-12-27T18:30:00.000Z");
  });

  it("steps a week at a time in week view and a day at a time in day view", () => {
    const week = calendarRange("week", "2026-12-25", IST, now);
    expect([week.previous, week.next]).toEqual(["2026-12-14", "2026-12-28"]);
    const day = calendarRange("day", "2026-12-25", IST, now);
    expect([day.previous, day.next]).toEqual(["2026-12-24", "2026-12-26"]);
  });

  it("pads a month to whole weeks, Monday to Sunday", () => {
    // December 2026 runs Tuesday to Thursday.
    const range = calendarRange("month", "2026-12-25", IST, now);
    expect(range.anchor).toBe("2026-12-01");
    expect(range.days).toHaveLength(35);
    expect(range.days[0]).toBe("2026-11-30");
    expect(range.days[34]).toBe("2027-01-03");
    // The query window covers the padding days too.
    expect(range.from.toISOString()).toBe("2026-11-29T18:30:00.000Z");
    expect(range.to.toISOString()).toBe("2027-01-03T18:30:00.000Z");
  });

  it("gives a month as many weeks as it touches, from four to six", () => {
    // February 2027 is exactly four Monday-to-Sunday weeks.
    expect(calendarRange("month", "2027-02-10", IST, now).days).toHaveLength(28);
    // August 2026 starts on a Saturday and ends on a Monday.
    expect(calendarRange("month", "2026-08-10", IST, now).days).toHaveLength(42);
  });

  it("steps a month at a time without skipping a short one", () => {
    const range = calendarRange("month", "2027-01-31", IST, now);
    expect([range.previous, range.next]).toEqual(["2026-12-01", "2027-02-01"]);
  });

  it("lists every day of a month once across a DST change", () => {
    const range = calendarRange("month", "2026-03-15", "America/New_York", now);
    expect(new Set(range.days).size).toBe(range.days.length);
    expect(range.days.filter((d) => d.startsWith("2026-03"))).toHaveLength(31);
  });

  it("falls back to today when the anchor is missing or hand-mangled", () => {
    for (const bad of [null, undefined, "", "yesterday", "2026-13-45"]) {
      expect(calendarRange("day", bad, IST, now).days).toEqual(["2026-12-25"]);
    }
  });

  it("reports today in the view zone, which can differ from the UTC date", () => {
    // 20:00 UTC on the 25th is already the 26th in Kolkata.
    const range = calendarRange("day", "2026-12-25", IST, new Date("2026-12-25T20:00:00Z"));
    expect(range.today).toBe("2026-12-26");
  });

  it("keeps a week 7 local days long across a DST change", () => {
    // US clocks go forward on 2027-03-14; that week is 167 hours, not 168.
    const range = calendarRange("week", "2027-03-14", "America/New_York", now);
    expect(range.days).toHaveLength(7);
    const hours = (range.to.getTime() - range.from.getTime()) / 3_600_000;
    expect(hours).toBe(167);
  });
});

describe("splitByDay", () => {
  const days = ["2026-12-25", "2026-12-26"];

  it("returns a column for every day, including empty ones", () => {
    const result = splitByDay([at("2026-12-25T04:30:00Z", 60)], days, IST);
    expect(result.map((d) => d.day)).toEqual(days);
    expect(result[1].segments).toEqual([]);
  });

  it("places an appointment at its local minute offset", () => {
    // 04:30 UTC = 10:00 in Kolkata.
    const [first] = splitByDay([at("2026-12-25T04:30:00Z", 90)], days, IST);
    expect(first.segments).toHaveLength(1);
    expect(first.segments[0].startMinute).toBe(10 * 60);
    expect(first.segments[0].endMinute).toBe(11 * 60 + 30);
    expect(first.segments[0].continuesBefore).toBe(false);
    expect(first.segments[0].continuesAfter).toBe(false);
  });

  it("splits an appointment that runs past midnight across both columns", () => {
    // 23:00 Kolkata on the 25th (17:30 UTC), running 180 minutes into the 26th.
    const result = splitByDay([at("2026-12-25T17:30:00Z", 180)], days, IST);
    const [night, morning] = [result[0].segments[0], result[1].segments[0]];

    expect(night.startMinute).toBe(23 * 60);
    expect(night.endMinute).toBe(24 * 60); // clipped to midnight
    expect(night.continuesAfter).toBe(true);
    expect(night.continuesBefore).toBe(false);

    expect(morning.startMinute).toBe(0); // clipped to midnight
    expect(morning.endMinute).toBe(120);
    expect(morning.continuesBefore).toBe(true);
    expect(morning.continuesAfter).toBe(false);
  });

  it("drops appointments outside the days asked for", () => {
    const result = splitByDay([at("2026-12-20T04:30:00Z", 60), at("2027-01-05T04:30:00Z", 60)], days, IST);
    expect(result.flatMap((d) => d.segments)).toEqual([]);
  });

  it("excludes an appointment that ends exactly at local midnight from the next day", () => {
    // Ends at 00:00 on the 26th: it belongs to the 25th only.
    const result = splitByDay([at("2026-12-25T17:30:00Z", 60)], days, IST);
    expect(result[0].segments).toHaveLength(1);
    expect(result[1].segments).toHaveLength(0);
  });

  it("keeps an instant-long appointment on its own day", () => {
    const result = splitByDay([at("2026-12-25T04:30:00Z", 0)], days, IST);
    expect(result[0].segments).toHaveLength(1);
    expect(result[0].segments[0].startMinute).toBe(result[0].segments[0].endMinute);
  });

  it("sorts each day by start time", () => {
    const [first] = splitByDay(
      [at("2026-12-25T08:00:00Z", 30), at("2026-12-25T04:30:00Z", 30), at("2026-12-25T06:00:00Z", 30)],
      days,
      IST,
    );
    expect(first.segments.map((s) => s.startMinute)).toEqual([10 * 60, 11 * 60 + 30, 13 * 60 + 30]);
  });

  it("positions by the wall clock on a day the clocks change", () => {
    // 2027-03-14 in New York: 2am never happens, so 14:00 UTC is 10:00 EDT —
    // only nine elapsed hours after midnight, but it must sit against the
    // axis label that reads 10, or everything after the change is an hour out.
    const [day] = splitByDay([at("2027-03-14T14:00:00Z", 60)], ["2027-03-14"], "America/New_York");
    expect(day.segments[0].startMinute).toBe(10 * 60);
    expect(day.segments[0].endMinute).toBe(11 * 60);
  });

  it("positions by the wall clock when the clocks go back, too", () => {
    // 2027-11-07 in New York: 1am happens twice. 14:00 UTC is 9:00 EST.
    const [day] = splitByDay([at("2027-11-07T14:00:00Z", 60)], ["2027-11-07"], "America/New_York");
    expect(day.segments[0].startMinute).toBe(9 * 60);
  });

  it("clips to midnight on a 23-hour day", () => {
    // 23:00 EDT on 2027-03-13 running 180 minutes, into the short day.
    const result = splitByDay(
      [at("2027-03-14T03:00:00Z", 180)],
      ["2027-03-13", "2027-03-14"],
      "America/New_York",
    );
    expect(result[0].segments[0].endMinute).toBe(1440);
    expect(result[0].segments[0].continuesAfter).toBe(true);
    expect(result[1].segments[0].startMinute).toBe(0);
  });
});

describe("gridBounds", () => {
  const empty = [{ segments: [] }];

  it("shows the working day when there is nothing booked", () => {
    expect(gridBounds(empty)).toEqual({
      startMinute: DEFAULT_START_MINUTE,
      endMinute: DEFAULT_END_MINUTE,
    });
  });

  it("widens to the hour for an early appointment", () => {
    const bounds = gridBounds([
      { segments: [{ startMinute: 6 * 60 + 20, endMinute: 7 * 60 } as never] },
    ]);
    expect(bounds.startMinute).toBe(6 * 60);
    expect(bounds.endMinute).toBe(DEFAULT_END_MINUTE);
  });

  it("widens to the hour for a late one, counting its minimum drawn height", () => {
    const bounds = gridBounds([
      { segments: [{ startMinute: 22 * 60 + 50, endMinute: 22 * 60 + 55 } as never] },
    ]);
    // 22:50 + the 30-minute minimum = 23:20, rounded up to midnight.
    expect(bounds.endMinute).toBe(24 * 60);
  });

  it("never runs past the end of the day or before its start", () => {
    const bounds = gridBounds([
      { segments: [{ startMinute: 0, endMinute: 24 * 60 } as never] },
    ]);
    expect(bounds).toEqual({ startMinute: 0, endMinute: 24 * 60 });
  });
});

describe("layoutDay", () => {
  /** Segments by minute offsets, with the fields layout needs. */
  function seg(startMinute: number, endMinute: number, id = `${startMinute}`) {
    return {
      event: { id },
      day: "2026-12-25",
      startMinute,
      endMinute,
      continuesBefore: false,
      continuesAfter: false,
    };
  }
  const byId = (placed: ReturnType<typeof layoutDay>) =>
    Object.fromEntries(placed.map((p) => [(p.event as { id: string }).id, p]));

  it("gives a lone appointment the full width", () => {
    const [only] = layoutDay([seg(600, 660)]);
    expect([only.column, only.columns]).toEqual([0, 1]);
  });

  it("keeps back-to-back appointments in one column", () => {
    const placed = layoutDay([seg(600, 660, "a"), seg(660, 720, "b")]);
    expect(placed.map((p) => p.column)).toEqual([0, 0]);
    expect(placed.map((p) => p.columns)).toEqual([1, 1]);
  });

  it("puts two overlapping appointments side by side", () => {
    const placed = byId(layoutDay([seg(600, 720, "a"), seg(630, 690, "b")]));
    expect(placed.a.column).toBe(0);
    expect(placed.b.column).toBe(1);
    expect(placed.a.columns).toBe(2);
    expect(placed.b.columns).toBe(2);
  });

  it("gives every appointment in a cluster the same width, so the column doesn't jump", () => {
    // a overlaps b, b overlaps c, a does not overlap c: one chained cluster.
    const placed = byId(layoutDay([seg(600, 660, "a"), seg(630, 700, "b"), seg(670, 730, "c")]));
    expect([placed.a.columns, placed.b.columns, placed.c.columns]).toEqual([2, 2, 2]);
    // c reuses a's column, which fell free at 660.
    expect([placed.a.column, placed.b.column, placed.c.column]).toEqual([0, 1, 0]);
  });

  it("sizes clusters independently", () => {
    const placed = byId(
      layoutDay([
        seg(540, 600, "morning"),
        seg(600, 720, "a"),
        seg(610, 700, "b"),
        seg(620, 680, "c"),
      ]),
    );
    expect(placed.morning.columns).toBe(1);
    expect([placed.a.columns, placed.b.columns, placed.c.columns]).toEqual([3, 3, 3]);
    expect([placed.a.column, placed.b.column, placed.c.column]).toEqual([0, 1, 2]);
  });

  it("separates appointments on either side of a gap", () => {
    const placed = byId(layoutDay([seg(600, 660, "a"), seg(900, 960, "b")]));
    expect([placed.a.columns, placed.b.columns]).toEqual([1, 1]);
    expect([placed.a.column, placed.b.column]).toEqual([0, 0]);
  });

  it("stacks short back-to-back appointments side by side, because they overlap on screen", () => {
    // 10 minutes apart: not overlapping by the clock, but each is drawn at the
    // 30-minute minimum, so drawing them in one column would hide the second.
    const placed = byId(layoutDay([seg(600, 610, "a"), seg(610, 620, "b")]));
    expect(placed.a.columns).toBe(2);
    expect([placed.a.column, placed.b.column]).toEqual([0, 1]);
  });

  it("reports the drawn height, never less than the minimum", () => {
    const placed = byId(layoutDay([seg(600, 605, "short"), seg(700, 790, "long")]));
    expect(placed.short.drawnEndMinute).toBe(600 + MIN_EVENT_MINUTES);
    expect(placed.long.drawnEndMinute).toBe(790);
  });

  it("returns every segment it was given", () => {
    const input = [seg(600, 660, "a"), seg(600, 660, "b"), seg(600, 660, "c")];
    const placed = layoutDay(input);
    expect(placed).toHaveLength(3);
    expect(placed.map((p) => p.column).sort()).toEqual([0, 1, 2]);
  });

  it("handles an empty day", () => {
    expect(layoutDay([])).toEqual([]);
  });
});
