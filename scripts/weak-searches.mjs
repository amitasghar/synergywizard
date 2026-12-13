// Weekly search review, step 1: pull last week's searches from GA4 and list the weak ones.
// Usage: GA_KEY_FILE=F:/keys/synergywizard-ga.json GA_PROPERTY_ID=123456789 node scripts/weak-searches.mjs [days=7] [out=F:/tmp/claude/weak-searches.json]
// Needs a Google Cloud service account with Viewer access on the GA4 property (key kept OUTSIDE the repo; the repo is public),
// and the search event's parameters registered as GA4 custom dimensions (search_term, literal_hits, top_score, rule).
// Only terms searched at least MIN_COUNT times are kept, so single visitors' searches never leave GA.
// No dependencies: signs the OAuth token with node:crypto.
import { createSign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const MIN_COUNT = 3;
// Weakest first: no entry containing all the words, then the lowest top score. On the 2,631-search test set the 50 weakest
// held 9 real misses against ~1 by chance; a fixed score cutoff caught far fewer (scores include boosts, typically 1.1-2.1).
const REVIEW = 50;
const days = Number(process.argv[2] ?? 7);
const out = process.argv[3] ?? "F:/tmp/claude/weak-searches.json";
const { GA_KEY_FILE, GA_PROPERTY_ID } = process.env;
if (!GA_KEY_FILE || !GA_PROPERTY_ID) {
  console.error("Set GA_KEY_FILE (service account JSON, outside the repo) and GA_PROPERTY_ID (numeric GA4 property id).");
  process.exit(1);
}
const key = JSON.parse(readFileSync(GA_KEY_FILE, "utf8"));

const b64 = (x) => Buffer.from(typeof x === "string" ? x : JSON.stringify(x)).toString("base64url");
async function token() {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: key.client_email, scope: "https://www.googleapis.com/auth/analytics.readonly", aud: key.token_uri, iat: now, exp: now + 3600 })}`;
  const sig = createSign("RSA-SHA256").update(body).sign(key.private_key, "base64url");
  const res = await fetch(key.token_uri, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${body}.${sig}` }),
  });
  if (!res.ok) throw new Error(`token: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${GA_PROPERTY_ID}:runReport`, {
  method: "POST",
  headers: { authorization: `Bearer ${await token()}`, "content-type": "application/json" },
  body: JSON.stringify({
    dateRanges: [{ startDate: `${days}daysAgo`, endDate: "today" }],
    dimensions: ["customEvent:search_term", "customEvent:literal_hits", "customEvent:top_score", "customEvent:rule"].map((name) => ({ name })),
    metrics: [{ name: "eventCount" }],
    dimensionFilter: { filter: { fieldName: "eventName", stringFilter: { value: "search" } } },
    limit: 10000,
  }),
});
if (!res.ok) throw new Error(`runReport: ${res.status} ${await res.text()}`);
const report = await res.json();

// One row per term: GA splits a term across rows when its scores differ (data changed mid-week); keep the latest-looking worst case.
const terms = new Map();
for (const row of report.rows ?? []) {
  const [term, literal, top, rule] = row.dimensionValues.map((d) => d.value);
  const count = Number(row.metricValues[0].value);
  const t = (term ?? "").trim().toLowerCase();
  if (!t || t === "(not set)") continue;
  const cur = terms.get(t) ?? { term: t, count: 0, literal: Infinity, top: Infinity, rule: "" };
  cur.count += count;
  cur.literal = Math.min(cur.literal, Number(literal) || 0);
  cur.top = Math.min(cur.top, Number(top) || 0);
  cur.rule ||= rule && rule !== "(not set)" ? rule : "";
  terms.set(t, cur);
}
const kept = [...terms.values()].filter((t) => t.count >= MIN_COUNT).sort((a, b) => b.count - a.count);
const weak = kept
  .filter((t) => !t.rule)
  .sort((a, b) => (a.literal === 0 ? 0 : 1) - (b.literal === 0 ? 0 : 1) || a.top - b.top)
  .slice(0, REVIEW);
writeFileSync(out, JSON.stringify({ days, searches: kept.reduce((n, t) => n + t.count, 0), weak, top: kept.slice(0, 100) }, null, 1));
console.log(`${kept.length} terms searched ${MIN_COUNT}+ times in ${days} days; ${weak.length} listed weakest-first for review. Wrote ${out}`);
