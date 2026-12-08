/**
 * Calendar-day labels for the admin, in the Bookings list's style
 * ("Fri, Nov 20, 2026"), so a day reads the same on every page.
 */

const DAY_FORMAT = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  // A "YYYY-MM-DD" day has no zone: read and print it in UTC so it never
  // shifts by one in the viewer's zone.
  timeZone: "UTC",
});

/** "2026-11-20" → "Fri, Nov 20, 2026"; anything else is returned as is. */
export function formatDay(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? day : DAY_FORMAT.format(date);
}

/** Today as "YYYY-MM-DD" in `timeZone` (the shop's), for "past" checks. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  // en-CA prints ISO-style dates.
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
