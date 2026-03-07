#!/usr/bin/env node
/**
 * scraper/collect_web.js — Generic web resource collector
 *
 * Reads config/resources.json, scrapes each enabled web resource using its
 * detected selectors (from the setup wizard), and appends scored items to
 * state/feed_digest.txt alongside X/Twitter feed content.
 *
 * Design:
 *   - Fetches pages via HTTP (no CDP needed for most public pages)
 *   - Falls back to CDP for JS-rendered pages (if cdp_required: true in config)
 *   - Deduplicates against state/web_seen.json (rolling 7-day window)
 *   - Uses same RAKE keyword extraction as the X scraper
 *   - Appends a clearly-labeled cluster to feed_digest.txt
 *
 * Usage: node scraper/collect_web.js
 *        (called automatically by runner/run.sh scraper loop)
 */

"use strict";

const fs    = require("fs");
const path  = require("path");
const http  = require("http");
const https = require("https");

const ROOT          = path.resolve(__dirname, "..");
const RESOURCES_CFG = path.join(ROOT, "config", "resources.json");
const FEED_DIGEST   = path.join(ROOT, "state", "feed_digest.txt");
const SEEN_FILE     = path.join(ROOT, "state", "web_seen.json");
const SEEN_TTL_MS   = 7 * 24 * 60 * 60 * 1000; // 7 days

// ── Load resources config ─────────────────────────────────────────────────────

function loadResources() {
  try { return JSON.parse(fs.readFileSync(RESOURCES_CFG, "utf-8")); }
  catch { return { resources: [] }; }
}

// ── Seen-URL deduplication ────────────────────────────────────────────────────

function loadSeen() {
  try { return JSON.parse(fs.readFileSync(SEEN_FILE, "utf-8")); }
  catch { return {}; }
}

function saveSeen(seen) {
  fs.writeFileSync(SEEN_FILE, JSON.stringify(seen, null, 2));
}

function pruneSeen(seen) {
  const now = Date.now();
  for (const k of Object.keys(seen)) {
    if (now - seen[k] > SEEN_TTL_MS) delete seen[k];
  }
}

// ── HTTP fetch ────────────────────────────────────────────────────────────────

function fetchUrl(url, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith("https") ? https : http;
    const req = lib.get(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; HunterBot/1.0)",
        "Accept": "text/html,application/xhtml+xml",
      },
    }, (res) => {
      // Follow redirects (up to 3)
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        return fetchUrl(res.headers.location, timeoutMs).then(resolve).catch(reject);
      }
      let raw = "";
      res.on("data", (c) => (raw += c));
      res.on("end", () => resolve({ status: res.statusCode, html: raw }));
    });
    req.on("error", reject);
    req.setTimeout(timeoutMs, () => { req.destroy(); reject(new Error("Timeout")); });
  });
}

// ── Simple DOM extractor using regex (no jsdom dependency) ───────────────────

/**
 * Extract text content of elements matching a CSS class/id/tag selector.
 * Supports simple selectors: tag, .class, #id, tag.class, [attr]
 * Not a full CSS engine — handles the common cases output by the wizard.
 */
function extractBySelector(html, selector) {
  if (!selector) return [];

  // Build a regex that loosely matches opening tags for the selector
  let tagPattern = "[a-zA-Z][a-zA-Z0-9]*";
  let classPattern = null;
  let idPattern = null;

  // Parse selector: tag.class, .class, #id, tag, or [attr=val]
  const tagMatch   = selector.match(/^([a-zA-Z][a-zA-Z0-9]*)/);
  const classMatch = selector.match(/\.([a-zA-Z0-9_-]+)/);
  const idMatch    = selector.match(/#([a-zA-Z0-9_-]+)/);

  if (tagMatch)   tagPattern   = tagMatch[1];
  if (classMatch) classPattern = classMatch[1];
  if (idMatch)    idPattern    = idMatch[1];

  // Match opening tags
  const attrPart = [
    classPattern ? `(?=[^>]*class="[^"]*\\b${classPattern}\\b[^"]*")` : "",
    idPattern    ? `(?=[^>]*id="${idPattern}")` : "",
  ].filter(Boolean).join("");

  const openTagRe = new RegExp(`<${tagPattern}${attrPart}[^>]*>([\\s\\S]*?)<\\/${tagPattern}>`, "gi");

  const results = [];
  let m;
  while ((m = openTagRe.exec(html)) !== null && results.length < 30) {
    const inner = m[1]
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, " ")
      .trim();
    if (inner) results.push(inner);
  }
  return results;
}

function extractAttr(html, selector, attr) {
  if (!selector || !attr) return [];
  const tagMatch   = selector.match(/^([a-zA-Z][a-zA-Z0-9]*)/);
  const classMatch = selector.match(/\.([a-zA-Z0-9_-]+)/);
  const tag        = tagMatch ? tagMatch[1] : "[a-zA-Z][a-zA-Z0-9]*";
  const cls        = classMatch ? `(?=[^>]*class="[^"]*\\b${classMatch[1]}\\b[^"]*")` : "";
  const re = new RegExp(`<${tag}${cls}[^>]*${attr}="([^"]*)"[^>]*>`, "gi");
  const results = [];
  let m;
  while ((m = re.exec(html)) !== null && results.length < 30) {
    if (m[1]) results.push(m[1]);
  }
  return results;
}

