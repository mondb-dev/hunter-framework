#!/usr/bin/env node
/**
 * runner/post_quote.js — post a quote-tweet from state/quote_draft.txt via CDP
 *
 * File format (state/quote_draft.txt):
 *   Line 1: source tweet URL (https://x.com/username/status/ID)
 *   Lines 2+: quote commentary text (max ~240 chars)
 *
 * Flow: navigate to source tweet → click Retweet → click Quote → insert
 *       commentary via execCommand → click Post.
 *       X handles the embed automatically; we only insert the commentary text.
 *
 * Exit 0 = posted, exit 1 = failed
 */

"use strict";

const fs   = require("fs");
const path = require("path");
const { connectBrowser, getXPage } = require("./cdp");

const { logQuote } = require("./posts_log");

const ROOT        = path.resolve(__dirname, "..");
const DRAFT_FILE  = path.join(ROOT, "state", "quote_draft.txt");
const RESULT_FILE = path.join(ROOT, "state", "quote_result.txt");

const COMPOSE_BOX = '[data-testid="tweetTextarea_0"]';
const POST_BUTTON = '[data-testid="tweetButton"], [data-testid="tweetButtonInline"]';

async function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

/**
 * Poll for a DOM condition every `interval` ms, up to `attempts` times.
 * selectorOrFn: CSS selector string OR a serialisable function returning bool.
 * Throws if all attempts exhausted.
 */
async function poll(page, label, selectorOrFn, { attempts = 10, interval = 1_000 } = {}) {
  for (let i = 1; i <= attempts; i++) {
    const found = typeof selectorOrFn === "string"
      ? await page.evaluate(sel => !!document.querySelector(sel), selectorOrFn)
      : await page.evaluate(selectorOrFn).catch(() => false);
    if (found) {
      console.log(`[post_quote] ${label} ready (attempt ${i}/${attempts})`);
      return;
    }
    if (i < attempts) {
      console.log(`[post_quote] ${label} not ready — retry ${i}/${attempts} in ${interval}ms`);
      await sleep(interval);
    }
  }
  throw new Error(`${label} not found after ${attempts} attempts`);
}

(async () => {
  // ── Read draft ──────────────────────────────────────────────────────────────
  if (!fs.existsSync(DRAFT_FILE)) {
    console.error("[post_quote] no quote_draft.txt found — skipping");
    process.exit(1);
  }

  const raw   = fs.readFileSync(DRAFT_FILE, "utf-8").trim();
  const lines = raw.split("\n").map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) {
    console.error("[post_quote] quote_draft.txt needs at least 2 lines (source URL + text)");
    process.exit(1);
  }

  const sourceUrl = lines[0];
  const quoteText = lines.slice(1).join(" ").trim();
  if (!sourceUrl.startsWith("https://x.com/") && !sourceUrl.startsWith("https://twitter.com/")) {
    console.error(`[post_quote] invalid source URL: ${sourceUrl}`);
    process.exit(1);
  }
  if (!quoteText) {
    console.error("[post_quote] quote text is empty");
    process.exit(1);
  }

  // In Quote flow, the embed doesn't count against the 280 char limit
  console.log(`[post_quote] quoting: ${sourceUrl}`);
  console.log(`[post_quote] text (${quoteText.length} chars): ${quoteText.slice(0, 80)}...`);

  if (quoteText.length > 280) {
    console.error(`[post_quote] commentary too long (${quoteText.length} > 280 chars)`);
    process.exit(1);
  }

  // ── Connect to Chrome ───────────────────────────────────────────────────────
  let browser;
  try {
    browser = await connectBrowser();
  } catch (err) {
    console.error(`[post_quote] could not connect to Chrome: ${err.message}`);
    process.exit(1);
  }

  const page = await getXPage(browser);

  try {
    // Navigate directly to the source tweet
    console.log(`[post_quote] navigating to source tweet: ${sourceUrl}`);
    await page.goto(sourceUrl, { waitUntil: "domcontentloaded", timeout: 20_000 });

    // Poll for retweet button (up to 15s)
    await poll(page, "retweet button", "[data-testid='retweet']", { attempts: 15, interval: 1_000 });

    // Click the Retweet button
    console.log("[post_quote] clicking Retweet button...");
    await page.evaluate(() => document.querySelector("[data-testid='retweet']")?.click());

    // Poll for the Quote menu item to appear
    await poll(page, "quote menu item", () => {
      const items = Array.from(document.querySelectorAll("[role='menuitem']"));
      return items.some(i => i.innerText?.trim().toLowerCase() === "quote");
    }, { attempts: 8, interval: 1_000 });

    // Click "Quote"
    console.log("[post_quote] clicking Quote option...");
    const quoted = await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll("[role='menuitem']"));
      const q = items.find(i => i.innerText?.trim().toLowerCase() === "quote");
      if (q) { q.click(); return true; }
      return false;
    });
    if (!quoted) throw new Error("Quote menu item click failed");

    // Poll for compose box to appear
    await poll(page, "compose box", COMPOSE_BOX, { attempts: 10, interval: 1_000 });

    // Establish CDP-level focus (required for page.keyboard.type to land correctly)
    await page.focus(COMPOSE_BOX);
    await page.click(COMPOSE_BOX);
    await sleep(500);

    // Type text via keyboard events — triggers React synthetic events reliably
    console.log("[post_quote] typing commentary via keyboard...");
    await page.keyboard.type(quoteText, { delay: 15 });

    // Poll for Post button to be enabled (not aria-disabled)
    await poll(page, "post button enabled", () => {
      const el = document.querySelector('[data-testid="tweetButton"],[data-testid="tweetButtonInline"]');
      return el != null && el.getAttribute("aria-disabled") !== "true";
    }, { attempts: 30, interval: 1_000 });

    // Click Post
    console.log("[post_quote] clicking Post...");
    await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (el) el.click();
    }, POST_BUTTON);
    await sleep(3_500);

    // Capture result — navigate to own profile to confirm post and get URL
    const finalUrl = page.url();
    let quoteUrl = null;
    if (/x\.com\/\w+\/status\/\d+/.test(finalUrl)) {
      quoteUrl = finalUrl;
    }

    if (!quoteUrl) {
      console.log("[post_quote] navigating to profile to confirm post and capture URL...");
      await page.goto("https://x.com/sebastianhunts", { waitUntil: "domcontentloaded", timeout: 20_000 });
      await sleep(3_000);
      quoteUrl = await page.evaluate(() => {
        const links = Array.from(document.querySelectorAll('a[href*="/status/"]'));
        const match = links.find(a => /\/sebastianhunts\/status\/\d+/.test(a.getAttribute("href") || ""));
        if (match) return "https://x.com" + match.getAttribute("href").split("?")[0];
        return null;
      });
      if (quoteUrl) {
        console.log(`[post_quote] SUCCESS (confirmed from profile): ${quoteUrl}`);
      } else {
        console.log("[post_quote] posted — could not confirm URL from profile");
      }
    } else {
      console.log(`[post_quote] SUCCESS: ${quoteUrl}`);
    }

    fs.writeFileSync(RESULT_FILE, (quoteUrl || "posted") + "\n");

    // Log to posts_log.json — always runs, whether called from run.sh or manually
    logQuote({ source_url: sourceUrl, content: quoteText, tweet_url: quoteUrl || "" });

  } catch (err) {
    console.error(`[post_quote] error: ${err.message}`);
    browser.disconnect();
    process.exit(1);
  }

  browser.disconnect();
  process.exit(0);
})();
