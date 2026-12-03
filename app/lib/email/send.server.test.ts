import { afterEach, describe, expect, it, vi } from "vitest";

import { emailSetupProblem } from "./send.server";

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
});
