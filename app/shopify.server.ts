import "@shopify/shopify-app-remix/adapters/node";
import {
  ApiVersion,
  AppDistribution,
  BillingInterval,
  shopifyApp,
} from "@shopify/shopify-app-remix/server";
import { PrismaSessionStorage } from "@shopify/shopify-app-session-storage-prisma";
import prisma from "./db.server";
import { BILLING_PLANS } from "./lib/plan/plans";

// One Shopify billing plan per paid tier and cycle; see app/lib/plan/plans.ts.
const billing = Object.fromEntries(
  BILLING_PLANS.map((b) => [
    b.key,
    {
      trialDays: b.trialDays,
      lineItems: [
        {
          amount: b.amount,
          currencyCode: "USD",
          interval: b.cycle === "monthly" ? BillingInterval.Every30Days : BillingInterval.Annual,
        },
      ],
    },
  ]),
) as Record<
  string,
  {
    trialDays: number;
    lineItems: { amount: number; currencyCode: string; interval: BillingInterval.Every30Days | BillingInterval.Annual }[];
  }
>;

const shopify = shopifyApp({
  apiKey: process.env.SHOPIFY_API_KEY,
  apiSecretKey: process.env.SHOPIFY_API_SECRET || "",
  apiVersion: ApiVersion.October26,
  scopes: process.env.SCOPES?.split(","),
  appUrl: process.env.SHOPIFY_APP_URL || "",
  authPathPrefix: "/auth",
  sessionStorage: new PrismaSessionStorage(prisma),
  distribution: AppDistribution.AppStore,
  billing,
  future: {
    unstable_newEmbeddedAuthStrategy: true,
    expiringOfflineAccessTokens: true,
  },
  ...(process.env.SHOP_CUSTOM_DOMAIN
    ? { customShopDomains: [process.env.SHOP_CUSTOM_DOMAIN] }
    : {}),
});

export default shopify;
export const apiVersion = ApiVersion.October26;
export const addDocumentResponseHeaders = shopify.addDocumentResponseHeaders;
export const authenticate = shopify.authenticate;
export const unauthenticated = shopify.unauthenticated;
export const login = shopify.login;
export const registerWebhooks = shopify.registerWebhooks;
export const sessionStorage = shopify.sessionStorage;
