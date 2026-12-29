import { useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { useFetcher, useLoaderData } from "@remix-run/react";
import {
  Badge,
  Banner,
  BlockStack,
  Box,
  Button,
  ButtonGroup,
  Card,
  Divider,
  InlineGrid,
  InlineStack,
  Layout,
  List,
  Page,
  Text,
} from "@shopify/polaris";

import db from "../db.server";
import { authenticate } from "../shopify.server";
import { getOrCreateShop } from "../lib/shop.server";
import { syncPlan } from "../lib/plan/plan.server";
import {
  billingPlanKey,
  describeLimit,
  isPaidTier,
  planFor,
  PLANS,
  type BillingCycle,
} from "../lib/plan/plans";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = await getOrCreateShop(session.shop, admin);
  const [state, services, staff] = await Promise.all([
    syncPlan(admin, session.shop),
    db.service.count({ where: { shopId: shop.id, active: true } }),
    db.staff.count({ where: { shopId: shop.id, active: true } }),
  ]);
  return { state, usage: { services, staff } };
};

type ActionResult = { ok: false; error: string } | { ok: true };

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, billing, session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const state = await syncPlan(admin, session.shop);

  if (intent === "subscribe") {
    const tier = String(form.get("tier") ?? "");
    const cycle = form.get("cycle") === "yearly" ? "yearly" : "monthly";
    if (!isPaidTier(tier)) return { ok: false, error: "Unknown plan." } satisfies ActionResult;
    // Throws the redirect to Shopify's approval page; App Bridge follows it.
    // Shopify replaces the current subscription once the new one is approved.
    await billing.request({
      plan: billingPlanKey(tier, cycle),
      isTest: state.testMode,
      returnUrl: `https://${session.shop}/admin/apps/${process.env.SHOPIFY_API_KEY}/app/pricing`,
    });
    return { ok: true } satisfies ActionResult;
  }

  if (intent === "cancel") {
    if (!state.subscriptionId) return { ok: true } satisfies ActionResult;
    await billing.cancel({
      subscriptionId: state.subscriptionId,
      isTest: state.testMode,
      prorate: true,
    });
    await syncPlan(admin, session.shop);
    return { ok: true } satisfies ActionResult;
  }

  return { ok: false, error: "Unknown action." } satisfies ActionResult;
};

function price(amount: number): string {
  return Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`;
}

export default function PricingPage() {
  const { state, usage } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<ActionResult>();
  const [cycle, setCycle] = useState<BillingCycle>(state.cycle ?? "monthly");

  const current = planFor(state.tier);
  const pendingTier = fetcher.state !== "idle" ? fetcher.formData?.get("tier") : null;
  const cancelling = fetcher.state !== "idle" && fetcher.formData?.get("intent") === "cancel";
  const error = fetcher.data && !fetcher.data.ok ? fetcher.data.error : null;

  const choose = (tier: string) =>
    fetcher.submit({ intent: "subscribe", tier, cycle }, { method: "post" });
  const downgrade = () => fetcher.submit({ intent: "cancel" }, { method: "post" });

  return (
    <Page title="Plans" backAction={{ content: "Services", url: "/app" }}>
      <Layout>
        <Layout.Section>
          <BlockStack gap="400">
            {state.testMode ? (
              <Banner tone="info">
                This is a development store, so plan charges are test charges and nothing is billed.
              </Banner>
            ) : null}
            {state.trialEndsAt ? (
              <Banner tone="success">
                Your {current.name} free trial ends on{" "}
                {new Date(state.trialEndsAt).toLocaleDateString(undefined, { dateStyle: "long" })}.
              </Banner>
            ) : null}
            {error ? <Banner tone="critical">{error}</Banner> : null}

            <Card>
              <BlockStack gap="200">
                <InlineStack align="space-between" blockAlign="center">
                  <Text as="h2" variant="headingMd">
                    You're on {current.name}
                    {state.cycle ? ` (${state.cycle})` : ""}
                  </Text>
                  <Badge tone={current.monthly > 0 ? "success" : undefined}>{current.name}</Badge>
                </InlineStack>
                <Text as="p" tone="subdued">
                  {usage.services} of {describeLimit(current.limits.services, "active service", "active services")}
                  {" · "}
                  {usage.staff} of {describeLimit(current.limits.staff, "bookable team member", "bookable team members")}
                  {" · "}
                  Customer reschedule & cancel {current.limits.selfService ? "on" : "not included"}
                </Text>
              </BlockStack>
            </Card>

            <InlineStack align="center">
              <ButtonGroup variant="segmented">
                <Button pressed={cycle === "monthly"} onClick={() => setCycle("monthly")}>
                  Monthly
                </Button>
                <Button pressed={cycle === "yearly"} onClick={() => setCycle("yearly")}>
                  Yearly (save up to 15%)
                </Button>
              </ButtonGroup>
            </InlineStack>

            <InlineGrid columns={{ xs: 1, sm: 2, lg: 4 }} gap="400">
              {PLANS.map((plan) => {
                const isCurrent =
                  plan.tier === state.tier && (plan.monthly === 0 || state.cycle === cycle);
                const amount = cycle === "monthly" ? plan.monthly : plan.yearly;
                return (
                  <Card key={plan.tier}>
                    <BlockStack gap="300">
                      <InlineStack align="space-between" blockAlign="center">
                        <Text as="h3" variant="headingMd">
                          {plan.name}
                        </Text>
                        {isCurrent ? <Badge tone="success">Current</Badge> : null}
                      </InlineStack>
                      <Text as="p" tone="subdued">
                        {plan.tagline}
                      </Text>
                      <BlockStack gap="100">
                        <Text as="p" variant="heading2xl">
                          {amount === 0 ? "Free" : price(amount)}
                          {amount > 0 ? (
                            <Text as="span" variant="bodyMd" tone="subdued">
                              {cycle === "monthly" ? " / month" : " / year"}
                            </Text>
                          ) : null}
                        </Text>
                        <Box minHeight="20px">
                          {plan.monthly > 0 ? (
                            <Text as="p" variant="bodySm" tone="subdued">
                              {cycle === "yearly"
                                ? `Save ${plan.yearlySavingPercent}% · `
                                : `or ${price(plan.yearly)}/year · `}
                              {plan.trialDays}-day free trial
                            </Text>
                          ) : null}
                        </Box>
                      </BlockStack>
                      {plan.monthly === 0 ? (
                        <Button
                          disabled={isCurrent}
                          loading={cancelling}
                          onClick={downgrade}
                        >
                          {isCurrent ? "Current plan" : "Switch to Free"}
                        </Button>
                      ) : (
                        <Button
                          variant="primary"
                          disabled={isCurrent}
                          loading={pendingTier === plan.tier}
                          onClick={() => choose(plan.tier)}
                        >
                          {isCurrent
                            ? "Current plan"
                            : state.tier === "free"
                              ? `Start ${plan.trialDays}-day trial`
                              : `Switch to ${plan.name}`}
                        </Button>
                      )}
                      <Divider />
                      <List>
                        {plan.features.map((f) => (
                          <List.Item key={f}>{f}</List.Item>
                        ))}
                      </List>
                    </BlockStack>
                  </Card>
                );
              })}
            </InlineGrid>

            <Text as="p" variant="bodySm" tone="subdued" alignment="center">
              Prices in USD. Shopify bills you in your store's currency, every 30 days or yearly,
              on your Shopify invoice. Switching plans replaces your current one.
            </Text>
          </BlockStack>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
