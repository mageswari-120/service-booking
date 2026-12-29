import type { AdminApiContext } from "@shopify/shopify-app-remix/server";

import db from "../../db.server";
import {
  limitsFor,
  tierForSubscription,
  type BillingCycle,
  type PlanLimits,
  type PlanTier,
} from "./plans";

/** What the shop is on right now, as Shopify reports it. */
export interface PlanState {
  tier: PlanTier;
  cycle: BillingCycle | null;
  /** AppSubscription GID; null on Free. Needed to cancel. */
  subscriptionId: string | null;
  /** End of the free trial, when the subscription is still in one. */
  trialEndsAt: string | null;
  /**
   * Charges must be test charges: Shopify refuses real ones on development
   * stores. SHOPIFY_BILLING_TEST=true forces test mode on any store (staging).
   */
  testMode: boolean;
}

const PLAN_QUERY = `#graphql
  query ServiceBookingPlan {
    shop { plan { partnerDevelopment } }
    currentAppInstallation {
      activeSubscriptions { id name status test trialDays createdAt }
    }
  }
`;

interface PlanQueryData {
  shop?: { plan?: { partnerDevelopment?: boolean } };
  currentAppInstallation?: {
    activeSubscriptions?: {
      id: string;
      name: string;
      status: string;
      test: boolean;
      trialDays: number;
      createdAt: string;
    }[];
  };
}

function forceTestMode(): boolean {
  return process.env.SHOPIFY_BILLING_TEST === "true";
}

/**
 * Read the shop's subscription from Shopify and store its tier on the Shop row,
 * where the storefront and background work (which have no admin context) read
 * it. Shopify is the source of truth; the stored tier is a cache of it.
 *
 * On a failed lookup the stored tier is kept rather than reset to Free: a
 * paying merchant must not lose features to a network blip.
 */
export async function syncPlan(admin: AdminApiContext, shopDomain: string): Promise<PlanState> {
  let data: PlanQueryData | undefined;
  try {
    const response = await admin.graphql(PLAN_QUERY);
    data = ((await response.json()) as { data?: PlanQueryData }).data;
  } catch (error) {
    console.error(`[plan] subscription lookup failed for ${shopDomain}`, error);
  }

  const testMode = forceTestMode() || data?.shop?.plan?.partnerDevelopment === true;

  if (!data?.currentAppInstallation) {
    const stored = await db.shop.findUnique({ where: { domain: shopDomain }, select: { planHandle: true } });
    return {
      tier: (stored?.planHandle as PlanTier | null) ?? "free",
      cycle: null,
      subscriptionId: null,
      trialEndsAt: null,
      testMode,
    };
  }

  // Test subscriptions count only where test charges are what we create;
  // on a real store they would be a free way to every feature.
  const ours = (data.currentAppInstallation.activeSubscriptions ?? [])
    .filter((s) => s.status === "ACTIVE" && (testMode || !s.test))
    .map((s) => ({ sub: s, plan: tierForSubscription(s.name) }))
    .find((x) => x.plan);

  const tier: PlanTier = ours?.plan?.tier ?? "free";
  await db.shop.updateMany({ where: { domain: shopDomain }, data: { planHandle: tier } });

  let trialEndsAt: string | null = null;
  if (ours && ours.sub.trialDays > 0) {
    const end = new Date(new Date(ours.sub.createdAt).getTime() + ours.sub.trialDays * 86_400_000);
    if (end.getTime() > Date.now()) trialEndsAt = end.toISOString();
  }

  return {
    tier,
    cycle: ours?.plan?.cycle ?? null,
    subscriptionId: ours?.sub.id ?? null,
    trialEndsAt,
    testMode,
  };
}

/** The stored tier's limits, for code with no admin context. */
export async function shopLimits(shopId: string): Promise<PlanLimits & { tier: PlanTier }> {
  const shop = await db.shop.findUnique({ where: { id: shopId }, select: { planHandle: true } });
  const tier = (shop?.planHandle as PlanTier | null) ?? "free";
  return { tier, ...limitsFor(tier) };
}

/**
 * Ids of the services the storefront may book under the shop's plan: the
 * oldest `limit` active ones. Null when the plan has no service limit.
 *
 * Enforced here as well as in the admin because a merchant who downgrades
 * keeps the services they made on a paid plan; only the first ones stay
 * bookable until they upgrade again or pause the rest.
 */
export async function bookableServiceIds(
  shopId: string,
  planHandle: string | null,
): Promise<Set<string> | null> {
  const limit = limitsFor(planHandle).services;
  if (limit == null) return null;
  const rows = await db.service.findMany({
    where: { shopId, active: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: limit,
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}
