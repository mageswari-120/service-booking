import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { redirect } from "@remix-run/node";

import { login } from "../../shopify.server";

/**
 * No login form: App Store requirement 2.3.1 forbids asking merchants to type
 * their myshopify.com domain. A request that already carries `?shop=` (sent by
 * a Shopify surface) still goes through `login`, which redirects into OAuth;
 * anything else lands on the public page, which says to open the app from the
 * Shopify admin.
 */
async function handle(request: Request) {
  if (new URL(request.url).searchParams.get("shop")) {
    // Throws the OAuth redirect for a valid shop; returns errors otherwise.
    await login(request);
  }

  throw redirect("/");
}

export const loader = ({ request }: LoaderFunctionArgs) => handle(request);

export const action = ({ request }: ActionFunctionArgs) => handle(request);
