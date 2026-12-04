import type { ActionFunctionArgs } from "@remix-run/node";

import db from "../db.server";
import { runInBackground } from "../lib/background.server";
import { escapeHtml } from "../lib/email/booking-confirmation";
import { sendEmail } from "../lib/email/send.server";
import { authenticate } from "../shopify.server";

/**
 * customers/data_request — mandatory compliance topic.
 *
 * The merchant is the data controller; Shopify notifies us so we can hand them
 * whatever we hold about that customer, and the merchant then has 30 days to
 * pass it on. We assemble the record and email it to the store's contact
 * address. The customer's details are never written to the application logs:
 * the log line only says how many bookings were found and whether the email
 * went out.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);

  const body = payload as {
    customer?: { id?: number | string; email?: string };
    orders_requested?: Array<number | string>;
    data_request?: { id?: number | string };
  };

  // Shopify sends numeric ids; bookings store the GID (see bookings/create.server.ts).
  const orderIds = (body.orders_requested ?? []).map((id) =>
    String(id).startsWith("gid://") ? String(id) : `gid://shopify/Order/${id}`,
  );
  const email = body.customer?.email ?? undefined;

  const filters = [
    ...(orderIds.length ? [{ shopifyOrderId: { in: orderIds } }] : []),
    ...(email ? [{ customerEmail: email }] : []),
  ];

  const bookings = filters.length
    ? await db.booking.findMany({
        where: { shop: { domain: shop }, OR: filters },
        select: {
          id: true,
          shopifyOrderId: true,
          shopifyOrderName: true,
          startsAt: true,
          endsAt: true,
          status: true,
          customerName: true,
          customerEmail: true,
          customerPhone: true,
          intakeAnswers: true,
          createdAt: true,
          service: { select: { title: true } },
        },
      })
    : [];

  const requestId = body.data_request?.id ?? null;
  console.log(`[${topic}] ${shop}: request ${requestId ?? "?"}, ${bookings.length} booking(s) found`);
  if (!bookings.length) return new Response();

  const shopRow = await db.shop.findUnique({ where: { domain: shop }, select: { contactEmail: true } });
  if (!shopRow?.contactEmail) {
    console.error(`[${topic}] ${shop}: request ${requestId ?? "?"} has data but the shop has no contact email`);
    return new Response();
  }
  const to = shopRow.contactEmail;

  runInBackground(`${topic} export for ${shop}`, async () => {
    const record = JSON.stringify(
      { shop, customerId: body.customer?.id ?? null, customerEmail: email ?? null, ordersRequested: orderIds, bookings },
      null,
      2,
    );
    const intro =
      "A customer asked for the data your store holds about them. Below is everything Service Booking " +
      "stores for them. Please pass it on to the customer within 30 days of their request.";
    const sent = await sendEmail({
      to,
      subject: `Customer data request${requestId ? ` #${requestId}` : ""}: Service Booking`,
      text: `${intro}\n\n${record}\n`,
      html: `<p>${escapeHtml(intro)}</p><pre style="white-space:pre-wrap;font-size:12px">${escapeHtml(record)}</pre>`,
    });
    console.log(`[${topic}] ${shop}: export ${sent.ok ? "emailed to the store" : "not sent"}`);
  });

  return new Response();
};
