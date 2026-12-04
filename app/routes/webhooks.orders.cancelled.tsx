import type { ActionFunctionArgs } from "@remix-run/node";

import { runInBackground } from "../lib/background.server";
import { cancelBookingsForOrder, sendCancellationEmail } from "../lib/bookings/cancel.server";
import { lookupShopName } from "../lib/bookings/confirmation.server";
import type { OrderPayload } from "../lib/bookings/order";
import { authenticate } from "../shopify.server";

/**
 * orders/cancelled → the order's bookings are cancelled (their times free up)
 * and each customer gets the "Your Booking Is Cancelled" email.
 *
 * The cancellation is saved before answering; the emails go out after the
 * response, so a slow mail send can't push the webhook past Shopify's
 * 5-second limit. Retries are harmless: an already-cancelled booking isn't
 * returned again, so nobody is emailed twice.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload, admin } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);

  const order = payload as OrderPayload;
  if (order.admin_graphql_api_id == null && order.id == null) return new Response();
  const orderGid = order.admin_graphql_api_id ?? `gid://shopify/Order/${order.id}`;

  const cancelled = await cancelBookingsForOrder(shop, orderGid);
  if (!cancelled.length) return new Response();
  console.log(`[bookings] cancelled ${cancelled.length} booking(s) for ${orderGid}`);

  runInBackground(`cancellation emails for ${shop}`, async () => {
    const shopName = await lookupShopName(shop, admin);
    for (const id of cancelled) await sendCancellationEmail(id, shopName);
  });

  return new Response();
};
