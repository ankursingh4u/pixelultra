// AI Meta Tags — SEO meta title/description for products, in bulk.
//
// Growth+ feature. The AI drafts a meta title (≤60 chars) and description
// (≤155 chars) per product from its title and description; the merchant
// reviews every suggestion before anything is written. Writes go through
// productUpdate's `seo` field — nothing else on the product is touched.
// Each applied product is one metered operation; previews are free (the AI
// call itself is on the house).
import { useState } from "react";
import { redirect, useLoaderData, useActionData, useNavigation, Form } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getBillingStateCached } from "../billing.server";
import { entitled } from "../plans.server";
import { getRemaining, reserveFiles, refundFiles } from "../usage.server";
import { listProductsForSeo, updateProductSeo } from "../products.server";
import { aiSuggestMeta, aiConfigured, AI_BATCH_CAP } from "../ai.server";
import { thumb } from "../format";
import {
  Page,
  Layout,
  Card,
  Button,
  Banner,
  Text,
  BlockStack,
  InlineStack,
  Checkbox,
  Thumbnail,
  Box,
  Divider,
  Badge,
  Select,
} from "@shopify/polaris";

async function requireMetaEntitlement(request) {
  const { admin, session } = await authenticate.admin(request);
  let plan = null;
  try {
    plan = (await getBillingStateCached(admin, session.shop)).plan;
  } catch (e) {
    if (e instanceof Response) throw e;
  }
  // Preserve the query string so a deep link keeps its embedded-app params.
  if (!entitled(plan, "meta"))
    throw redirect(`/app/billing${new URL(request.url).search}`);
  return { admin, session, plan };
}

export const loader = async ({ request }) => {
  const { session, plan } = await requireMetaEntitlement(request);
  const remaining = await getRemaining(session.shop, plan).catch(() => 0);
  return { remaining, aiReady: aiConfigured(), cap: AI_BATCH_CAP };
};

export const action = async ({ request }) => {
  const { admin, session, plan } = await requireMetaEntitlement(request);
  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "apply") {
    let pairs;
    try {
      pairs = JSON.parse(String(form.get("pairs") || "[]"));
    } catch {
      return { error: "Could not read the update list — run the preview again." };
    }
    pairs = (Array.isArray(pairs) ? pairs : [])
      .filter((p) => p && p.id && p.metaTitle && p.metaDescription)
      .map((p) => ({
        id: String(p.id),
        metaTitle: String(p.metaTitle).slice(0, 70),
        metaDescription: String(p.metaDescription).slice(0, 320),
      }));
    if (!pairs.length) return { error: "Nothing to update." };

    const res = await reserveFiles(session.shop, plan, pairs.length);
    if (!res.allowed) {
      return {
        error: `Updating ${pairs.length} products needs more monthly operations than you have left (${res.remaining}). Deselect some products or upgrade your plan.`,
      };
    }
    const { updated, errors } = await updateProductSeo(admin, pairs);
    const failedCount = pairs.length - updated.length;
    if (failedCount > 0) await refundFiles(session.shop, failedCount);
    return { applied: updated.length, applyErrors: errors };
  }

  // default: preview — AI drafts for products that need it.
  const scope = String(form.get("scope") || "missing");
  const { products, truncated } = await listProductsForSeo(admin);
  const candidates = products.filter((p) =>
    scope === "all" ? true : !p.seoTitle || !p.seoDescription,
  );
  if (!candidates.length) {
    return { proposals: [], truncated, scope, aiErrors: [] };
  }
  let suggestions;
  try {
    suggestions = await aiSuggestMeta(candidates);
  } catch (err) {
    return { error: err?.message || String(err) };
  }
  const byId = new Map(suggestions.map((s) => [s.id, s]));
  const proposals = [];
  const aiErrors = [];
  for (const p of candidates.slice(0, AI_BATCH_CAP)) {
    const s = byId.get(p.id);
    if (!s) continue;
    if (s.error) { aiErrors.push(`${p.title}: ${s.error}`); continue; }
    proposals.push({
      id: p.id,
      title: p.title,
      previewUrl: thumb(p.previewUrl, 120),
      fromTitle: p.seoTitle,
      fromDescription: p.seoDescription,
      metaTitle: s.metaTitle,
      metaDescription: s.metaDescription,
    });
  }
  return {
    proposals,
    truncated,
    scope,
    aiErrors: aiErrors.slice(0, 5),
    capped: candidates.length > AI_BATCH_CAP ? candidates.length - AI_BATCH_CAP : 0,
  };
};

