import { beforeEach, describe, expect, it } from "vitest";

import { allowHold, clientIp, HOLD_LIMIT, HOLD_WINDOW_MS, resetHoldLimits } from "./rate-limit";

describe("allowHold", () => {
  beforeEach(() => resetHoldLimits());

  it("allows HOLD_LIMIT holds per window, then refuses", () => {
    for (let i = 0; i < HOLD_LIMIT; i++) expect(allowHold("shop|1.2.3.4", 1000 + i)).toBe(true);
    expect(allowHold("shop|1.2.3.4", 2000)).toBe(false);
    // Another visitor is unaffected.
    expect(allowHold("shop|5.6.7.8", 2000)).toBe(true);
  });

  it("allows again once the window has passed", () => {
    for (let i = 0; i < HOLD_LIMIT; i++) allowHold("k", 0);
    expect(allowHold("k", HOLD_WINDOW_MS - 1)).toBe(false);
    expect(allowHold("k", HOLD_WINDOW_MS + 1)).toBe(true);
  });
});

describe("clientIp", () => {
  it("takes the first X-Forwarded-For entry", () => {
    const req = new Request("https://x", { headers: { "x-forwarded-for": "9.9.9.9, 10.0.0.1" } });
    expect(clientIp(req)).toBe("9.9.9.9");
    expect(clientIp(new Request("https://x"))).toBe("unknown");
  });
});
