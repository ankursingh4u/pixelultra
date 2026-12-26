// Alt Text Manager — bulk-fill missing image alt text, with a full preview.
//
// Starter+ feature. Images without alt text hurt both accessibility and image
// SEO. The merchant writes a template (default "{name}", the cleaned-up
// filename), previews the resulting alt for every image, then applies. By
// default only images with EMPTY alt are touched; an explicit checkbox allows
// overwriting existing alt text. Each applied update is one metered operation;
// previews are free.
import { useState } from "react";
import { redirect, useLoaderData, useActionData, useNavigation, Form } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getBillingStateCached } from "../billing.server";
import { entitled } from "../plans.server";
import { getRemaining, reserveFiles, refundFiles } from "../usage.server";
import { listFiles, updateAlts } from "../media.server";
import { aiSuggestAlts, aiConfigured, AI_BATCH_CAP } from "../ai.server";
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
  TextField,
  Checkbox,
  Thumbnail,
  Box,
  Divider,
  Badge,
  Select,
} from "@shopify/polaris";

async function requireAltTextEntitlement(request) {
  const { admin, session } = await authenticate.admin(request);
  let plan = null;
  try {
    plan = (await getBillingStateCached(admin, session.shop)).plan;
  } catch (e) {
    if (e instanceof Response) throw e;
  }
  // Preserve the query string: on a direct deep link the request carries the
  // embedded-app params (host, id_token, shop, …), and a bare "/app/billing"
  // redirect would land without them — stranding the merchant on the token
  // bounce page instead of the billing page.
  if (!entitled(plan, "alttext"))
    throw redirect(`/app/billing${new URL(request.url).search}`);
  return { admin, session, plan };
}

export const loader = async ({ request }) => {
  const { session, plan } = await requireAltTextEntitlement(request);
  const remaining = await getRemaining(session.shop, plan).catch(() => 0);
  return { remaining, aiReady: aiConfigured() };
};

// "IMG_2041_final-v2.jpg" → "Img 2041 final v2". Good-enough default alt; the
// template lets the merchant add brand/context around it.
function nameFromFilename(filename) {
  const base = String(filename || "").replace(/\.[a-z0-9]+$/i, "");
  const words = base
    .replace(/[_\-]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!words) return "";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function buildAlt(template, file) {
  const name = nameFromFilename(file.filename);
  const alt = String(template || "{name}").split("{name}").join(name).trim();
  // Alt text over ~512 chars is rejected by the API and useless for SEO.
  return alt.slice(0, 512);
}

export const action = async ({ request }) => {
  const { admin, session, plan } = await requireAltTextEntitlement(request);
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
      .filter((p) => p && p.id && typeof p.alt === "string" && p.alt.trim())
      .map((p) => ({ id: String(p.id), alt: String(p.alt).slice(0, 512) }));
    if (!pairs.length) return { error: "Nothing to update." };

    // Claim quota before the work, refund whatever fails.
    const res = await reserveFiles(session.shop, plan, pairs.length);
    if (!res.allowed) {
      return {
        error: `Updating ${pairs.length} images needs more monthly operations than you have left (${res.remaining}). Deselect some images or upgrade your plan.`,
      };
    }
    const { updated, errors } = await updateAlts(admin, pairs);
    const failedCount = pairs.length - updated.length;
    if (failedCount > 0) await refundFiles(session.shop, failedCount);
    return { applied: updated.length, applyErrors: errors };
  }

  // default: preview
  const method = String(form.get("method") || "template");
  const template = String(form.get("template") || "{name}");
  const overwrite = form.get("overwrite") === "on" || form.get("overwrite") === "true";
  const { files, truncated } = await listFiles(admin, { query: "media_type:IMAGE" });
  let candidates = [];
  let skippedExisting = 0;
  for (const f of files) {
    if (f.type !== "image") continue;
    if (f.alt && !overwrite) { skippedExisting++; continue; }
    candidates.push(f);
  }

  const proposals = [];
  const aiErrors = [];
  let capped = 0;
  if (method === "ai") {
    // Vision pass: the model looks at each image and writes descriptive alt.
    capped = Math.max(0, candidates.length - AI_BATCH_CAP);
    candidates = candidates.slice(0, AI_BATCH_CAP);
    let suggestions;
    try {
      suggestions = await aiSuggestAlts(
        candidates.map((f) => ({ id: f.id, filename: f.filename, url: f.url })),
      );
    } catch (err) {
      return { error: err?.message || String(err) };
    }
    const byId = new Map(suggestions.map((s) => [s.id, s]));
    for (const f of candidates) {
      const s = byId.get(f.id);
      if (!s) continue;
      if (s.error) { aiErrors.push(`${f.filename}: ${s.error}`); continue; }
      if (!s.suggestion || s.suggestion === f.alt) continue;
      proposals.push({
        id: f.id,
        filename: f.filename,
        previewUrl: thumb(f.previewUrl, 120),
        from: f.alt || "",
        to: s.suggestion,
      });
    }
  } else {
    for (const f of candidates) {
      const alt = buildAlt(template, f);
      if (!alt || alt === f.alt) continue;
      proposals.push({
        id: f.id,
        filename: f.filename,
        previewUrl: thumb(f.previewUrl, 120),
        from: f.alt || "",
        to: alt,
      });
    }
  }
  return {
    proposals,
    truncated,
    skippedExisting,
    overwrite,
    method,
    aiErrors: aiErrors.slice(0, 5),
    capped,
  };
};

