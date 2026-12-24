import { timingSafeEqual } from "crypto";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";

import { runDueReminders } from "../lib/bookings/reminder.server";

/**
 * POST /tasks/reminders — run one reminder pass and report what it did.
 *
 * The in-process scheduler (scheduler.server.ts) already does this on a timer;
 * this endpoint exists so the same pass can be driven by an external cron
 * (Render Cron Job, GitHub Actions, any pinger) on hosts where the web process
 * sleeps or is replaced, and so a pass can be triggered by hand while testing.
 * Running both is safe: each booking is claimed before its email is sent.
 *
 * TASKS_SECRET guards it. Unset, the endpoint refuses every request rather
 * than defaulting to open — an unauthenticated trigger would let anyone make
 * the app send mail.
 */

function authorised(request: Request): boolean {
  const secret = process.env.TASKS_SECRET;
  if (!secret) return false;

  const header = request.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(presented);
  const b = Buffer.from(secret);
  // timingSafeEqual throws on a length mismatch, which would itself leak the
  // length; compare lengths first and still run the constant-time check.
  return a.length === b.length && timingSafeEqual(a, b);
}

export const action = async ({ request }: ActionFunctionArgs) => {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }
  if (!authorised(request)) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const result = await runDueReminders();
    return Response.json({ ok: true, ...result });
  } catch (error) {
    console.error("[tasks/reminders] pass failed", error);
    return Response.json({ ok: false, error: "pass failed" }, { status: 500 });
  }
};

/** GET is not a trigger: a crawler or a preview must never send mail. */
export const loader = async (_args: LoaderFunctionArgs) =>
  new Response("Method not allowed", { status: 405 });
