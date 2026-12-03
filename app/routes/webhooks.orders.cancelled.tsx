import type { ActionFunctionArgs } from "@remix-run/node";

import { cancelBookingsForOrder } from "../lib/bookings/cancel.server";
import { lookupShopName } from "../lib/bookings/confirmation.server";
import type { OrderPayload } from "../lib/bookings/order";
import { authenticate } from "../shopify.server";

/**
 * orders/cancelled → the order's bookings are cancelled (their times free up)
 * and each customer gets the "Your Booking Is Cancelled" email.
 *
 * Always 200: retries are harmless (an already-cancelled booking is skipped,
 * so nobody is emailed twice), and a mail problem shouldn't make Shopify
 * resend the whole order.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload, admin } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);

  const order = payload as OrderPayload;
  if (order.admin_graphql_api_id == null && order.id == null) return new Response();
  const orderGid = order.admin_graphql_api_id ?? `gid://shopify/Order/${order.id}`;

  const shopName = await lookupShopName(shop, admin);
  const results = await cancelBookingsForOrder(shop, orderGid, shopName);
  if (results.length) console.log(`[bookings] cancelled ${results.length} booking(s) for ${orderGid}`);
  return new Response();
};
