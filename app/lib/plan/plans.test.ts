import { describe, expect, it } from "vitest";

import {
  BILLING_PLANS,
  billingPlanKey,
  describeLimit,
  limitsFor,
  planFor,
  tierForSubscription,
  withinLimit,
} from "./plans";

describe("plans", () => {
  it("falls back to Free for an unknown or missing tier", () => {
    expect(planFor(null).tier).toBe("free");
    expect(planFor("enterprise").tier).toBe("free");
    expect(limitsFor(undefined)).toEqual({ services: 1, staff: 1, selfService: false });
  });

  it("sells every paid tier monthly and yearly", () => {
    expect(BILLING_PLANS.map((b) => b.key)).toEqual([
      "Starter Monthly",
      "Starter Yearly",
      "Growth Monthly",
      "Growth Yearly",
      "Business Monthly",
      "Business Yearly",
    ]);
  });

  it("maps a subscription name back to its tier", () => {
    expect(tierForSubscription(billingPlanKey("growth", "yearly"))).toEqual({
      tier: "growth",
      cycle: "yearly",
    });
    expect(tierForSubscription("Some Other App Plan")).toBeNull();
  });

  it("prices yearly at the advertised saving", () => {
    for (const b of BILLING_PLANS.filter((x) => x.cycle === "yearly")) {
      const plan = planFor(b.tier);
      const saving = 1 - b.amount / (plan.monthly * 12);
      expect(Math.round(saving * 100)).toBe(plan.yearlySavingPercent);
    }
  });

  it("checks limits", () => {
    expect(withinLimit(0, 1)).toBe(true);
    expect(withinLimit(1, 1)).toBe(false);
    expect(withinLimit(999, null)).toBe(true);
    expect(describeLimit(1, "service", "services")).toBe("1 service");
    expect(describeLimit(null, "service", "services")).toBe("unlimited services");
  });
});
