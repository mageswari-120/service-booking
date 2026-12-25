import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Login-free "manage my booking" links.
 *
 * A booking email can't ask the customer to sign in — most stores have no
 * customer accounts, and the person who booked may not be the account holder.
 * So the link carries its own proof: an HMAC over the booking id *and* the
 * action it authorises.
 *
 * Scoping per action matters. A cancel link that also moved the appointment
 * would let a forwarded "cancel" mail be used to rebook, and a reschedule link
 * pasted into a chat would be able to destroy the booking. One token, one verb.
 *
 * Format: `<bookingId>.<action>.<base64url HMAC-SHA256("<bookingId>.<action>")>`
 *
 * The signature is unkeyed to anything that changes, so a link keeps working
 * after a reschedule — the customer can move an appointment twice from the
 * original email. Expiry is a policy question (manage-policy.ts), not a
 * token one: the cutoff is measured against the appointment, not the link.
 */

export const MANAGE_ACTIONS = ["cancel", "reschedule"] as const;

export type ManageAction = (typeof MANAGE_ACTIONS)[number];

export interface ManageClaim {
  bookingId: string;
  action: ManageAction;
}

function isAction(value: string): value is ManageAction {
  return (MANAGE_ACTIONS as readonly string[]).includes(value);
}

export function signManageToken(
  bookingId: string,
  action: ManageAction,
  secret: string,
): string {
  const payload = `${bookingId}.${action}`;
  return `${payload}.${mac(payload, secret)}`;
}

/**
 * The booking id and action a token authorises, or null when the token is
 * missing, malformed, or not signed with `secret`.
 *
 * The caller must treat null exactly as it treats an unknown booking id — see
 * the note in manage.ts about not leaking which ids exist.
 */
export function verifyManageToken(
  token: string | null | undefined,
  secret: string,
): ManageClaim | null {
  if (!token) return null;

  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const signature = token.slice(dot + 1);

  const split = payload.lastIndexOf(".");
  if (split <= 0) return null;
  const bookingId = payload.slice(0, split);
  const action = payload.slice(split + 1);
  if (!bookingId || !isAction(action)) return null;

  const given = Buffer.from(signature);
  const expected = Buffer.from(mac(payload, secret));
  // timingSafeEqual throws on a length mismatch, so check that first. The
  // length of an HMAC is not a secret.
  if (given.length !== expected.length) return null;
  if (!timingSafeEqual(given, expected)) return null;

  return { bookingId, action };
}

/**
 * The secret the links are signed with. Deliberately its own variable rather
 * than reusing BOOKING_HOLD_SECRET: a hold token lives for minutes inside the
 * customer's own cart, a manage link sits in an inbox for months, so the two
 * should be rotatable independently.
 */
export function manageSecret(): string {
  const secret = process.env.BOOKING_MANAGE_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error(
      "BOOKING_MANAGE_SECRET is missing or too short. Generate one with: openssl rand -hex 32",
    );
  }
  return secret;
}

function mac(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

/**
 * The storefront URL of a manage link, one per action.
 *
 * It points at the shop's own domain, not the app's: the app proxy is what
 * makes /apps/booking/* reach this app, and a link to onrender.com would both
 * look like phishing to the customer and arrive without a verified signature.
 * The path follows [app_proxy] in shopify.app.toml — prefix "apps", subpath
 * "booking" — so /apps/booking/manage is served by routes/proxy.manage.tsx.
 *
 * This lives here rather than in manage.server.ts so the email layer can build
 * links without importing the server layer, which imports the email layer.
 */
export function manageUrl(
  shopDomain: string,
  bookingId: string,
  action: ManageAction,
  secret: string = manageSecret(),
): string {
  const token = signManageToken(bookingId, action, secret);
  return `https://${shopDomain}/apps/booking/manage?token=${encodeURIComponent(token)}`;
}

/** Both links for one booking, for the emails. */
export function manageUrls(
  shopDomain: string,
  bookingId: string,
  secret: string = manageSecret(),
): Record<ManageAction, string> {
  const urls = {} as Record<ManageAction, string>;
  for (const action of MANAGE_ACTIONS) {
    urls[action] = manageUrl(shopDomain, bookingId, action, secret);
  }
  return urls;
}
