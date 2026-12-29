/**
 * The app's pricing plans, and what each one allows.
 *
 * Pure (no Shopify, no DB) so the limits are unit-tested and the same table
 * drives the billing config, the pricing page and every place a limit is
 * enforced. Prices are in USD; Shopify bills the merchant in their own
 * billing currency.
 *
 * Each paid tier is sold two ways, monthly and yearly, and each way is its own
 * Shopify billing plan (BILLING_PLANS). The name of the subscription Shopify
 * returns is that billing plan's key, which is how a subscription maps back to
 * a tier (tierForSubscription).
 */

export type PlanTier = "free" | "starter" | "growth" | "business";
export type BillingCycle = "monthly" | "yearly";

export interface PlanLimits {
  /** Active services the storefront will take bookings for. Null = unlimited. */
  services: number | null;
  /** Active staff members. Null = unlimited. */
  staff: number | null;
  /** Customers may reschedule and cancel from their booking email. */
  selfService: boolean;
}

export interface Plan {
  tier: PlanTier;
  name: string;
  tagline: string;
  /** USD per 30 days. 0 for free. */
  monthly: number;
  /** USD per year. 0 for free. */
  yearly: number;
  /** Percent saved by paying yearly, as shown on the pricing page. */
  yearlySavingPercent: number;
  trialDays: number;
  limits: PlanLimits;
  /** Shown on the pricing page. Only list things the app actually does. */
  features: string[];
}

export const PLANS: readonly Plan[] = [
  {
    tier: "free",
    name: "Free",
    tagline: "For trying it out with one service",
    monthly: 0,
    yearly: 0,
    yearlySavingPercent: 0,
    trialDays: 0,
    limits: { services: 1, staff: 1, selfService: false },
    features: [
      "Unlimited bookings",
      "1 service & 1 team member",
      "Minute / hour scheduling",
      "Lead time & buffer time",
      "Blockout dates & slots",
      "Email confirmations & reminders",
      "Timezone support",
    ],
  },
  {
    tier: "starter",
    name: "Starter",
    tagline: "For a small team",
    monthly: 10,
    yearly: 108,
    yearlySavingPercent: 10,
    trialDays: 14,
    limits: { services: null, staff: 5, selfService: true },
    features: [
      "Everything in Free",
      "Unlimited services",
      "Up to 5 team members",
      "Customer reschedule & cancel",
      "Group bookings & capacity per slot",
      "Combo services & add-ons",
    ],
  },
  {
    tier: "growth",
    name: "Growth",
    tagline: "For a growing business",
    monthly: 20,
    yearly: 204,
    yearlySavingPercent: 15,
    trialDays: 14,
    limits: { services: null, staff: 10, selfService: true },
    features: ["Everything in Starter", "Up to 10 team members"],
  },
  {
    tier: "business",
    name: "Business",
    tagline: "For multi-staff businesses",
    monthly: 40,
    yearly: 408,
    yearlySavingPercent: 15,
    trialDays: 14,
    limits: { services: null, staff: 20, selfService: true },
    features: ["Everything in Growth", "Up to 20 team members", "Priority support"],
  },
];

export const FREE_PLAN = PLANS[0];

/** Shopify billing plan key for a paid tier and cycle, e.g. "Starter Monthly". */
export function billingPlanKey(tier: PlanTier, cycle: BillingCycle): string {
  const plan = planFor(tier);
  return `${plan.name} ${cycle === "monthly" ? "Monthly" : "Yearly"}`;
}

/** Every Shopify billing plan: each paid tier, monthly and yearly. */
export const BILLING_PLANS = PLANS.filter((p) => p.monthly > 0).flatMap((p) =>
  (["monthly", "yearly"] as const).map((cycle) => ({
    key: billingPlanKey(p.tier, cycle),
    tier: p.tier,
    cycle,
    amount: cycle === "monthly" ? p.monthly : p.yearly,
    trialDays: p.trialDays,
  })),
);

export function planFor(tier: string | null | undefined): Plan {
  return PLANS.find((p) => p.tier === tier) ?? FREE_PLAN;
}

export function limitsFor(tier: string | null | undefined): PlanLimits {
  return planFor(tier).limits;
}

/** Tier and cycle of a Shopify subscription name; null for one that isn't ours. */
export function tierForSubscription(
  name: string,
): { tier: PlanTier; cycle: BillingCycle } | null {
  const match = BILLING_PLANS.find((b) => b.key === name);
  return match ? { tier: match.tier, cycle: match.cycle } : null;
}

export function isPaidTier(tier: string): tier is Exclude<PlanTier, "free"> {
  return PLANS.some((p) => p.tier === tier && p.monthly > 0);
}

/** True when one more item fits under `limit` (null = unlimited). */
export function withinLimit(current: number, limit: number | null): boolean {
  return limit == null || current < limit;
}

/** "1 service", "5 team members", "unlimited services". */
export function describeLimit(limit: number | null, singular: string, plural: string): string {
  if (limit == null) return `unlimited ${plural}`;
  return `${limit} ${limit === 1 ? singular : plural}`;
}
