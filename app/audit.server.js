// Storefront SEO audit: crawl the shop's public pages via its sitemap and run
// on-page checks — no external services, no scopes beyond knowing the domain.
//
// The crawl reads sitemap.xml (and its child sitemaps) from the shop's primary
// domain, visits up to MAX_PAGES URLs, and checks each page for the SEO basics
// a merchant can actually fix: missing/too-long titles and meta descriptions,
// missing H1s, images without alt text, and missing canonical tags. Parsing is
// regex-based on purpose — these are heuristics over mostly well-formed Liquid
// output, not a DOM-fidelity exercise.

export const MAX_PAGES = 500;
const FETCH_TIMEOUT_MS = 12_000;
const CONCURRENCY = 6;
const UA = "PixelUltra-SEO-Audit/1.0 (+https://pixelultra.onkra.online)";

const SHOP_DOMAIN_QUERY = `#graphql
  query ShopPrimaryDomain { shop { primaryDomain { url } } }`;

export async function getShopUrl(admin) {
  const resp = await admin.graphql(SHOP_DOMAIN_QUERY);
  const json = await resp.json();
  const url = json.data?.shop?.primaryDomain?.url;
  if (!url) throw new Error("Could not resolve the shop's primary domain.");
  return url.replace(/\/$/, "");
}

async function fetchText(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(url, {
      signal: ctl.signal,
      headers: { "User-Agent": UA, Accept: "text/html,application/xml" },
      redirect: "follow",
    });
    return { status: resp.status, text: resp.ok ? await resp.text() : "" };
  } finally {
    clearTimeout(t);
  }
}

const XML_LOC = /<loc>\s*([^<\s]+)\s*<\/loc>/g;

// sitemap.xml on Shopify is an index of child sitemaps (products, pages,
// collections, blogs). Collect page URLs from all of them, capped.
async function collectUrls(shopUrl, max) {
  const { status, text } = await fetchText(`${shopUrl}/sitemap.xml`);
  if (status !== 200) throw new Error(`sitemap.xml returned HTTP ${status} — is the store password-protected?`);
  const locs = [...text.matchAll(XML_LOC)].map((m) => m[1]);
  const childMaps = locs.filter((u) => u.includes(".xml"));
  const urls = locs.filter((u) => !u.includes(".xml"));
  for (const child of childMaps) {
    if (urls.length >= max) break;
    try {
      const { text: childText } = await fetchText(child);
      urls.push(
        ...[...childText.matchAll(XML_LOC)].map((m) => m[1]).filter((u) => !u.includes(".xml")),
      );
    } catch { /* one bad child sitemap shouldn't kill the audit */ }
  }
  // De-dup, same-host only, cap.
  const host = new URL(shopUrl).host;
  const seen = new Set();
  const out = [];
  for (const u of urls) {
    try {
      const parsed = new URL(u);
      if (parsed.host !== host) continue;
      // Only audit HTML pages — sitemaps sometimes list plain files.
      if (/\.(md|txt|pdf|xml|json|jpe?g|png|gif|webp|svg)$/i.test(parsed.pathname)) continue;
    } catch { continue; }
    if (seen.has(u)) continue;
    seen.add(u);
    out.push(u);
    if (out.length >= max) break;
  }
  return { urls: out, totalFound: seen.size + urls.length - out.length };
}

const strip = (s) => String(s).replace(/\s+/g, " ").trim();

function checkPage(url, html) {
  const issues = [];
  const title = strip(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || "");
  const metaDesc = strip(
    /<meta[^>]+name=["']description["'][^>]*content=["']([\s\S]*?)["']/i.exec(html)?.[1] ||
    /<meta[^>]+content=["']([\s\S]*?)["'][^>]*name=["']description["']/i.exec(html)?.[1] || "",
  );
  const h1Count = (html.match(/<h1[\s>]/gi) || []).length;
  const hasCanonical = /<link[^>]+rel=["']canonical["']/i.test(html);

  // Images missing alt: <img ...> tags with no alt attribute or alt="".
  const imgs = html.match(/<img\b[^>]*>/gi) || [];
  let imgsNoAlt = 0;
  for (const tag of imgs) {
    const alt = /\balt=["']([^"']*)["']/i.exec(tag)?.[1];
    if (alt === undefined || alt.trim() === "") imgsNoAlt++;
  }

  if (!title) issues.push("Missing <title>");
  else if (title.length > 60) issues.push(`Title too long (${title.length} chars, aim ≤60)`);
  else if (title.length < 15) issues.push(`Title very short (${title.length} chars)`);
  if (!metaDesc) issues.push("Missing meta description");
  else if (metaDesc.length > 160) issues.push(`Meta description too long (${metaDesc.length} chars, aim ≤155)`);
  else if (metaDesc.length < 50) issues.push(`Meta description short (${metaDesc.length} chars)`);
  if (h1Count === 0) issues.push("No H1 heading");
  else if (h1Count > 1) issues.push(`${h1Count} H1 headings (should be 1)`);
  if (imgsNoAlt > 0) issues.push(`${imgsNoAlt} image${imgsNoAlt === 1 ? "" : "s"} without alt text`);
  if (!hasCanonical) issues.push("Missing canonical tag");

  return { url, title: title.slice(0, 120), issues, imgsNoAlt };
}

// Run the audit. Returns a summary + per-page issue list (pages with no
// issues are counted but not listed, to keep the payload small).
export async function runAudit(admin, { max = MAX_PAGES } = {}) {
  const shopUrl = await getShopUrl(admin);
  const { urls } = await collectUrls(shopUrl, max);
  if (!urls.length) throw new Error("No pages found in the sitemap.");

  const results = [];
  let fetchFailed = 0;
  let i = 0;
  async function worker() {
    for (;;) {
      const idx = i++;
      if (idx >= urls.length) return;
      const url = urls[idx];
      try {
        const { status, text } = await fetchText(url);
        if (status !== 200 || !text) { fetchFailed++; continue; }
        results.push(checkPage(url, text));
      } catch {
        fetchFailed++;
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const withIssues = results.filter((r) => r.issues.length > 0);
  // Worst pages first; stable, digestible payload for the UI.
  withIssues.sort((a, b) => b.issues.length - a.issues.length);
  const issueCounts = {};
  for (const r of withIssues) {
    for (const iss of r.issues) {
      const key = iss.replace(/\d+/g, "N"); // bucket "3 images without alt" with "5 images…"
      issueCounts[key] = (issueCounts[key] || 0) + 1;
    }
  }

  return {
    shopUrl,
    scanned: results.length,
    fetchFailed,
    cleanPages: results.length - withIssues.length,
    issueCounts: Object.entries(issueCounts)
      .sort((a, b) => b[1] - a[1])
      .map(([label, count]) => ({ label, count })),
    pages: withIssues.slice(0, 200).map((r) => ({
      url: r.url.replace(shopUrl, "") || "/",
      title: r.title,
      issues: r.issues,
    })),
  };
}
