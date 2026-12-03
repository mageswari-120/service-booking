import { describe, expect, it } from "vitest";

import { renderBookingCancellation } from "./booking-cancellation";

const base = {
  shopName: "Yogababble",
  serviceTitle: "Personal Consultation",
  // 14:00 UTC = 7:30 pm in Asia/Kolkata (UTC+5:30)
  startsAt: new Date("2026-11-13T14:00:00Z"),
  endsAt: new Date("2026-11-13T14:30:00Z"),
  timezone: "Asia/Kolkata",
  seats: 2,
  orderName: "#1001",
  bookingId: "bk_1",
  customerName: "Mageswari",
};

describe("renderBookingCancellation", () => {
  it("says the booking is cancelled, with its time in the customer's zone", () => {
    const { subject, html, text } = renderBookingCancellation(base);
    expect(subject).toBe("Personal Consultation: Your Booking Is Cancelled");
    expect(text).toContain("When: November 13, 2026, 7:30 pm - 8:00 pm (Asia/Kolkata)");
    expect(text).toContain("Attendees: 2");
    expect(text).toContain("Booking ID: #1001");
    expect(html).toContain("Hi Mageswari,");
  });

  it("falls back to the booking id and escapes names", () => {
    const { html, text } = renderBookingCancellation({
      ...base,
      orderName: null,
      customerName: null,
      staffName: "Ann <Lee>",
    });
    expect(text).toContain("Booking ID: bk_1");
    expect(text).toContain("With: Ann <Lee>");
    expect(html).toContain("Ann &lt;Lee&gt;");
    expect(html).toContain("Hi,");
  });
});
