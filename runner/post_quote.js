#!/usr/bin/env node
/**
 * runner/post_quote.js — post a quote-tweet from state/quote_draft.txt via CDP
 *
 * File format (state/quote_draft.txt):
 *   Line 1: source tweet URL (https://x.com/username/status/ID)
 *   Lines 2+: quote commentary text (max ~240 chars)
 *
 * Flow: navigate to x.com/home → type commentary + source URL into inline
 *       compose box → X auto-embeds the tweet as a quote → click Post.
 *
 * Using the home compose avoids the Retweet/Quote modal whose focus management
 * prevents keyboard events from reaching the compose box via CDP.
 *
 * Exit 0 = posted, exit 1 = failed
 */

"use strict";

const fs   = require("fs");
const path = require("path");
const { connectBrowser, getXPage } = require("./cdp");

const ROOT        = path.resolve(__dirname, "..");
const DRAFT_FILE  = path.join(ROOT, "state", "quote_draft.txt");
const RESULT_FILE = path.join(ROOT, "state", "quote_result.txt");

const COMPOSE_BOX = '[data-testid="tweetTextarea_0"]';
const POST_BUTTON = '[data-testid="tweetButton"], [data-testid="tweetButtonInline"]';

async function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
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

  // X counts any URL as 23 chars; quoteText + newline + URL must fit in 280
  const apparentLen = quoteText.length + 1 + 23;
  console.log(`[post_quote] quoting: ${sourceUrl}`);
  console.log(`[post_quote] text (${quoteText.length} chars, ~${apparentLen} with URL): ${quoteText.slice(0, 80)}...`);

  if (apparentLen > 280) {
    console.error(`[post_quote] combined text too long (${apparentLen} > 280 apparent chars)`);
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
    // Navigate to home — inline compose box is stable and accepts keyboard.type()
    // (The Retweet/Quote modal flow blocks CDP keyboard events due to focus trapping)
    console.log("[post_quote] navigating to x.com/home...");
    await page.goto("https://x.com/home", {
      waitUntil: "domcontentloaded",
      timeout: 20_000,
    });
    await sleep(2_000);

    // Wait for inline compose box
    console.log("[post_quote] waiting for compose box...");
    await page.waitForSelector(COMPOSE_BOX, { timeout: 15_000 });
    await sleep(500);

    // Click + focus via evaluate (page.focus() and page.click() hang on this Chrome/puppeteer combo)
    await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (el) el.click();
    }, COMPOSE_BOX);
    await page.evaluate((sel) => {
      document.querySelector(sel)?.focus();
    }, COMPOSE_BOX);
    await sleep(300);

    // Type commentary then newline then source URL
    // X recognises the tweet URL and embeds the referenced tweet as a quote
    console.log("[post_quote] typing quote text + source URL...");
    await page.keyboard.type(quoteText, { delay: 30 });
    await page.keyboard.press("Enter");
    await page.keyboard.type(sourceUrl, { delay: 15 });
    await sleep(2_000);  // give X time to detect the URL and render the embed card

    // Wait for Post button to be enabled
    console.log("[post_quote] waiting for Post button...");
    await page.waitForSelector(POST_BUTTON, { timeout: 10_000 });
    await sleep(500);

    const isDisabled = await page.$eval(POST_BUTTON, el => el.getAttribute("aria-disabled")).catch(() => null);
    if (isDisabled === "true") {
      console.error("[post_quote] Post button disabled — text may not have registered");
      browser.disconnect();
      process.exit(1);
    }

    // Click Post
    console.log("[post_quote] clicking Post...");
    await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (el) el.click();
    }, POST_BUTTON);
    await sleep(3_500);

    // Capture result — home compose stays on /home after post (no status redirect)
    const finalUrl = page.url();
    let quoteUrl = null;
    if (/x\.com\/\w+\/status\/\d+/.test(finalUrl)) {
      quoteUrl = finalUrl;
    } else {
      await sleep(2_000);
      const u2 = page.url();
      if (/x\.com\/\w+\/status\/\d+/.test(u2)) quoteUrl = u2;
    }

    if (quoteUrl) {
      console.log(`[post_quote] SUCCESS: ${quoteUrl}`);
      fs.writeFileSync(RESULT_FILE, quoteUrl + "\n");
    } else {
      console.log("[post_quote] posted (URL not captured — home compose does not redirect)");
      fs.writeFileSync(RESULT_FILE, "posted\n");
    }

  } catch (err) {
    console.error(`[post_quote] error: ${err.message}`);
    browser.disconnect();
    process.exit(1);
  }

  browser.disconnect();
  process.exit(0);
})();
