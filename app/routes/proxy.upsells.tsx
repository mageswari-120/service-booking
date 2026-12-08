import type { LoaderFunctionArgs } from "@remix-run/node";

import { loadBookableService } from "../lib/booking/context.server";
import { marketCountry, variantPrice, type PricedVariant } from "../lib/booking/pricing";
import { NOT_BOOKABLE, proxyContext, proxyJson } from "../lib/booking/proxy.server";

const UPSELLS_QUERY = `#graphql
  query ServiceUpsells($ids: [ID!]!, $country: CountryCode, $priced: Boolean!) {
    shop { currencyCode }
    nodes(ids: $ids) {
      ... on ProductVariant {
        id
        title
        price
        contextualPricing(context: { country: $country }) @include(if: $priced) {
          price { amount currencyCode }
        }
        availableForSale
        image { url(transform: { maxWidth: 120 }) }
        product {
          title
          hasOnlyDefaultVariant
          featuredImage { url(transform: { maxWidth: 120 }) }
        }
      }
    }
  }
`;

type VariantNode = (PricedVariant & {
  id?: string;
  title?: string;
  availableForSale?: boolean;
  image?: { url: string } | null;
  product?: {
    title: string;
    hasOnlyDefaultVariant: boolean;
    featuredImage?: { url: string } | null;
  };
}) | null;

/**
 * GET /apps/booking/upsells?variant=<id>
 *
 * A service's add-on products for the popup's second step, when the theme
 * block didn't render them in Liquid — the customer switched to a service
 * sold on another product. Same rows as the Liquid template: available
 * variants only, price in cents (the shopper's market currency with
 * `?country=`, else the shop currency).
 *
 * `{ currency, items: [{ id, title, variantTitle, price, image }] }`; empty
 * items when the service has none or the shop has no offline session.
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { shop, admin } = await proxyContext(request);
  const url = new URL(request.url);
  const variant = url.searchParams.get("variant") ?? "";
  const country = marketCountry(url);
  const service = shop ? await loadBookableService(shop, variant) : null;
  if (!service) return proxyJson(NOT_BOOKABLE, 404);
  if (!admin || !service.upsellVariantIds.length) return proxyJson({ currency: null, items: [] });

  try {
    const res = await admin.graphql(UPSELLS_QUERY, {
      variables: { ids: service.upsellVariantIds, country, priced: !!country },
    });
    const body = (await res.json()) as {
      data?: { shop?: { currencyCode?: string }; nodes?: VariantNode[] };
    };
    const shopCurrency = body.data?.shop?.currencyCode ?? null;
    let currency = shopCurrency;
    const items = (body.data?.nodes ?? [])
      .filter((n): n is NonNullable<VariantNode> => !!n?.id && n.availableForSale === true)
      .map((n) => {
        const priced = variantPrice(n, shopCurrency);
        currency = priced.currency;
        return {
          id: n.id!.split("/").pop(),
          title: n.product?.title ?? "",
          variantTitle: n.product?.hasOnlyDefaultVariant ? null : (n.title ?? null),
          price: priced.price ?? 0,
          image: n.image?.url ?? n.product?.featuredImage?.url ?? null,
        };
      });
    return proxyJson({ currency, items });
  } catch (error) {
    console.error(`[upsells] ${shop}: lookup failed`, error);
    return proxyJson({ currency: null, items: [] });
  }
};
