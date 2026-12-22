import { afterEach, describe, expect, it, vi } from "vitest";

import { applyFromName, emailSetupNotice, emailSetupProblem } from "./send.server";

describe("applyFromName", () => {
  it("puts the shop's name in front of our sending address", () => {
    expect(applyFromName("Bookings <bookings@mail.example.com>", "Yogababble")).toBe(
      "Yogababble <bookings@mail.example.com>",
    );
  });

  it("keeps the address when the sender is bare", () => {
    expect(applyFromName("bookings@mail.example.com", "Yogababble")).toBe(
      "Yogababble <bookings@mail.example.com>",
    );
  });

  it("leaves the sender alone when there is no usable name", () => {
    const from = "Bookings <bookings@mail.example.com>";
    expect(applyFromName(from)).toBe(from);
    expect(applyFromName(from, null)).toBe(from);
    expect(applyFromName(from, "   ")).toBe(from);
  });

  it("quotes a name holding characters a From header reserves", () => {
    expect(applyFromName("Bookings <bookings@mail.example.com>", "Patel, Singh & Co.")).toBe(
      '"Patel, Singh & Co." <bookings@mail.example.com>',
    );
  });

  it("cannot be used to forge an address or inject a header", () => {
    const forged = applyFromName(
      "Bookings <bookings@mail.example.com>",
      'Evil" <attacker@evil.com>\r\nBcc: victim@example.com',
    );
    // The name is defanged into a quoted string: no second address can escape
    // it, and no newline can start a header of its own.
    expect(forged).not.toMatch(/[\r\n]/);
    expect(forged).not.toContain("<attacker@evil.com>");
    expect(forged.endsWith("<bookings@mail.example.com>")).toBe(true);
    expect(forged.startsWith('"')).toBe(true);
  });
});

describe("emailSetupProblem", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("flags a missing API key", () => {
    vi.stubEnv("RESEND_API_KEY", "");
    vi.stubEnv("EMAIL_FROM", "Bookings <bookings@example.com>");
    expect(emailSetupProblem()).toMatch(/RESEND_API_KEY not set/);
  });

  it("flags Resend's test sender, set or by default", () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "Bookings <onboarding@resend.dev>");
    expect(emailSetupProblem()).toMatch(/test sender/);
    vi.stubEnv("EMAIL_FROM", "");
    expect(emailSetupProblem()).toMatch(/test sender/);
  });

  it("is fine with a key and a real sender", () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "Bookings <bookings@mail.example.com>");
    expect(emailSetupProblem()).toBeNull();
  });

  it("has no test-sender fallback in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "");
    expect(emailSetupProblem()).toMatch(/EMAIL_FROM not set/);
  });
});

describe("emailSetupNotice", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("shows merchants a plain line in production, without setup details", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RESEND_API_KEY", "");
    const notice = emailSetupNotice();
    expect(notice?.title).toMatch(/aren't being sent/);
    expect(notice?.message).toMatch(/contact Service Booking support/);
    expect(notice?.message).not.toMatch(/RESEND|\.env|EMAIL_FROM/);
  });

  it("says 'only some' for Resend's test sender, which still delivers to one address", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "Bookings <onboarding@resend.dev>");
    const notice = emailSetupNotice();
    expect(notice?.title).toMatch(/only some customers/);
    expect(notice?.message).toMatch(/Email column/);
    expect(notice?.message).not.toMatch(/resend\.dev|EMAIL_FROM/);
  });

  it("shows the full hint in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("RESEND_API_KEY", "");
    expect(emailSetupNotice()?.message).toMatch(/RESEND_API_KEY not set/);
  });

  it("is null when emails can go out", () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "Bookings <bookings@mail.example.com>");
    expect(emailSetupNotice()).toBeNull();
  });
});
