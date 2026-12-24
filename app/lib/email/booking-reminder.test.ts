import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";

import { relativeDay, renderBookingReminder } from "./booking-reminder";

const base = {
  shopName: "Yogababble",
  serviceTitle: "Personal Consultation",
  // 14:00 UTC = 7:30 pm in Asia/Kolkata (UTC+5:30)
  startsAt: new Date("2026-11-13T14:00:00Z"),
  endsAt: new Date("2026-11-13T14:30:00Z"),
  timezone: "Asia/Kolkata",
  seats: 1,
  orderName: "#1001",
  bookingId: "bk_1",
  customerName: "Mageswari",
  // 24 hours before the appointment
  now: new Date("2026-11-12T14:00:00Z"),
};

describe("renderBookingReminder", () => {
  it("leads with when the appointment is", () => {
    const { subject, html, text } = renderBookingReminder(base);
    expect(subject).toBe("Personal Consultation: Your Appointment Is Coming Up");
    expect(text).toContain("Your appointment is tomorrow at 7:30 pm.");
    expect(text).toContain("When: November 13, 2026, 7:30 pm - 8:00 pm (Asia/Kolkata)");
    expect(text).toContain("Booking ID: #1001");
    expect(html).toContain("Hi Mageswari,");
  });

  it("says 'today' for an appointment later the same day", () => {
    const { text } = renderBookingReminder({
      ...base,
      now: new Date("2026-11-13T04:00:00Z"), // 9:30 am in Kolkata, same day
    });
    expect(text).toContain("Your appointment is today at 7:30 pm.");
  });

  it("falls back to the booking id with no order name", () => {
    expect(renderBookingReminder({ ...base, orderName: null }).text).toContain("Booking ID: bk_1");
  });

  it("names the staff member when there is one", () => {
    const { text } = renderBookingReminder({ ...base, staffName: "Priya" });
    expect(text).toContain("With: Priya");
  });

  it("escapes customer-supplied text", () => {
    const { html } = renderBookingReminder({ ...base, customerName: "<script>x</script>" });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("relativeDay", () => {
  const zone = "Asia/Kolkata";
  const day = (iso: string) => DateTime.fromISO(iso, { zone });

  it("counts calendar days, not hours", () => {
    // 11pm today → 9am tomorrow is 10 hours, but it is still "tomorrow".
    expect(relativeDay(day("2026-11-14T09:00"), day("2026-11-13T23:00"))).toBe("tomorrow");
    // 9am today → 11pm today is 14 hours, and still "today".
    expect(relativeDay(day("2026-11-13T23:00"), day("2026-11-13T09:00"))).toBe("today");
  });

  it("names the weekday within the week, then the date", () => {
    expect(relativeDay(day("2026-11-16T09:00"), day("2026-11-13T09:00"))).toBe("on Monday");
    expect(relativeDay(day("2026-11-25T09:00"), day("2026-11-13T09:00"))).toBe("on November 25");
  });
});
