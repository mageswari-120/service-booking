import { afterEach, describe, expect, it, vi } from "vitest";

import { emailSetupNotice, emailSetupProblem } from "./send.server";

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
    expect(notice).toMatch(/contact Service Booking support/);
    expect(notice).not.toMatch(/RESEND|\.env|EMAIL_FROM/);
  });

  it("shows the full hint in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("RESEND_API_KEY", "");
    expect(emailSetupNotice()).toMatch(/RESEND_API_KEY not set/);
  });

  it("is null when emails can go out", () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "Bookings <bookings@mail.example.com>");
    expect(emailSetupNotice()).toBeNull();
  });
});
