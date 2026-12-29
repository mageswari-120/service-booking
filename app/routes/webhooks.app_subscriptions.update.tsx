import type { ActionFunctionArgs } from "@remix-run/node";

import { authenticate } from "../shopify.server";
import { syncPlan } from "../lib/plan/plan.server";

/**
 * A subscription changed. Rather than trust this one payload (an upgrade sends
 * the old plan's CANCELLED and the new plan's ACTIVE, in no fixed order), read
 * the shop's current subscriptions back from Shopify.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, shop, topic } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);
  // No admin context: the app was uninstalled, so there's nothing to sync.
  if (admin) await syncPlan(admin, shop);
  return new Response();
};
