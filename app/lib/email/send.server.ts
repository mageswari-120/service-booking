/**
 * Transactional email through Resend (https://resend.com, free tier 3,000
 * emails/month). Plain fetch, no SDK.
 *
 * RESEND_API_KEY — from resend.com → API Keys. Unset: emails are skipped (logged).
 * EMAIL_FROM     — e.g. "Bookings <bookings@yourdomain.com>", on a domain
 *                  verified in Resend. Required in production. In development
 *                  it falls back to Resend's test sender (onboarding@resend.dev),
 *                  which only delivers to the Resend account's own address.
 *
 * The setup hints below are for whoever runs the app, so in production they go
 * to the server log only. Merchants can't act on them (the key and sender are
 * shared by every shop), so they see a plain MERCHANT_* line instead.
 */

export interface EmailAttachment {
  filename: string;
  /** The file's text; base64-encoded for the API. */
  content: string;
  /** e.g. "text/calendar; charset=utf-8; method=REQUEST". */
  contentType?: string;
}

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string | null;
  /**
   * The name the email appears to come from — the merchant's shop name. The
   * address itself stays on our verified sending domain (a merchant's own
   * domain isn't verified with our mail provider, so sending as them would
   * fail SPF and land in spam), but the customer sees the shop they booked
   * with rather than ours.
   */
  fromName?: string | null;
  attachments?: EmailAttachment[];
}

export type SendResult = { ok: true; id: string | null } | { ok: false; skipped?: boolean; error: string };

const TEST_SENDER_HINT =
  "EMAIL_FROM uses Resend's test sender (@resend.dev), which only delivers to the Resend " +
  "account owner's own address. Verify a domain at resend.com/domains and set " +
  'EMAIL_FROM="Bookings <bookings@your-verified-domain>" (in .env and on the host).';

const NO_KEY = "RESEND_API_KEY not set: emails are not sent. Add it from resend.com → API Keys (in .env and on the host).";

const NO_SENDER =
  "EMAIL_FROM not set: emails are not sent. Set it to an address on a domain verified in Resend (on the host).";

const MERCHANT_NOT_SET_UP = "Booking emails aren't available right now. Please contact Service Booking support.";
const MERCHANT_PARTLY_SET_UP =
  "Booking emails are only being delivered to some addresses right now. The Email column shows each " +
  "booking's result. Please contact Service Booking support, then resend the ones marked Not sent.";
const MERCHANT_SEND_FAILED = "The email couldn't be sent. Try again later.";

let warnedTestSender = false;

const isProduction = () => process.env.NODE_ENV === "production";

/** Operators get the detail; in production, merchants get the plain line. */
const forMerchant = (detail: string, plain: string) => (isProduction() ? plain : detail);

function senderAddress(): string | null {
  // The real sender comes from EMAIL_FROM (a domain verified in Resend). Only
  // development falls back to Resend's test sender: in production it would
  // fail for every customer.
  if (process.env.EMAIL_FROM) return process.env.EMAIL_FROM;
  return isProduction() ? null : "Bookings <onboarding@resend.dev>";
}

function isTestSender(from: string): boolean {
  return /@resend\.dev>?\s*$/i.test(from);
}

/**
 * Put the shop's name in front of our sending address, so the customer sees
 * "Yogababble <bookings@...>" rather than our own brand.
 *
 * The name is sanitised rather than trusted: it comes from the merchant's
 * Shopify settings, and a stray angle bracket, quote or newline in a From
 * header would either break the header or let someone forge an address into
 * it. Returns the original sender when there is no usable name.
 */
export function applyFromName(from: string, name?: string | null): string {
  if (!name) return from;
  const address = from.match(/<([^>]+)>/)?.[1] ?? from.trim();
  const clean = name
    .replace(/[\r\n]+/g, " ")
    .replace(/["<>]/g, "")
    .trim()
    .slice(0, 78);
  if (!clean) return from;
  // RFC 5322 specials have to be inside a quoted string to stay legal.
  const display = /[(),:;@\\[\].]/.test(clean) ? `"${clean}"` : clean;
  return `${display} <${address}>`;
}

/**
 * Why customers can't get emails with the current setup (no API key, no
 * sender, or Resend's test sender), or null when it looks fine. Operator-facing.
 */
export function emailSetupProblem(): string | null {
  if (!process.env.RESEND_API_KEY) return NO_KEY;
  const from = senderAddress();
  if (!from) return NO_SENDER;
  if (isTestSender(from)) return TEST_SENDER_HINT;
  return null;
}

/**
 * The same, for the merchant's Bookings page banner: the full hint in
 * development, a plain line in production.
 *
 * It must agree with the per-booking Email column, which shows real send
 * results. With no key or sender nothing new goes out, but rows sent earlier
 * rightly read "Sent". With Resend's test sender some sends succeed (to the
 * Resend account's own address) and the rest fail, so the banner says
 * "some", not "can't reach customers".
 */
export function emailSetupNotice(): { title: string; message: string } | null {
  const problem = emailSetupProblem();
  if (!problem) return null;
  if (problem === TEST_SENDER_HINT) {
    return {
      title: "Confirmation emails reach only some customers",
      message: forMerchant(problem, MERCHANT_PARTLY_SET_UP),
    };
  }
  return {
    title: "New confirmation emails aren't being sent",
    message: forMerchant(problem, MERCHANT_NOT_SET_UP),
  };
}

// Say it once at startup, where the operator will see it.
if (isProduction()) {
  const problem = emailSetupProblem();
  if (problem) console.error(`[email] Customer emails will not be sent: ${problem}`);
}

export async function sendEmail(email: OutgoingEmail): Promise<SendResult> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn(`[email] RESEND_API_KEY not set; skipped "${email.subject}"`);
    return { ok: false, skipped: true, error: forMerchant(NO_KEY, MERCHANT_NOT_SET_UP) };
  }
  const from = senderAddress();
  if (!from) {
    console.error(`[email] ${NO_SENDER} Skipped "${email.subject}".`);
    return { ok: false, skipped: true, error: forMerchant(NO_SENDER, MERCHANT_NOT_SET_UP) };
  }
  const testSender = isTestSender(from);
  if (testSender && !warnedTestSender) {
    warnedTestSender = true;
    console.warn(`[email] ${TEST_SENDER_HINT}`);
  }

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: applyFromName(from, email.fromName),
        to: [email.to],
        subject: email.subject,
        html: email.html,
        text: email.text,
        ...(email.replyTo ? { reply_to: email.replyTo } : {}),
        ...(email.attachments?.length
          ? {
              attachments: email.attachments.map((a) => ({
                filename: a.filename,
                content: Buffer.from(a.content, "utf8").toString("base64"),
                ...(a.contentType ? { content_type: a.contentType } : {}),
              })),
            }
          : {}),
      }),
      signal: AbortSignal.timeout(8000),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok) {
      const error = `Resend ${res.status}: ${body.message ?? "unknown error"}`;
      const detail = res.status === 403 && testSender ? `${error} — ${TEST_SENDER_HINT}` : error;
      console.error(`[email] "${email.subject}" not sent: ${detail}`);
      return { ok: false, error: forMerchant(detail, MERCHANT_SEND_FAILED) };
    }
    return { ok: true, id: body.id ?? null };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`[email] "${email.subject}" not sent: ${detail}`);
    return { ok: false, error: forMerchant(detail, MERCHANT_SEND_FAILED) };
  }
}
