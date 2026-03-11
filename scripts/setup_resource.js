#!/usr/bin/env node
/**
 * scripts/setup_resource.js — Resource setup wizard
 *
 * Adds a new web resource for the agent to hunt from.
 * Uses Chrome CDP to fetch the page and a local Ollama model to detect
 * content extraction selectors — no API cost, runs fully offline.
 *
 * Usage: node scripts/setup_resource.js
 * Requires: Chrome running with CDP (or OpenClaw), Ollama with qwen2.5:7b
 */

"use strict";

const fs       = require("fs");
const path     = require("path");
const http     = require("http");
const https    = require("https");
const readline = require("readline");

const ROOT          = path.resolve(__dirname, "..");
const RESOURCES_CFG = path.join(ROOT, "config", "resources.json");
const CDP_URL       = process.env.CDP_URL || "http://localhost:18789";
const OLLAMA_URL    = process.env.OLLAMA_URL || "http://localhost:11434";
const OLLAMA_MODEL  = process.env.OLLAMA_MODEL || "qwen2.5:7b";

// ── Helpers ───────────────────────────────────────────────────────────────────

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((res) => rl.question(q, res));

function httpPost(url, body) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const data   = JSON.stringify(body);
    const lib    = parsed.protocol === "https:" ? https : http;
    const req = lib.request({
      hostname: parsed.hostname,
      port:     parsed.port,
      path:     parsed.pathname,
      method:   "POST",
      headers:  { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) },
    }, (res) => {
      let raw = "";
      res.on("data", (c) => (raw += c));
      res.on("end", () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(raw) }); }
        catch { resolve({ status: res.statusCode, body: raw }); }
      });
    });
    req.on("error", reject);
    req.write(data);
    req.end();
  });
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const lib    = parsed.protocol === "https:" ? https : http;
    lib.get(url, (res) => {
      let raw = "";
      res.on("data", (c) => (raw += c));
      res.on("end", () => resolve({ status: res.statusCode, body: raw }));
    }).on("error", reject);
  });
}

// ── CDP: open page and get HTML ───────────────────────────────────────────────

async function getPageHtml(targetUrl) {
  // Get list of tabs from CDP
  const tabsRes = await httpGet(`${CDP_URL}/json`).catch(() => null);
  if (!tabsRes || tabsRes.status !== 200) {
    throw new Error(`CDP not reachable at ${CDP_URL} — is Chrome running?`);
  }

  const tabs = JSON.parse(tabsRes.body);
  let tab    = tabs.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
  if (!tab) throw new Error("No usable Chrome tab found via CDP");

  // Connect via WebSocket
  const WebSocket = (() => {
    try { return require("ws"); } catch {
      throw new Error("ws package not found — run: npm install ws in runner/");
    }
  })();

  return new Promise((resolve, reject) => {
    const ws  = new WebSocket(tab.webSocketDebuggerUrl);
    let   id  = 1;
    const pending = new Map();

    const send = (method, params = {}) => {
      const msgId = id++;
      return new Promise((res, rej) => {
        pending.set(msgId, { res, rej });
        ws.send(JSON.stringify({ id: msgId, method, params }));
      });
    };

    ws.on("message", (raw) => {
      const msg = JSON.parse(raw);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    });

    ws.on("open", async () => {
      try {
        console.log(`[wizard] Navigating to ${targetUrl}...`);
        await send("Page.navigate", { url: targetUrl });
        // Wait for load
        await new Promise((r) => setTimeout(r, 4000));
        // Get full HTML
        const { result } = await send("Runtime.evaluate", {
          expression: "document.documentElement.outerHTML",
          returnByValue: true,
        });
        ws.close();
        resolve(result.value);
      } catch (err) {
        ws.close();
        reject(err);
      }
    });

    ws.on("error", reject);
    setTimeout(() => { ws.close(); reject(new Error("CDP timeout")); }, 30000);
  });
}

// ── HTML cleaner: strip noise, keep structure ─────────────────────────────────

