// SEO Audit — crawl the storefront's sitemap (up to 500 pages) and report
// on-page issues: titles, meta descriptions, H1s, image alt coverage,
// canonicals. Growth+ feature; audits are free (no metered operations) —
// they read the public storefront, nothing is written anywhere.
import { redirect, useActionData, useNavigation, Form } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getBillingStateCached } from "../billing.server";
import { entitled } from "../plans.server";
import { runAudit, MAX_PAGES } from "../audit.server";
import { useLoaderData } from "react-router";
import {
  Page,
  Layout,
  Card,
  Button,
  Banner,
  Text,
  BlockStack,
  InlineStack,
  Badge,
  Box,
  Divider,
} from "@shopify/polaris";

async function requireAuditEntitlement(request) {
  const { admin, session } = await authenticate.admin(request);
  let plan = null;
  try {
    plan = (await getBillingStateCached(admin, session.shop)).plan;
  } catch (e) {
    if (e instanceof Response) throw e;
  }
  // Preserve the query string so a deep link keeps its embedded-app params.
  if (!entitled(plan, "audit"))
    throw redirect(`/app/billing${new URL(request.url).search}`);
  return { admin, session };
}

export const loader = async ({ request }) => {
  await requireAuditEntitlement(request);
  return { maxPages: MAX_PAGES };
};

export const action = async ({ request }) => {
  const { admin } = await requireAuditEntitlement(request);
  try {
    return await runAudit(admin);
  } catch (err) {
    return { error: err?.message || String(err) };
  }
};

export default function SeoAudit() {
  const { maxPages } = useLoaderData();
  const data = useActionData();
  const navigation = useNavigation();
  const busy = navigation.state === "submitting";
  const fmt = (n) => Number(n || 0).toLocaleString();

  return (
    <Page
      title="SEO Audit"
      subtitle={`Crawl your storefront (up to ${fmt(maxPages)} pages) and find on-page SEO issues.`}
    >
      <Layout>
        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <Text as="p">
                The audit reads your public sitemap and checks every page for the on-page
                basics: title length, meta description, a single H1, image alt coverage, and
                canonical tags. Audits are free — they never count against your monthly
                operations. Larger stores take a few minutes.
              </Text>
              <InlineStack>
                <Form method="post">
                  <Button variant="primary" submit loading={busy} disabled={busy}>
                    {data && !data.error ? "Run audit again" : "Run SEO audit"}
                  </Button>
                </Form>
              </InlineStack>
            </BlockStack>
          </Card>
        </Layout.Section>

        {data?.error && (
          <Layout.Section>
            <Banner tone="critical">{data.error}</Banner>
          </Layout.Section>
        )}

        {data && !data.error && (
          <Layout.Section>
            <BlockStack gap="300">
              <Card>
                <BlockStack gap="300">
                  <Text variant="headingSm" as="h2">
                    {`Scanned ${fmt(data.scanned)} pages on ${data.shopUrl.replace(/^https?:\/\//, "")}`}
                  </Text>
                  <InlineStack gap="300">
                    <Badge tone="success">{`${fmt(data.cleanPages)} pages clean`}</Badge>
                    <Badge tone={data.pages.length ? "attention" : "success"}>
                      {`${fmt(data.scanned - data.cleanPages)} pages with issues`}
                    </Badge>
                    {data.fetchFailed > 0 && (
                      <Badge>{`${fmt(data.fetchFailed)} pages unreachable`}</Badge>
                    )}
                  </InlineStack>
                  {data.issueCounts.length > 0 && (
                    <BlockStack gap="150">
                      <Text variant="bodySm" as="p" tone="subdued">Most common issues</Text>
                      {data.issueCounts.map((c) => (
                        <InlineStack key={c.label} align="space-between" blockAlign="center">
                          <Text variant="bodySm" as="span">{c.label.replace(/N/g, "some")}</Text>
                          <Text variant="bodySm" as="span" tone="subdued">{`${fmt(c.count)} pages`}</Text>
                        </InlineStack>
                      ))}
                    </BlockStack>
                  )}
                </BlockStack>
              </Card>

              {data.pages.length > 0 && (
                <Card padding="0">
                  <Box padding="300">
                    <Text variant="headingSm" as="h2">Pages with issues (worst first)</Text>
                  </Box>
                  <Divider />
                  {data.pages.map((p) => (
                    <Box key={p.url} padding="300">
                      <BlockStack gap="100">
                        <InlineStack gap="200" blockAlign="center" wrap={false}>
                          <Text as="span" variant="bodyMd" truncate>{p.url}</Text>
                          <Badge tone="attention">{`${p.issues.length}`}</Badge>
                        </InlineStack>
                        {p.title && (
                          <Text as="span" variant="bodySm" tone="subdued" truncate>{p.title}</Text>
                        )}
                        <InlineStack gap="150" wrap>
                          {p.issues.map((iss) => (
                            <Badge key={iss}>{iss}</Badge>
                          ))}
                        </InlineStack>
                      </BlockStack>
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
