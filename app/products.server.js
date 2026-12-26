// Product SEO helpers: list products with their current meta tags, and write
// new ones. Uses the same write_products scope the app already requests.

const PRODUCTS_SEO_QUERY = `#graphql
  query ProductsForSeo($first: Int!, $after: String) {
    products(first: $first, after: $after, sortKey: UPDATED_AT, reverse: true) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        title
        description
        featuredMedia { preview { image { url } } }
        seo { title description }
      }
    }
  }`;

const PRODUCT_SEO_UPDATE = `#graphql
  mutation ProductSeoUpdate($product: ProductUpdateInput!) {
    productUpdate(product: $product) {
      product { id }
      userErrors { field message }
    }
  }`;

async function gql(admin, query, variables) {
  const resp = await admin.graphql(query, { variables });
  const json = await resp.json();
  if (json.errors?.length) {
    throw new Error(json.errors.map((e) => e.message).join("; "));
  }
  return json.data;
}

// Newest-updated products first. `max` caps the walk; 250 covers most stores'
// actively-maintained catalog in one preview.
export async function listProductsForSeo(admin, { max = 250 } = {}) {
  const out = [];
  let after = null;
  let truncated = false;
  for (;;) {
    const first = Math.min(100, max - out.length);
    if (first <= 0) { truncated = true; break; }
    const data = await gql(admin, PRODUCTS_SEO_QUERY, { first, after });
    const conn = data.products;
    out.push(
      ...conn.nodes.map((p) => ({
        id: p.id,
        title: p.title,
        description: p.description || "",
        previewUrl: p.featuredMedia?.preview?.image?.url || null,
        seoTitle: p.seo?.title || "",
        seoDescription: p.seo?.description || "",
      })),
    );
    if (!conn.pageInfo.hasNextPage) break;
    after = conn.pageInfo.endCursor;
  }
  return { products: out, truncated };
}

// updates: [{ id, metaTitle, metaDescription }].
// Returns { updated: [ids], errors: [messages] }.
export async function updateProductSeo(admin, updates) {
  const updated = [];
  const errors = [];
  for (const u of updates) {
    try {
      const data = await gql(admin, PRODUCT_SEO_UPDATE, {
        product: {
          id: u.id,
          seo: { title: u.metaTitle, description: u.metaDescription },
        },
      });
      const res = data.productUpdate;
      if (res.userErrors?.length) {
        errors.push(...res.userErrors.map((e) => e.message));
      } else if (res.product?.id) {
        updated.push(res.product.id);
      }
    } catch (err) {
      errors.push(err?.message || String(err));
    }
  }
  return { updated, errors };
}