function cleanHtml(html, maxChars = 6000) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<svg[\s\S]*?<\/svg>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/ (style|class|data-[a-z-]+|aria-[a-z-]+|tabindex|role)="[^"]*"/gi, "")
    .trim()
    .slice(0, maxChars);
}

// ── Ollama: detect extraction selectors ──────────────────────────────────────

async function detectSelectors(html, targetUrl) {
  console.log(`[wizard] Sending HTML to Ollama (${OLLAMA_MODEL}) for structure detection...`);

  const prompt = `You are analyzing the HTML of a webpage to identify CSS selectors for content extraction.

URL: ${targetUrl}

HTML (truncated):
${html}

Identify CSS selectors for extracting a list of content items (posts, articles, threads, listings).
Return ONLY a valid JSON object with these fields (use null if not present):
{
  "item": "CSS selector for each individual content item (repeating container)",
  "title": "CSS selector for title or headline within each item",
  "body": "CSS selector for main text content within each item",
  "author": "CSS selector for author name within each item",
  "timestamp": "CSS selector for date/time within each item",
  "link": "CSS selector or attribute for the URL of each item",
  "notes": "brief description of the page structure"
}

Return only the JSON, no explanation.`;

  const res = await httpPost(`${OLLAMA_URL}/api/generate`, {
    model:  OLLAMA_MODEL,
    prompt,
    stream: false,
    options: { temperature: 0.1, num_predict: 512 },
  });

  if (res.status !== 200) {
    throw new Error(`Ollama returned ${res.status} — is it running? (ollama serve)`);
  }

  const text = typeof res.body === "string" ? res.body : res.body.response || "";
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error(`Ollama response did not contain JSON:\n${text}`);

  try {
    return JSON.parse(jsonMatch[0]);
  } catch (err) {
    throw new Error(`Could not parse Ollama JSON: ${err.message}\nRaw: ${jsonMatch[0]}`);
  }
}

// ── Test extraction: pull 3 sample items using the detected selectors ─────────

async function testExtraction(targetUrl, selectors) {
  // We use a simple Node.js HTTP fetch + basic DOM parsing via regex for preview
  // (avoid requiring jsdom — use Ollama to extract sample items from raw HTML instead)
  const res = await httpGet(targetUrl).catch(() => null);
  if (!res || res.status !== 200) {
    console.log("[wizard] Could not fetch page for test extraction preview");
    return [];
  }

  const cleaned = cleanHtml(res.body, 8000);

  const prompt = `Given this HTML and these selectors, extract the first 3 content items as JSON.

Selectors: ${JSON.stringify(selectors, null, 2)}

HTML:
${cleaned}

Return a JSON array of up to 3 objects, each with: title, body (first 100 chars), author, timestamp, link.
Return only the JSON array, no explanation.`;

  const ollamaRes = await httpPost(`${OLLAMA_URL}/api/generate`, {
    model:  OLLAMA_MODEL,
    prompt,
    stream: false,
    options: { temperature: 0.1, num_predict: 1024 },
  }).catch(() => null);

  if (!ollamaRes || ollamaRes.status !== 200) return [];

  const text = typeof ollamaRes.body === "string" ? ollamaRes.body : ollamaRes.body.response || "";
  const jsonMatch = text.match(/\[[\s\S]*\]/);
  if (!jsonMatch) return [];

  try { return JSON.parse(jsonMatch[0]); } catch { return []; }
}

// ── Load / save resources.json ────────────────────────────────────────────────

function loadResources() {
  try { return JSON.parse(fs.readFileSync(RESOURCES_CFG, "utf-8")); }
  catch { return { resources: [] }; }
}

function saveResources(cfg) {
  fs.writeFileSync(RESOURCES_CFG, JSON.stringify(cfg, null, 2));
}

// ── Presets ───────────────────────────────────────────────────────────────────

const PRESETS_DIR = path.join(ROOT, "config", "presets");

