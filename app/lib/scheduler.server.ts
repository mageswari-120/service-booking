import { runDueReminders } from "./bookings/reminder.server";

/**
 * The app's background scheduler.
 *
 * Durability comes from the database, not from this timer: every tick re-asks
 * which reminders are due, and each booking is claimed before its email goes
 * out. So a restart mid-tick loses nothing, a tick that never runs is made up
 * by the next one, and running two app instances is safe — both poll, but a
 * booking can only be claimed once.
 *
 * That is the difference from runInBackground (background.server.ts), which
 * holds work in memory and loses it on restart.
 *
 * Env:
 *   REMINDER_POLL_MINUTES — how often to look, default 5. 0 turns the
 *                           in-process scheduler off, for hosts that would
 *                           rather drive it with an external cron hitting
 *                           POST /tasks/reminders.
 */

const DEFAULT_POLL_MINUTES = 5;

function pollMinutes(): number {
  const raw = process.env.REMINDER_POLL_MINUTES;
  if (raw === undefined || raw === "") return DEFAULT_POLL_MINUTES;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return DEFAULT_POLL_MINUTES;
  return Math.min(value, 60);
}

/**
 * One pass, with the errors swallowed and logged: an unhandled rejection
 * inside a timer would take the whole server down.
 *
 * `running` makes a slow pass skip the next tick rather than overlap it.
 */
let running = false;

export async function runSchedulerPass(label = "scheduler"): Promise<void> {
  if (running) {
    console.warn(`[${label}] previous pass still running; skipping this tick`);
    return;
  }
  running = true;
  try {
    const result = await runDueReminders();
    if (result.sent || result.failed) {
      console.log(`[${label}] reminders sent=${result.sent} failed=${result.failed}`);
    }
  } catch (error) {
    console.error(`[${label}] pass failed`, error);
  } finally {
    running = false;
  }
}

// Remix's dev server re-imports modules on change; without this the timers
// would stack up, one per reload.
const GLOBAL_KEY = "__serviceBookingScheduler";
type SchedulerGlobal = typeof globalThis & { [GLOBAL_KEY]?: NodeJS.Timeout };

export function startScheduler(): void {
  const scope = globalThis as SchedulerGlobal;
  if (scope[GLOBAL_KEY]) return;

  const minutes = pollMinutes();
  if (minutes === 0) {
    console.log("[scheduler] REMINDER_POLL_MINUTES=0: in-process scheduler off");
    return;
  }

  const timer = setInterval(() => void runSchedulerPass(), minutes * 60 * 1000);
  // Don't keep the process alive just for the timer.
  timer.unref?.();
  scope[GLOBAL_KEY] = timer;
  console.log(`[scheduler] reminders checked every ${minutes} minute(s)`);

  // A first pass shortly after boot, so a restart doesn't wait a full interval.
  // Delayed a little to stay out of the way of startup and migrations.
  const first = setTimeout(() => void runSchedulerPass("scheduler:first"), 30_000);
  first.unref?.();
}

export function stopScheduler(): void {
  const scope = globalThis as SchedulerGlobal;
  if (!scope[GLOBAL_KEY]) return;
  clearInterval(scope[GLOBAL_KEY]);
  delete scope[GLOBAL_KEY];
}