export default function AltTextManager() {
  const { remaining, aiReady } = useLoaderData();
  const data = useActionData();
  const navigation = useNavigation();
  const busy = navigation.state === "submitting";
  const fmt = (n) => Number(n || 0).toLocaleString();

  const [method, setMethod] = useState("template");
  const [template, setTemplate] = useState("{name}");
  const [overwrite, setOverwrite] = useState(false);
  const [excluded, setExcluded] = useState({});

  const proposals = data?.proposals || [];
  const included = proposals.filter((p) => !excluded[p.id]);
  const pairs = included.map((p) => ({ id: p.id, alt: p.to }));

  return (
    <Page
      title="Alt Text Manager"
      subtitle="Fill in missing image alt text in bulk — better SEO and accessibility."
    >
      <Layout>
        <Layout.Section>
          <Card>
            <Form method="post">
              <input type="hidden" name="intent" value="preview" />
              <BlockStack gap="300">
                <Select
                  label="How to write the alt text"
                  name="method"
                  options={[
                    { label: "From the filename (template)", value: "template" },
                    { label: "AI — the model looks at each image and describes it", value: "ai", disabled: !aiReady },
                  ]}
                  value={method}
                  onChange={setMethod}
                  helpText={!aiReady ? "AI is not configured on this deployment (OPENROUTER_API_KEY is missing)." : undefined}
                />
                {method === "template" && (
                <TextField
                  label="Alt text template"
                  name="template"
                  value={template}
                  onChange={setTemplate}
                  autoComplete="off"
                  helpText={'"{name}" becomes the cleaned-up filename — e.g. "summer-sale_banner 2.jpg" → "Summer sale banner 2". Add your own words around it: "{name} — Acme Co".'}
                />
                )}
                <Checkbox
                  label="Also overwrite images that already have alt text"
                  name="overwrite"
                  checked={overwrite}
                  onChange={setOverwrite}
                />
                <Text variant="bodySm" as="p" tone="subdued">
                  Only images are affected. Previews are free; each applied update is one
                  operation ({fmt(remaining)} remaining this month).
                </Text>
                <InlineStack>
                  <Button variant="primary" submit loading={busy} disabled={busy}>
                    Preview alt text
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
              {`Updated alt text on ${fmt(data.applied)} image${data.applied === 1 ? "" : "s"}.`}
              {data.applyErrors?.length ? ` Some failed: ${data.applyErrors.join("; ")}` : ""}
            </Banner>
          </Layout.Section>
        )}

        {data?.proposals && (
          <Layout.Section>
            <BlockStack gap="300">
              {data.truncated && (
                <Banner tone="warning">
                  Your library is larger than one pass covers — the preview is based on the newest images.
                </Banner>
              )}
              {data.capped > 0 && (
                <Banner tone="info">
                  {`${fmt(data.capped)} more image${data.capped === 1 ? "" : "s"} match — apply this batch, then run the preview again for the rest.`}
                </Banner>
              )}
              {data.aiErrors?.length > 0 && (
                <Banner tone="warning">
                  {`The AI failed on some images: ${data.aiErrors.join("; ")}`}
                </Banner>
              )}
              {data.skippedExisting > 0 && !data.overwrite && (
                <Banner tone="info">
                  {`${fmt(data.skippedExisting)} image${data.skippedExisting === 1 ? " already has" : "s already have"} alt text and ${data.skippedExisting === 1 ? "was" : "were"} left alone. Tick "overwrite" above to include them.`}
                </Banner>
              )}
              {proposals.length === 0 ? (
                <Card>
                  <Text as="p" tone="subdued">
                    Nothing to update — every image already has alt text, or the template
                    produces no change.
                  </Text>
                </Card>
              ) : (
                <Card padding="0">
                  <Box padding="300">
                    <InlineStack align="space-between" blockAlign="center">
                      <Text variant="headingSm" as="h2">
                        {`${fmt(included.length)} of ${fmt(proposals.length)} updates selected`}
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
                      <InlineStack gap="300" blockAlign="center" wrap={false}>
                        <Checkbox
                          label=""
                          labelHidden
                          checked={!excluded[p.id]}
                          onChange={(v) => setExcluded((s) => ({ ...s, [p.id]: !v }))}
                        />
                        {p.previewUrl ? (
                          <Thumbnail source={p.previewUrl} alt={p.filename} size="small" />
                        ) : (
                          <Box minWidth="40px" />
                        )}
                        <BlockStack gap="050">
                          <Text as="span" variant="bodySm" tone="subdued">
                            {p.filename}{p.from ? ` · current: "${p.from}"` : " · no alt text"}
                          </Text>
                          <InlineStack gap="200" blockAlign="center">
                            <Badge tone="info">alt</Badge>
                            <Text as="span" variant="bodyMd">{p.to}</Text>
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
