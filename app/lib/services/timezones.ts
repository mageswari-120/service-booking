/**
 * The service form's timezone choices: every zone the server's Intl knows,
 * plus the service's saved zone when that list lacks it.
 *
 * Intl lists one name per zone (Node lists `Asia/Calcutta`, not its newer
 * alias `Asia/Kolkata`). A saved zone missing from the list left the Select
 * with no matching option, so Polaris showed the first one — "Store
 * timezone" — while slots kept running in the saved zone.
 */
export function timezoneChoices(supported: readonly string[], saved: string | null | undefined): string[] {
  if (!saved || supported.includes(saved)) return [...supported];
  return [...supported, saved].sort();
}
