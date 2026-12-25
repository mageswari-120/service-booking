import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { DateTime } from "luxon";

import { proxyShop } from "../lib/booking/proxy.server";
import {
  cancelFromLink,
  rescheduleFromLink,
  viewBooking,
  type ManageBooking,
  type ManageRefusal,
} from "../lib/bookings/manage";
import { cutoffAt } from "../lib/bookings/manage-policy";
import type { ManageAction } from "../lib/bookings/manage-token";
import { manageDeps } from "../lib/bookings/manage.server";

/**
 * GET  /apps/booking/manage?token=<signed token>  — the customer's page
 * POST /apps/booking/manage                       — cancel, or move to `startsAt`
 *
 * The login-free page the links in a booking email open. The token proves
 * which booking and which action (see manage-token.ts); there is no session
 * and no customer account involved.
 *
 * This route answers with a complete HTML document rather than rendering
 * through the Remix root: the root layout is the embedded admin's (App Bridge,
 * Polaris), which has no business loading on a storefront page, and a plain
 * document with a plain form needs no JavaScript to work at all.
 *
 * Every rule lives in manage.ts. This file only turns a request into its
 * arguments and the result into a page.
 */

export const loader = async ({ request }: LoaderFunctionArgs) => {
  // Verifies Shopify's app proxy signature; throws a 400 on a forged request.
  await proxyShop(request);
  const token = new URL(request.url).searchParams.get("token");

  const result = await viewBooking(token, manageDeps());
  if (!result.ok) return page(refusalPage(result.refusal), 404);

  const { booking, action, allowed, refusal } = result.value;
  return page(
    allowed ? formPage(booking, action, token!) : detailsPage(booking, refusal!),
    200,
  );
};

export const action = async ({ request }: ActionFunctionArgs) => {
  await proxyShop(request);
  const form = await request.formData();
  const token = str(form.get("token"));
  const intent = str(form.get("intent"));
  const deps = manageDeps();

  if (intent === "cancel") {
    const result = await cancelFromLink(token, deps);
    if (!result.ok) return page(refusalPage(result.refusal), statusFor(result.refusal));
    return page(
      done(
        "Your booking is cancelled",
        `We have cancelled ${escapeHtml(result.value.booking.serviceTitle)}.` +
          emailNote(result.value.emailError, "cancellation"),
      ),
    );
  }

  if (intent === "reschedule") {
    const booking = await viewBooking(token, deps);
    // The zone the typed time is read in: the customer's own, the same one the
    // page shows their appointment in. A naive "2026-12-27T10:00" means 10am
    // where they are, not 10am UTC.
    const zone = booking.ok ? booking.value.booking.timezone : "UTC";
    const startsAt = parseLocal(str(form.get("startsAt")), zone);

    const result = await rescheduleFromLink(token, startsAt, deps);
    if (!result.ok) {
      // Re-show the form under the error, so the customer can pick again
      // without hunting for the link in their email.
      if (result.refusal === "slot-unavailable" || result.refusal === "bad-time") {
        if (booking.ok && booking.value.allowed) {
          return page(
            notice(messageFor(result.refusal)) +
              formPage(booking.value.booking, "reschedule", token!),
            409,
          );
        }
      }
      return page(refusalPage(result.refusal), statusFor(result.refusal));
    }
    const { value } = result;
    return page(
      done(
        "Your booking is moved",
        `${escapeHtml(value.booking.serviceTitle)} is now ` +
          `${escapeHtml(formatRange(value.startsAt, value.endsAt, value.booking.timezone))}.` +
          emailNote(value.emailError, "confirmation"),
      ),
    );
  }

  return page(refusalPage("invalid-link"), 400);
};

// ---------------------------------------------------------------------------
// Request helpers
// ---------------------------------------------------------------------------

function str(value: FormDataEntryValue | null): string | null {
  return typeof value === "string" ? value : null;
}

/**
 * A `datetime-local` value ("2026-12-27T10:00") read in the customer's zone.
 * Returns null on anything else, which manage.ts refuses as `bad-time`; the
 * server re-validates the instant against the slot engine regardless.
 */
function parseLocal(value: string | null, zone: string): Date | null {
  if (!value) return null;
  const parsed = DateTime.fromISO(value, { zone });
  return parsed.isValid ? parsed.toJSDate() : null;
}

