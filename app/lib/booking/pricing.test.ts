import { describe, expect, it } from "vitest";

import { marketCountry, variantPrice } from "./pricing";

describe("marketCountry", () => {
  it("reads a two-letter country", () => {
    expect(marketCountry(new URL("https://x.test/?country=fr"))).toBe("FR");
  });
  it("ignores missing or malformed values", () => {
    expect(marketCountry(new URL("https://x.test/"))).toBeNull();
    expect(marketCountry(new URL("https://x.test/?country=FRA"))).toBeNull();
    expect(marketCountry(new URL("https://x.test/?country=1"))).toBeNull();
  });
});

describe("variantPrice", () => {
  it("prefers the market price and currency", () => {
    expect(
      variantPrice(
        { price: "1400.00", contextualPricing: { price: { amount: "14.95", currencyCode: "EUR" } } },
        "INR",
      ),
    ).toEqual({ price: 1495, currency: "EUR" });
  });
  it("falls back to the base price in the shop currency", () => {
    expect(variantPrice({ price: "1400.00" }, "INR")).toEqual({ price: 140000, currency: "INR" });
    expect(variantPrice({ price: "1400.00", contextualPricing: null }, "INR")).toEqual({
      price: 140000,
      currency: "INR",
    });
  });
  it("is null when Shopify returned nothing", () => {
    expect(variantPrice(null, "INR")).toEqual({ price: null, currency: "INR" });
  });
});
