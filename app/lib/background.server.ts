/**
 * Run work after the current response has gone out.
 *
 * Shopify gives a webhook 5 seconds to answer, so slow follow-up work (emails,
 * extra Admin API calls) runs here instead of before `return new Response()`.
 * The app is a long-running Node server (remix-serve), so the promise keeps
 * running after the response is sent. It is not durable: work in flight is
 * lost if the process restarts, which is why everything run here must be safe
 * to redo by hand (a failed confirmation email can be resent from the admin
 * Bookings page).
 */
export function runInBackground(label: string, work: () => Promise<unknown>): void {
  void Promise.resolve()
    .then(work)
    .catch((error) => console.error(`[background] ${label} failed`, error));
}