export default function MetaTags() {
  const { remaining, aiReady, cap } = useLoaderData();
  const data = useActionData();
  const navigation = useNavigation();
  const busy = navigation.state === "submitting";
  const fmt = (n) => Number(n || 0).toLocaleString();

  const [scope, setScope] = useState("missing");
  const [excluded, setExcluded] = useState({});

  const proposals = data?.proposals || [];
  const included = proposals.filter((p) => !excluded[p.id]);
  const pairs = included.map((p) => ({
    id: p.id,
    metaTitle: p.metaTitle,
    metaDescription: p.metaDescription,
  }));

  return (
    <Page
      title="AI Meta Tags"
      subtitle="Draft SEO meta titles and descriptions for your products — review every one before it's saved."
    >
      <Layout>
        {!aiReady && (
          <Layout.Section>
            <Banner tone="critical">
              AI is not configured on this deployment (OPENROUTER_API_KEY is missing).
            </Banner>
          </Layout.Section>
        )}
        <Layout.Section>
          <Card>
            <Form method="post">
              <input type="hidden" name="intent" value="preview" />
              <BlockStack gap="300">
                <Select
                  label="Which products"
                  name="scope"
                  options={[
                    { label: "Products missing a meta title or description", value: "missing" },
                    { label: "All products (overwrite existing meta tags)", value: "all" },
                  ]}
                  value={scope}
                  onChange={setScope}
                />
                <Text variant="bodySm" as="p" tone="subdued">
                  {`The AI reads each product's title and description and drafts a meta title (≤60 chars) and meta description (≤155 chars). Up to ${fmt(cap)} products per preview. Previews are free; each applied product is one operation (${fmt(remaining)} remaining this month).`}
                </Text>
                <InlineStack>
                  <Button variant="primary" submit loading={busy} disabled={busy || !aiReady}>
                    Draft meta tags with AI
                  </Button>
                </InlineStack>
              </BlockStack>
            </Form>
          </Card>
        </Layout.Section>

        {data?.error && (
          <Layout.Section>
            <Banner tone="critical">{data.error}</Banner>
          </Layout.Section>
        )}

        {data?.applied != null && (
          <Layout.Section>
            <Banner tone={data.applyErrors?.length ? "warning" : "success"}>
              {`Updated meta tags on ${fmt(data.applied)} product${data.applied === 1 ? "" : "s"}.`}
              {data.applyErrors?.length ? ` Some failed: ${data.applyErrors.join("; ")}` : ""}
            </Banner>
          </Layout.Section>
        )}

        {data?.proposals && (
          <Layout.Section>
            <BlockStack gap="300">
              {data.capped > 0 && (
                <Banner tone="info">
                  {`${fmt(data.capped)} more product${data.capped === 1 ? "" : "s"} match — apply this batch, then run the preview again for the rest.`}
                </Banner>
              )}
              {data.aiErrors?.length > 0 && (
                <Banner tone="warning">
                  {`The AI failed on some products: ${data.aiErrors.join("; ")}`}
                </Banner>
              )}
              {proposals.length === 0 ? (
                <Card>
                  <Text as="p" tone="subdued">
                    Nothing to draft — every product already has meta tags, or no products matched.
                  </Text>
                </Card>
              ) : (
                <Card padding="0">
                  <Box padding="300">
                    <InlineStack align="space-between" blockAlign="center">
                      <Text variant="headingSm" as="h2">
                        {`${fmt(included.length)} of ${fmt(proposals.length)} products selected`}
                      </Text>
                      <Form method="post">
                        <input type="hidden" name="intent" value="apply" />
                        <input type="hidden" name="pairs" value={JSON.stringify(pairs)} />
                        <Button
                          variant="primary"
                          submit
                          loading={busy}
                          disabled={busy || included.length === 0}
                        >
                          {`Apply ${fmt(included.length)} updates`}
                        </Button>
                      </Form>
                    </InlineStack>
                  </Box>
                  <Divider />
                  {proposals.map((p) => (
                    <Box key={p.id} padding="300">
                      <InlineStack gap="300" blockAlign="start" wrap={false}>
                        <Checkbox
                          label=""
                          labelHidden
                          checked={!excluded[p.id]}
                          onChange={(v) => setExcluded((s) => ({ ...s, [p.id]: !v }))}
                        />
                        {p.previewUrl ? (
                          <Thumbnail source={p.previewUrl} alt={p.title} size="small" />
                        ) : (
                          <Box minWidth="40px" />
                        )}
                        <BlockStack gap="100">
                          <Text as="span" variant="headingSm">{p.title}</Text>
                          {(p.fromTitle || p.fromDescription) && (
                            <Text as="span" variant="bodySm" tone="subdued">
                              {`Current: ${p.fromTitle || "(no meta title)"} · ${p.fromDescription || "(no meta description)"}`}
                            </Text>
                          )}
                          <InlineStack gap="200" blockAlign="center">
                            <Badge tone="info">title</Badge>
                            <Text as="span" variant="bodyMd">{p.metaTitle}</Text>
                          </InlineStack>
                          <InlineStack gap="200" blockAlign="center">
                            <Badge tone="info">desc</Badge>
                            <Text as="span" variant="bodySm">{p.metaDescription}</Text>
                          </InlineStack>
                        </BlockStack>
                      </InlineStack>
                    </Box>
                  ))}
                </Card>
              )}
            </BlockStack>
          </Layout.Section>
        )}
      </Layout>
    </Page>
  );
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};
