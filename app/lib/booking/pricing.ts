/**
 * Prices for the storefront popup in the shopper's market currency.
 *
 * The Admin API `price` is in the shop's base currency; a shopper on another
 * market (EUR on an INR shop) pays the market's price, which Liquid shows on
 * the product page. The popup asks for `contextualPricing` in the shopper's
 * country so its total matches what the cart will charge.
 */

/** `?country=FR` from the widget (Liquid `localization.country.iso_code`); null if absent or malformed. */
export function marketCountry(url: URL): string | null {
  const raw = (url.searchParams.get("country") ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(raw) ? raw : null;
}

export type PricedVariant = {
  price?: string | null;
  contextualPricing?: { price?: { amount?: string; currencyCode?: string } | null } | null;
};

/**
 * Price in cents and its currency: the market price when Shopify returned
 * one, else the base price in the shop currency.
 */
export function variantPrice(
  node: PricedVariant | null | undefined,
  shopCurrency: string | null,
): { price: number | null; currency: string | null } {
  const market = node?.contextualPricing?.price;
  if (market?.amount != null && market.currencyCode) {
    return { price: toCents(market.amount), currency: market.currencyCode };
  }
  if (node?.price != null) return { price: toCents(node.price), currency: shopCurrency };
  return { price: null, currency: shopCurrency };
}

function toCents(amount: string): number {
  return Math.round(Number(amount) * 100);
}