/** The HTTP status that fits a refusal, for logs and crawlers. */
function statusFor(refusal: ManageRefusal): number {
  if (refusal === "invalid-link") return 404;
  if (refusal === "slot-unavailable") return 409;
  return 403;
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

function page(body: string, status = 200): Response {
  return new Response(document(body), {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      // The page states a live booking's time and carries a token in its URL.
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      // Nothing here should be framed, indexed, or followed by a crawler.
      "X-Frame-Options": "DENY",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}

function formPage(booking: ManageBooking, action: ManageAction, token: string): string {
  const when = formatRange(booking.startsAt, booking.endsAt, booking.timezone);
  const deadline = DateTime.fromJSDate(
    cutoffAt(booking.startsAt, booking.policy.cutoffHours),
    { zone: booking.timezone },
  ).toFormat("d LLL yyyy, h:mm a");

  if (action === "cancel") {
    return `
      <h1>Cancel your booking</h1>
      ${summary(booking, when)}
      <form method="post">
        <input type="hidden" name="token" value="${escapeAttr(token)}">
        <input type="hidden" name="intent" value="cancel">
        <button type="submit" class="danger">Cancel this booking</button>
      </form>
      <p class="muted">Cancelling here does not refund the order. If you paid,
      the store will be in touch about that.</p>`;
  }

  // The rough edge: a plain datetime-local, not the storefront's slot picker,
  // so the customer is typing into the dark and finds out on submit whether
  // the time was open. The server re-validates against the slot engine, so
  // nothing invalid can be booked — but swap the real picker in before
  // merchants see this.
  const min = DateTime.fromJSDate(booking.startsAt, { zone: booking.timezone })
    .toFormat("yyyy-LL-dd'T'HH:mm");
  return `
    <h1>Move your booking</h1>
    ${summary(booking, when)}
    <form method="post">
      <input type="hidden" name="token" value="${escapeAttr(token)}">
      <input type="hidden" name="intent" value="reschedule">
      <label for="startsAt">New date and time</label>
      <input type="datetime-local" id="startsAt" name="startsAt" value="${escapeAttr(min)}" required>
      <p class="muted">Times are ${escapeHtml(zoneLabel(booking.timezone))}. The new time must
      also be at least ${booking.policy.cutoffHours} hours away, and still open.</p>
      <button type="submit">Move this booking</button>
    </form>
    <p class="muted">You can change this until ${escapeHtml(deadline)}.</p>`;
}

/** The appointment, with an explanation instead of a button. */
function detailsPage(booking: ManageBooking, refusal: ManageRefusal): string {
  const when = formatRange(booking.startsAt, booking.endsAt, booking.timezone);
  return `
    <h1>Your booking</h1>
    ${summary(booking, when)}
    ${notice(messageFor(refusal))}`;
}

function refusalPage(refusal: ManageRefusal): string {
  return `<h1>We can't open this link</h1>${notice(messageFor(refusal))}`;
}

function summary(booking: ManageBooking, when: string): string {
  const rows: [string, string][] = [
    ["Service", booking.serviceTitle],
    ["When", when],
    ...(booking.staffName ? ([["With", booking.staffName]] as [string, string][]) : []),
    ...(booking.seats > 1 ? ([["People", String(booking.seats)]] as [string, string][]) : []),
    ...(booking.orderName ? ([["Order", booking.orderName]] as [string, string][]) : []),
  ];
  return `<dl>${rows
    .map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`)
    .join("")}</dl>`;
}

function done(title: string, bodyHtml: string): string {
  return `<h1>${escapeHtml(title)}</h1><p>${bodyHtml}</p>`;
}

function notice(message: string): string {
  return `<p class="notice">${escapeHtml(message)}</p>`;
}

/** Said in the page when the change went through but the email didn't. */
function emailNote(error: string | undefined, kind: string): string {
  if (!error) return "";
  return ` <span class="muted">We couldn't send the ${escapeHtml(kind)} email, so keep
    this page for your records — the change itself is saved.</span>`;
}

/**
 * What each refusal says to a customer. Note that `invalid-link` covers a
 * forged signature *and* an unknown booking, deliberately: the wording must
 * not reveal which, or the endpoint becomes a way to test whether a booking id
 * exists. See manage.ts.
 */
function messageFor(refusal: ManageRefusal): string {
  switch (refusal) {
    case "invalid-link":
      return "This link isn't valid. It may have been mistyped or cut short by your email app. Please use the link in your booking email, or contact the store.";
    case "disabled":
      return "This booking can't be changed online. Please contact the store.";
    case "already-cancelled":
      return "This booking is already cancelled.";
    case "closed":
      return "This booking has already taken place. Please contact the store if that's not right.";
    case "past-cutoff":
      return "It's too late to change this booking online. Please contact the store.";
    case "new-time-past-cutoff":
      return "That time is too soon. Please choose one further ahead.";
    case "reschedule-limit":
      return "This booking has been moved as many times as the store allows. Please contact them to change it again.";
    case "slot-unavailable":
      return "That time isn't available — it may have been taken, or the store may be closed then. Please choose another.";
    case "bad-time":
      return "We couldn't read that date and time. Please choose again.";
  }
}

// ---------------------------------------------------------------------------
// Formatting and escaping
// ---------------------------------------------------------------------------

function formatRange(startsAt: Date, endsAt: Date, timezone: string): string {
  const from = DateTime.fromJSDate(startsAt, { zone: timezone });
  const to = DateTime.fromJSDate(endsAt, { zone: timezone });
  return `${from.toFormat("cccc d LLLL yyyy, h:mm a")} – ${to.toFormat("h:mm a")} (${zoneLabel(timezone)})`;
}

function zoneLabel(timezone: string): string {
  return timezone.replace(/_/g, " ");
}

/** Escape for HTML text. Every value below is customer or merchant supplied. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Escape for a double-quoted attribute. */
function escapeAttr(value: string): string {
  return escapeHtml(value).replace(/"/g, "&quot;");
}

function document(body: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Manage your booking</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
         margin: 0; padding: 2rem 1.25rem; max-width: 34rem; }
  h1 { font-size: 1.4rem; margin: 0 0 1rem; }
  dl { display: grid; grid-template-columns: auto 1fr; gap: .35rem 1rem;
       margin: 0 0 1.5rem; }
  dt { font-weight: 600; }
  dd { margin: 0; }
  label { display: block; font-weight: 600; margin-bottom: .35rem; }
  input[type=datetime-local] { font: inherit; padding: .5rem; width: 100%;
       box-sizing: border-box; }
  button { font: inherit; padding: .6rem 1.1rem; margin-top: .75rem;
       cursor: pointer; border: 1px solid currentColor; background: transparent; }
  button.danger { color: #b3261e; }
  .muted { opacity: .75; font-size: .9rem; }
  .notice { border-left: 3px solid currentColor; padding-left: .75rem; }
</style>
</head>
<body>
${body}
</body>
</html>`;
}
