// AI suggestion helpers (OpenRouter, OpenAI-compatible chat API).
//
// Three generators, all built on one completion call:
//   - SEO filenames for images (vision: the model sees the image)
//   - descriptive alt text for images (vision)
//   - SEO meta title/description for products (text only)
//
// Every function degrades cleanly: a missing OPENROUTER_API_KEY or a failed
// call yields per-item errors, never a thrown 500 — the routes surface them as
// banners. Calls run through a small worker pool so a bulk preview can't open
// dozens of simultaneous upstream connections.

const API_URL = "https://openrouter.ai/api/v1/chat/completions";
const MODEL = () => process.env.AI_MODEL || "openai/gpt-4o-mini";
const TIMEOUT_MS = 45_000;
// Per-preview cap: one preview run never sends more than this many items to
// the model, keeping latency and spend bounded no matter the library size.
export const AI_BATCH_CAP = 50;

export function aiConfigured() {
  return Boolean(process.env.OPENROUTER_API_KEY);
}

async function complete(messages, { maxTokens = 200 } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const resp = await fetch(API_URL, {
      method: "POST",
      signal: ctl.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      },
      body: JSON.stringify({
        model: MODEL(),
        messages,
        max_tokens: maxTokens,
        temperature: 0.4,
      }),
    });
    if (!resp.ok) {
      const body = await resp.text().catch(() => "");
      throw new Error(`AI API ${resp.status}: ${body.slice(0, 200)}`);
    }
    const json = await resp.json();
    const text = json.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error("AI returned an empty response");
    return text;
  } finally {
    clearTimeout(t);
  }
}

// Strip code fences / quotes a chatty model may wrap around a one-line answer.
const unwrap = (s) =>
  String(s).replace(/^```[a-z]*\n?|```$/g, "").replace(/^["'`]+|["'`]+$/g, "").trim();

async function pool(items, worker, concurrency = 4) {
  let i = 0;
  const results = new Array(items.length);
  async function run() {
    for (;;) {
      const idx = i++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, run));
  return results;
}

const kebab = (s) =>
  String(s)
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[_\s]+/g, "-")
    .replace(/[^a-z0-9-]+/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");

// ---------------------------------------------------------------------------
// Image → SEO filename
// ---------------------------------------------------------------------------

// files: [{ id, filename, url }]. Returns [{ id, suggestion?, error? }] where
// suggestion is a kebab-case basename WITHOUT extension.
export async function aiSuggestFilenames(files) {
  if (!aiConfigured()) throw new Error("AI is not configured (OPENROUTER_API_KEY is missing).");
  return pool(files.slice(0, AI_BATCH_CAP), async (f) => {
    try {
      const text = await complete(
        [
          {
            role: "user",
            content: [
              {
                type: "text",
                text:
                  "Look at this e-commerce image and produce one SEO-friendly filename for it: " +
                  "3-7 lowercase words joined by hyphens, describing the product/subject. " +
                  "No extension, no quotes, no explanations — reply with the filename only. " +
                  `Current filename: ${f.filename || "unknown"}`,
              },
              { type: "image_url", image_url: { url: f.url } },
            ],
          },
        ],
        { maxTokens: 40 },
      );
      const suggestion = kebab(unwrap(text)).slice(0, 80);
      if (!suggestion) throw new Error("empty suggestion");
      return { id: f.id, suggestion };
    } catch (err) {
      return { id: f.id, error: err?.message || String(err) };
    }
  });
}

// ---------------------------------------------------------------------------
// Image → alt text
// ---------------------------------------------------------------------------

// files: [{ id, filename, url }]. Returns [{ id, suggestion?, error? }].
export async function aiSuggestAlts(files) {
  if (!aiConfigured()) throw new Error("AI is not configured (OPENROUTER_API_KEY is missing).");
  return pool(files.slice(0, AI_BATCH_CAP), async (f) => {
    try {
      const text = await complete(
        [
          {
            role: "user",
            content: [
              {
                type: "text",
                text:
                  "Write alt text for this e-commerce image: one plain sentence under 125 " +
                  "characters describing what is shown, specific enough to be useful to a " +
                  "shopper using a screen reader. No 'image of', no quotes — reply with the " +
                  "alt text only.",
              },
              { type: "image_url", image_url: { url: f.url } },
            ],
          },
        ],
        { maxTokens: 60 },
      );
      const suggestion = unwrap(text).replace(/\s+/g, " ").slice(0, 512);
      if (!suggestion) throw new Error("empty suggestion");
      return { id: f.id, suggestion };
    } catch (err) {
      return { id: f.id, error: err?.message || String(err) };
    }
  });
}

// ---------------------------------------------------------------------------
// Product → meta title/description
// ---------------------------------------------------------------------------

// products: [{ id, title, description }]. Returns
// [{ id, metaTitle?, metaDescription?, error? }].
export async function aiSuggestMeta(products) {
  if (!aiConfigured()) throw new Error("AI is not configured (OPENROUTER_API_KEY is missing).");
  return pool(products.slice(0, AI_BATCH_CAP), async (p) => {
    try {
      const text = await complete(
        [
          {
            role: "user",
            content:
              "Write SEO meta tags for this Shopify product.\n" +
              `Product title: ${p.title}\n` +
              `Product description: ${(p.description || "").slice(0, 600)}\n\n` +
              "Reply with EXACTLY two lines and nothing else. Plain text only — " +
              "no HTML, no angle brackets, no quotes:\n" +
              "TITLE: the meta title (max 60 characters, compelling, includes the product name)\n" +
              "DESCRIPTION: the meta description (max 155 characters, benefit-led)",
          },
        ],
        { maxTokens: 120 },
      );
      // Belt and braces: strip any HTML wrapper a chatty model still adds.
      const clean = (s) =>
        s
          ?.replace(/<meta[^>]*?(?:title|description|content)\s*=\s*["']?/i, "")
          .replace(/["']?\s*\/?>\s*$/g, "")
          .replace(/^["'<]+|["'>]+$/g, "")
          .trim();
      const title = clean(/TITLE:\s*(.+)/i.exec(text)?.[1])?.slice(0, 70);
      const description = clean(/DESCRIPTION:\s*(.+)/i.exec(text)?.[1])?.slice(0, 320);
      if (!title || !description) throw new Error("could not parse AI reply");
      return { id: p.id, metaTitle: title, metaDescription: description };
    } catch (err) {
      return { id: p.id, error: err?.message || String(err) };
    }
  });
}
