/**
 * Per-visitor limit on POST /apps/booking/hold. The app proxy signature only
 * proves the request came through the shop's storefront — every visitor gets
 * one — so without this a script could keep every slot "held" forever.
 *
 * Keyed on shop + the client IP Shopify forwards in X-Forwarded-For (first
 * entry; Render appends its own hops after it). In memory: one app instance.
 * Run several instances and each allows its own share, which still bounds it.
 */

export const HOLD_LIMIT = 20;
export const HOLD_WINDOW_MS = 10 * 60_000;
const MAX_KEYS = 50_000;

const hits = new Map<string, number[]>();

/** The storefront visitor's IP, as Shopify's app proxy forwards it. */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  return forwarded.split(",")[0]?.trim() || "unknown";
}

/** Records one hold attempt; false when `key` is over the limit. */
export function allowHold(key: string, now: number = Date.now()): boolean {
  const since = now - HOLD_WINDOW_MS;
  const recent = (hits.get(key) ?? []).filter((t) => t > since);
  if (recent.length >= HOLD_LIMIT) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.delete(key); // re-insert so the Map stays oldest-first
  hits.set(key, recent);
  if (hits.size > MAX_KEYS) {
    for (const [k, times] of hits) {
      if (hits.size <= MAX_KEYS && times[times.length - 1] > since) break;
      hits.delete(k);
    }
  }
  return true;
}

/** Tests only. */
export function resetHoldLimits(): void {
  hits.clear();
}
