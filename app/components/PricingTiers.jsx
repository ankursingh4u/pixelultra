import { PLAN_TIERS } from "../planCatalog";

// 4-tier pricing comparison used by both the standalone pricing page and the
// in-app pricing wall. Presentational only: every plan CTA is a real top-frame
// link (`target="_top"`) to Shopify's hosted managed-pricing page, where the
// actual price/cycle live and are picked. A direct anchor is used (rather than a
// form POST + reauthorize-header redirect) because a user click is a reliable
// user-activation that can navigate the top frame out of the embedded iframe —
// the POST-based redirect intermittently failed during initial setup and looped
// the merchant back to the app index.
//
// NOTE: we intentionally do NOT show prices here. Prices are owned by the
// Partner Dashboard plans and can be changed there without a code deploy;
// rendering them in-app would risk showing a stale amount. The merchant sees the
// real price on Shopify's pricing page after clicking through.
export default function PricingTiers({ pricingUrl }) {
  return (
    <div style={s.page}>
      <div style={s.head}>
        <p style={s.appLabel}>✦ PixelUltra</p>
        <h1 style={s.heading}>Pricing that scales with you.</h1>
        <p style={s.subheading}>
          Find duplicates, clear out dead files, and keep your media library organized — pick the plan that fits your store.
        </p>
      </div>

      <div style={s.grid}>
        {PLAN_TIERS.map((tier) => (
          <div key={tier.name} style={tier.popular ? s.cardPopular : s.card}>
            {tier.popular && <div style={s.ribbon}>MOST POPULAR</div>}

            <div style={s.cardBody}>
              <p style={s.tierName}>{tier.name}</p>
              <p style={s.tierTagline}>{tier.tagline}</p>

              <div style={s.quotaRow}>
                <span style={s.quotaValue}>{tier.images}</span>
                <span style={s.quotaUnit}>operations / month</span>
              </div>

              <a
                href={pricingUrl}
                target="_top"
                style={{
                  ...(tier.popular ? s.ctaPrimary : s.ctaSecondary),
                  display: "block",
                  textAlign: "center",
                  textDecoration: "none",
                  boxSizing: "border-box",
                  cursor: "pointer",
                }}
              >
                {tier.price === 0 ? "Start free" : "Choose plan"}
              </a>

              <div style={s.featureList}>
                {tier.features.map((f, i) => (
                  <div key={i} style={s.featureRow}>
                    <span style={s.check}>✦</span>
                    <span style={s.featureText}>{f}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>

      <p style={s.disclaimer}>Secure billing through Shopify · Cancel anytime</p>
    </div>
  );
}

const s = {
  page: {
    minHeight: "100vh",
    background: "linear-gradient(180deg, #F7F4FF 0%, #FBF3FE 100%)",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    padding: "48px 24px",
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  },
  head: { display: "flex", flexDirection: "column", alignItems: "center" },
  appLabel: {
    display: "inline-flex", alignItems: "center", gap: 6,
    fontSize: 11, fontWeight: 800, letterSpacing: "0.14em",
    color: "#5B21B6", margin: "0 0 16px 0", textTransform: "uppercase",
    background: "#F3E8FF", border: "1px solid #DDC8F8",
    borderRadius: 999, padding: "5px 14px",
  },
  heading: {
    fontSize: 40, fontWeight: 800, color: "#1C1430",
    margin: "0 0 10px 0", textAlign: "center", letterSpacing: "-0.5px", lineHeight: 1.1,
  },
  subheading: {
    fontSize: 15, color: "#5D5775", margin: "0 0 32px 0",
    textAlign: "center", maxWidth: 560,
  },
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
    gap: 18,
    width: "100%",
    maxWidth: 1080,
    alignItems: "start",
  },
  card: {
    position: "relative",
    background: "#FFFFFF",
    borderRadius: 16,
    overflow: "hidden",
    boxShadow: "0 8px 24px -14px rgba(28,20,48,0.25)",
    border: "1px solid #E2DAF6",
  },
  cardPopular: {
    position: "relative",
    background: "#FFFFFF",
    borderRadius: 16,
    overflow: "hidden",
    boxShadow: "0 24px 48px -22px rgba(91,33,182,0.50)",
    border: "2px solid #7C3AED",
    transform: "translateY(-6px)",
  },
  ribbon: {
    position: "absolute", top: 12, left: "50%", transform: "translateX(-50%)",
    background: "linear-gradient(120deg, #7C3AED 0%, #D946EF 100%)", color: "#FFFFFF",
    fontSize: 9, fontWeight: 800,
    letterSpacing: "0.12em", padding: "4px 12px",
    borderRadius: 999, whiteSpace: "nowrap",
    boxShadow: "0 4px 12px -4px rgba(91,33,182,0.55)",
  },
  cardBody: { padding: "30px 22px 26px" },
  tierName: { fontSize: 18, fontWeight: 800, color: "#1C1430", margin: "0 0 2px 0" },
  tierTagline: { fontSize: 12, color: "#8B84A3", margin: "0 0 18px 0" },
  quotaRow: {
    display: "flex", alignItems: "baseline", gap: 7,
    paddingBottom: 16, marginBottom: 18, borderBottom: "1px solid #EFEAFA",
  },
  quotaValue: {
    fontSize: 26, fontWeight: 800,
    color: "#5B21B6", letterSpacing: "-0.02em", lineHeight: 1,
  },
  quotaUnit: { fontSize: 12, color: "#8B84A3" },
  ctaPrimary: {
    width: "100%", padding: "11px", background: "linear-gradient(120deg, #7C3AED 0%, #D946EF 100%)", color: "#FFFFFF",
    border: "none", borderRadius: 999, fontSize: 14, fontWeight: 700, marginBottom: 20,
    boxShadow: "0 10px 20px -8px rgba(124,58,237,0.60)",
  },
  ctaSecondary: {
    width: "100%", padding: "11px", background: "#F7F4FF", color: "#5B21B6",
    border: "1px solid #DDC8F8", borderRadius: 999, fontSize: 14, fontWeight: 700, marginBottom: 20,
  },
  featureList: { display: "flex", flexDirection: "column", gap: 9 },
  featureRow: { display: "flex", alignItems: "flex-start", gap: 8 },
  check: { color: "#7C3AED", fontWeight: 800, fontSize: 11, lineHeight: "18px", flexShrink: 0 },
  featureText: { fontSize: 13, color: "#3D3655", lineHeight: "18px" },
  disclaimer: { textAlign: "center", fontSize: 12, color: "#8B84A3", marginTop: 34 },
};
