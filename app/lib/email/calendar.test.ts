import { describe, expect, it } from "vitest";

import {
  buildBookingIcs,
  escapeIcsParam,
  escapeIcsText,
  foldIcsLine,
  icsContentType,
  icsUid,
} from "./calendar";

const base = {
  bookingId: "bk_1",
  shopName: "Yogababble",
  serviceTitle: "Personal Consultation",
  // 14:00 UTC = 7:30 pm in Asia/Kolkata (UTC+5:30)
  startsAt: new Date("2026-11-13T14:00:00Z"),
  endsAt: new Date("2026-11-13T14:30:00Z"),
  seats: 1,
  orderName: "#1001",
  organizerEmail: "hello@yogababble.com",
  customerName: "Mageswari",
  customerEmail: "mageswari@example.com",
  now: new Date("2026-11-01T08:00:00Z"),
};

/** The file as a calendar reads it: unfolded, split on CRLF. */
function lines(ics: string): string[] {
  return ics.replace(/\r\n /g, "").split("\r\n");
}

describe("buildBookingIcs", () => {
  it("writes the appointment as UTC instants, with no VTIMEZONE", () => {
    const ics = buildBookingIcs(base);
    expect(lines(ics)).toContain("DTSTART:20261113T140000Z");
    expect(lines(ics)).toContain("DTEND:20261113T143000Z");
    expect(lines(ics)).toContain("DTSTAMP:20261101T080000Z");
    expect(ics).not.toContain("VTIMEZONE");
  });

  it("is a well-formed invitation", () => {
    const ics = buildBookingIcs(base);
    const l = lines(ics);
    expect(l[0]).toBe("BEGIN:VCALENDAR");
    expect(l).toContain("METHOD:REQUEST");
    expect(l).toContain("SEQUENCE:0");
    expect(l).toContain("STATUS:CONFIRMED");
    expect(l).toContain("SUMMARY:Personal Consultation");
    expect(l).toContain("LOCATION:Yogababble");
    expect(l).toContain("END:VCALENDAR");
    // RFC 5545 wants CRLF endings and a trailing one.
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).not.toMatch(/[^\r]\n/);
  });

  it("cancels the very event it confirmed: same UID, higher SEQUENCE", () => {
    const confirm = lines(buildBookingIcs(base));
    const cancel = lines(buildBookingIcs({ ...base, cancelled: true }));
    const uid = `UID:${icsUid("bk_1")}`;
    expect(confirm).toContain(uid);
    expect(cancel).toContain(uid);
    expect(cancel).toContain("METHOD:CANCEL");
    expect(cancel).toContain("SEQUENCE:1");
    expect(cancel).toContain("STATUS:CANCELLED");
    expect(cancel.join("\n")).toContain("PARTSTAT=DECLINED");
  });

  it("raises SEQUENCE with the booking's revision, so a second move isn't ignored", () => {
    // A calendar client drops an update whose SEQUENCE did not rise, which is
    // how a twice-rescheduled appointment used to stick at the first new time.
    expect(lines(buildBookingIcs({ ...base, sequence: 1 }))).toContain("SEQUENCE:1");
    expect(lines(buildBookingIcs({ ...base, sequence: 2 }))).toContain("SEQUENCE:2");
  });

  it("writes a cancellation one above the revision it replaces", () => {
    expect(lines(buildBookingIcs({ ...base, sequence: 2, cancelled: true })))
      .toContain("SEQUENCE:3");
  });

  it("treats a missing, negative or fractional revision as 0", () => {
    expect(lines(buildBookingIcs(base))).toContain("SEQUENCE:0");
    expect(lines(buildBookingIcs({ ...base, sequence: -3 }))).toContain("SEQUENCE:0");
    expect(lines(buildBookingIcs({ ...base, sequence: 1.7 }))).toContain("SEQUENCE:1");
  });

  it("carries the booking reference, staff member and party size", () => {
    const ics = buildBookingIcs({ ...base, staffName: "Priya", seats: 3 });
    const description = lines(ics).find((l) => l.startsWith("DESCRIPTION:"));
    expect(description).toContain("Booking reference: #1001");
    expect(description).toContain("With: Priya");
    expect(description).toContain("Attendees: 3");
  });

  it("falls back to the booking id when there is no order name", () => {
    const ics = buildBookingIcs({ ...base, orderName: null });
    expect(lines(ics).join("\n")).toContain("Booking reference: bk_1");
  });

  it("leaves out the organizer and attendee when their addresses are unknown", () => {
    const ics = buildBookingIcs({ ...base, organizerEmail: null, customerEmail: null });
    expect(ics).not.toContain("ORGANIZER");
    expect(ics).not.toContain("ATTENDEE");
  });

  it("escapes characters that would otherwise break the file", () => {
    const ics = buildBookingIcs({
      ...base,
      serviceTitle: "Cut; colour, and style",
      shopName: "Salon\\Co",
    });
    const l = lines(ics);
    expect(l).toContain("SUMMARY:Cut\\; colour\\, and style");
    expect(l).toContain("LOCATION:Salon\\\\Co");
  });
});

describe("escapeIcsParam", () => {
  it("quotes a value holding a comma, semicolon or colon", () => {
    // Backslash escaping means nothing in a parameter; an unquoted comma would
    // end the value early.
    expect(escapeIcsParam("Yogababble, Coimbatore")).toBe('"Yogababble, Coimbatore"');
    expect(escapeIcsParam("Cut; colour")).toBe('"Cut; colour"');
  });

  it("leaves a plain value unquoted", () => {
    expect(escapeIcsParam("Yogababble")).toBe("Yogababble");
  });

  it("drops quotes, which a quoted string cannot hold", () => {
    expect(escapeIcsParam('Bob "the barber", Ltd')).toBe('"Bob the barber, Ltd"');
  });
});

describe("foldIcsLine", () => {
  it("leaves a short line alone", () => {
    expect(foldIcsLine("SUMMARY:Haircut")).toBe("SUMMARY:Haircut");
  });

  it("folds past 75 octets, continuing with a space", () => {
    const folded = foldIcsLine(`SUMMARY:${"a".repeat(200)}`);
    const parts = folded.split("\r\n");
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0]).toHaveLength(75);
    parts.slice(1).forEach((p) => expect(p.startsWith(" ")).toBe(true));
    // Unfolding gets the original line back.
    expect(folded.replace(/\r\n /g, "")).toBe(`SUMMARY:${"a".repeat(200)}`);
  });

  it("never splits a multi-byte character", () => {
    const line = `SUMMARY:${"é".repeat(80)}`;
    const folded = foldIcsLine(line);
    expect(folded.replace(/\r\n /g, "")).toBe(line);
    folded.split("\r\n").forEach((p) => expect(Buffer.byteLength(p, "utf8")).toBeLessThanOrEqual(75));
  });
});

describe("escapeIcsText", () => {
  it("escapes backslashes before the escapes it adds", () => {
    expect(escapeIcsText("a\\b;c,d")).toBe("a\\\\b\\;c\\,d");
  });

  it("turns newlines into the literal escape", () => {
    expect(escapeIcsText("one\r\ntwo\nthree")).toBe("one\\ntwo\\nthree");
  });

  it("leaves colons alone", () => {
    expect(escapeIcsText("When: 7:30 pm")).toBe("When: 7:30 pm");
  });
});

describe("icsContentType", () => {
  it("names the method, so mail clients treat it as an invitation", () => {
    expect(icsContentType()).toMatch(/method=REQUEST/);
    expect(icsContentType(true)).toMatch(/method=CANCEL/);
  });
});