function loadPresets() {
  if (!fs.existsSync(PRESETS_DIR)) return [];
  return fs.readdirSync(PRESETS_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      try { return JSON.parse(fs.readFileSync(path.join(PRESETS_DIR, f), "utf-8")); }
      catch { return null; }
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function applyPreset(preset) {
  console.log(`\n[wizard] Preset: ${preset.name}`);
  console.log(`  URL:   ${preset.url}`);
  console.log(`  Note:  ${preset.notes || ""}`);
  if (preset.login_required) console.log("  ⚠  Requires login — make sure your CDP browser is already logged in.");
  if (preset.cdp_required)   console.log("  ⚠  Requires CDP (JS-rendered page).");

  // Allow user to override the URL (e.g. specific subreddit, Substack slug)
  const urlOverride = (await ask(`\nURL [${preset.url}]: `)).trim();
  const finalUrl = urlOverride || preset.url;

  let selectors = { ...preset.selectors };

  const editSel = (await ask("Edit selectors before saving? (y/n) [n]: ")).trim().toLowerCase();
  if (editSel === "y") {
    for (const key of ["item", "title", "body", "author", "timestamp", "link"]) {
      const current = selectors[key] || "";
      const val = (await ask(`  ${key} [${current}]: `)).trim();
      if (val) selectors[key] = val;
    }
  }

  const name        = (await ask(`\nResource name [${preset.name}]: `)).trim() || preset.name;
  const description = (await ask(`Description [${preset.description}]: `)).trim() || preset.description;

  return {
    name,
    type:         preset.type || "web",
    enabled:      true,
    url:          finalUrl,
    description,
    scrape_every: preset.scrape_every || 900,
    cdp_required: preset.cdp_required || false,
    selectors,
    scraper:      "scraper/collect_web.js",
  };
}

// ── Main wizard ───────────────────────────────────────────────────────────────

(async () => {
  console.log("\n=== Hunter Framework — Resource Setup Wizard ===\n");
  console.log("This wizard adds a new web source for the agent to monitor.");

  const presets = loadPresets();

  // Show preset menu
  console.log("\nAvailable presets:");
  presets.forEach((p, i) => {
    const flags = [p.cdp_required ? "needs CDP" : "HTTP", p.login_required ? "needs login" : "public"].join(", ");
    console.log(`  ${i + 1}. ${p.name.padEnd(14)} — ${p.description.slice(0, 55)} (${flags})`);
  });
  console.log(`  ${presets.length + 1}. custom         — detect selectors automatically via Ollama + CDP`);

  const choice = (await ask(`\nPick a source (1-${presets.length + 1}): `)).trim();
  const choiceNum = parseInt(choice, 10);

  let entry;

  if (choiceNum >= 1 && choiceNum <= presets.length) {
    // ── Preset path ──────────────────────────────────────────────────────────
    entry = await applyPreset(presets[choiceNum - 1]);
  } else {
    // ── Custom (auto-detect) path ─────────────────────────────────────────────
    console.log("\nCustom mode: requires Chrome with CDP running and Ollama with qwen2.5:7b\n");

    // Check Ollama
    const ollamaCheck = await httpGet(`${OLLAMA_URL}/api/tags`).catch(() => null);
    if (!ollamaCheck || ollamaCheck.status !== 200) {
      console.error(`[wizard] ERROR: Ollama not reachable at ${OLLAMA_URL}`);
      console.error("  Start it with: ollama serve");
      process.exit(1);
    }
    console.log(`[wizard] Ollama OK (${OLLAMA_URL})`);

    // Check CDP
    const cdpCheck = await httpGet(`${CDP_URL}/json`).catch(() => null);
    const cdpOk = cdpCheck && cdpCheck.status === 200;
    if (!cdpOk) {
      console.warn(`[wizard] WARNING: CDP not reachable at ${CDP_URL}`);
      console.warn("  Selector detection requires Chrome running.");
      console.warn("  You can still add a resource manually and fill selectors yourself.\n");
    } else {
      console.log(`[wizard] Chrome CDP OK (${CDP_URL})`);
    }

  const targetUrl = (await ask("\nURL to monitor (e.g. https://news.ycombinator.com): ")).trim();
  if (!targetUrl.startsWith("http")) {
    console.error("Invalid URL. Exiting.");
    process.exit(1);
  }

  let selectors = { item: null, title: null, body: null, author: null, timestamp: null, link: null, notes: "" };

  if (cdpOk) {
    try {
      const html     = await getPageHtml(targetUrl);
      const cleaned  = cleanHtml(html);
      selectors      = await detectSelectors(cleaned, targetUrl);

      console.log("\n[wizard] Detected structure:");
      console.log(JSON.stringify(selectors, null, 2));

      // Test extraction preview
      console.log("\n[wizard] Running test extraction (3 sample items)...");
      const samples = await testExtraction(targetUrl, selectors);
      if (samples.length > 0) {
        console.log("\n[wizard] Sample items extracted:");
        samples.forEach((s, i) => {
          console.log(`  ${i + 1}. ${s.title || "(no title)"}`);
          if (s.body)      console.log(`     ${String(s.body).slice(0, 100)}...`);
          if (s.author)    console.log(`     by ${s.author}`);
          if (s.timestamp) console.log(`     at ${s.timestamp}`);
        });
      } else {
        console.log("[wizard] Could not extract sample items — selectors may need manual tuning.");
      }

      const ok = (await ask("\nDo these selectors look correct? (y/n/edit): ")).trim().toLowerCase();
      if (ok === "edit" || ok === "n") {
        console.log("\nEnter selectors manually (press ENTER to keep detected value, or type new):");
        for (const key of ["item", "title", "body", "author", "timestamp", "link"]) {
          const current = selectors[key] || "";
          const val = (await ask(`  ${key} [${current}]: `)).trim();
          if (val) selectors[key] = val;
        }
      }
    } catch (err) {
      console.warn(`\n[wizard] Auto-detection failed: ${err.message}`);
      console.warn("Falling back to manual entry.\n");
      for (const key of ["item", "title", "body", "author", "timestamp", "link"]) {
        selectors[key] = (await ask(`  ${key} selector (or ENTER to skip): `)).trim() || null;
      }
    }
  } else {
    console.log("\nEntering selectors manually (CDP not available):");
    for (const key of ["item", "title", "body", "author", "timestamp", "link"]) {
      selectors[key] = (await ask(`  ${key} selector (or ENTER to skip): `)).trim() || null;
    }
  }

    const name        = (await ask("\nResource name (e.g. hackernews, reddit-r-finance): ")).trim().replace(/\s+/g, "-");
    const description = (await ask("Description (one line): ")).trim();
    const scrapeEvery = (await ask("Scrape interval in seconds [600]: ")).trim() || "600";

    entry = {
      name,
      type:         "web",
      enabled:      true,
      url:          targetUrl,
      description:  description || targetUrl,
      scrape_every: parseInt(scrapeEvery, 10),
      selectors,
      scraper:      "scraper/collect_web.js",
    };
  } // end custom path

  console.log("\n[wizard] Final resource config:");
  console.log(JSON.stringify(entry, null, 2));

  const confirm = (await ask("\nSave to config/resources.json? (y/n): ")).trim().toLowerCase();
  if (confirm !== "y") {
    console.log("[wizard] Aborted — nothing saved.");
    rl.close();
    process.exit(0);
  }

  const cfg = loadResources();
  cfg.resources = cfg.resources.filter((r) => r.name !== entry.name);
  cfg.resources.push(entry);
  saveResources(cfg);

  console.log(`\n[wizard] Saved. Resource "${entry.name}" is now active.`);
  console.log("The agent will monitor this source on the next scrape cycle.");
  console.log("Scraper: scraper/collect_web.js\n");

  rl.close();
})().catch((err) => {
  console.error("[wizard] Fatal error:", err.message);
  rl.close();
  process.exit(1);
});