// ── Basic RAKE-style keyword extraction (no external dep) ─────────────────────

function extractKeywords(text, n = 8) {
  const stopwords = new Set([
    "the","a","an","and","or","but","in","on","at","to","for","of","with","by","from",
    "is","are","was","were","be","been","being","have","has","had","do","does","did",
    "will","would","could","should","may","might","this","that","these","those","it",
    "its","i","we","you","he","she","they","my","your","our","their","not","no",
  ]);
  const words   = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/);
  const freq    = {};
  for (const w of words) {
    if (w.length > 3 && !stopwords.has(w)) freq[w] = (freq[w] || 0) + 1;
  }
  return Object.entries(freq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([w]) => w);
}

// ── Process one resource ──────────────────────────────────────────────────────

async function processResource(resource, seen) {
  const { name, url, selectors, description } = resource;
  console.log(`[collect_web] fetching ${name}: ${url}`);

  let html;
  try {
    const res = await fetchUrl(url);
    if (res.status !== 200) {
      console.warn(`[collect_web] ${name}: HTTP ${res.status} — skipping`);
      return [];
    }
    html = res.html;
  } catch (err) {
    console.warn(`[collect_web] ${name}: fetch failed — ${err.message}`);
    return [];
  }

  if (!selectors || !selectors.item) {
    console.warn(`[collect_web] ${name}: no item selector — skipping`);
    return [];
  }

  // Extract items using the selector map
  const itemTexts    = extractBySelector(html, selectors.item);
  const titles       = extractBySelector(html, selectors.title);
  const bodies       = extractBySelector(html, selectors.body);
  const authors      = extractBySelector(html, selectors.author);
  const timestamps   = extractBySelector(html, selectors.timestamp);
  const links        = selectors.link
    ? (selectors.link.includes("href")
        ? extractAttr(html, selectors.item, "href")
        : extractBySelector(html, selectors.link))
    : [];

  const items = [];
  const limit = Math.max(itemTexts.length, titles.length, 1);

  for (let i = 0; i < Math.min(limit, 20); i++) {
    const title     = titles[i]     || itemTexts[i] || "";
    const body      = bodies[i]     || "";
    const author    = authors[i]    || "";
    const timestamp = timestamps[i] || "";
    const rawLink   = links[i]      || "";
    const link = rawLink.startsWith("http") ? rawLink
               : rawLink.startsWith("/")    ? new URL(rawLink, url).href
               : "";

    if (!title && !body) continue;

    const text     = [title, body].filter(Boolean).join(" — ").slice(0, 300);
    const dedupKey = link || text.slice(0, 80);
    if (seen[dedupKey]) continue;
    seen[dedupKey] = Date.now();

    const keywords = extractKeywords(text);
    items.push({ title, body, author, timestamp, link, text, keywords, source: name });
  }

  console.log(`[collect_web] ${name}: ${items.length} new items`);
  return items;
}

// ── Append to feed_digest.txt ─────────────────────────────────────────────────

function appendToDigest(items, resourceName) {
  if (items.length === 0) return;

  const now   = new Date().toISOString().slice(0, 16);
  const lines = [
    ``,
    `CLUSTER WEB.${resourceName.toUpperCase()} . "${resourceName}" . ${items.length} posts . ${now}`,
  ];

  for (const item of items) {
    const author = item.author ? `@${item.author}` : "[web]";
    const kw     = item.keywords.slice(0, 5).join(", ");
    const text   = item.text.slice(0, 200);
    lines.push(`  ${author} "${text}"  {${kw}}${item.link ? "  " + item.link : ""}`);
  }

  fs.appendFileSync(FEED_DIGEST, lines.join("\n") + "\n");
}

// ── Main ──────────────────────────────────────────────────────────────────────

(async () => {
  const cfg = loadResources();
  const webResources = (cfg.resources || []).filter(
    (r) => r.type === "web" && r.enabled !== false && r.url
  );

  if (webResources.length === 0) {
    console.log("[collect_web] No web resources configured. Run: node scripts/setup_resource.js");
    process.exit(0);
  }

  const seen = loadSeen();
  pruneSeen(seen);

  let totalNew = 0;

  for (const resource of webResources) {
    // Respect per-resource scrape interval
    const interval = (resource.scrape_every || 600) * 1000;
    const lastSeen = seen[`__last_scrape_${resource.name}`] || 0;
    if (Date.now() - lastSeen < interval) {
      console.log(`[collect_web] ${resource.name}: not due yet (interval ${resource.scrape_every || 600}s)`);
      continue;
    }
    seen[`__last_scrape_${resource.name}`] = Date.now();

    const items = await processResource(resource, seen);
    appendToDigest(items, resource.name);
    totalNew += items.length;
  }

  saveSeen(seen);
  console.log(`[collect_web] done. ${totalNew} new items across ${webResources.length} resource(s).`);
})().catch((err) => {
  console.error("[collect_web] fatal:", err.message);
  process.exit(1);
});
