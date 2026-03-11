#!/usr/bin/env node
// runner/x402_pay.js
// x402 micropayment client — used by the agent to access paywalled content.
//
// When the agent fetches a URL that returns HTTP 402, this module:
//   1. Parses the X-Payment-Required header (x402 spec)
//   2. Signs and sends a Solana payment to the payTo address
//   3. Retries the request with the X-Payment header carrying proof
//   4. Logs paid receipts to state/x402_receipts.json
//
// Usage (module):
//   const { fetchWithPayment } = require("./x402_pay");
//   const { status, body } = await fetchWithPayment("https://example.com/article");
//
// Usage (CLI — test a URL):
//   node runner/x402_pay.js https://example.com/paywalled-page

const fs   = require("fs");
const path = require("path");
const https = require("https");
const http  = require("http");

const ROOT     = path.join(__dirname, "..");
const RECEIPTS = path.join(ROOT, "state", "x402_receipts.json");

// ── Load .env ───────────────────────────────────────────────────────────────
const ENV_PATH = path.join(ROOT, ".env");
if (fs.existsSync(ENV_PATH)) {
  for (const line of fs.readFileSync(ENV_PATH, "utf-8").split("\n")) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

// ── Receipt log ─────────────────────────────────────────────────────────────
function loadReceipts() {
  try { return JSON.parse(fs.readFileSync(RECEIPTS, "utf-8")); } catch { return { payments: [] }; }
}
function saveReceipt(receipt) {
  const data = loadReceipts();
  data.payments.push({ ...receipt, paid_at: new Date().toISOString() });
  fs.mkdirSync(path.dirname(RECEIPTS), { recursive: true });
  fs.writeFileSync(RECEIPTS, JSON.stringify(data, null, 2));
}

// ── HTTP fetch (no external deps) ───────────────────────────────────────────
function rawFetch(url, options = {}) {
  return new Promise((resolve, reject) => {
    const u    = new URL(url);
    const lib  = u.protocol === "https:" ? https : http;
    const opts = {
      hostname: u.hostname,
      port:     u.port || (u.protocol === "https:" ? 443 : 80),
      path:     u.pathname + u.search,
      method:   options.method || "GET",
      headers:  options.headers || {},
    };
    const req = lib.request(opts, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

// ── x402 spec parsing ────────────────────────────────────────────────────────
// The 402 response carries payment requirements in:
//   • Response body (JSON) — preferred
//   • X-Payment-Required header (compact base64 JSON)
function parsePaymentRequired(response) {
  // Try body first
  if (response.body) {
    try {
      const data = JSON.parse(response.body);
      // x402 spec root-level accepts array
      if (data.accepts && Array.isArray(data.accepts)) return data;
      // Some implementations wrap in { error, payment_required }
      if (data.payment_required) return data.payment_required;
    } catch { /* fall through to header */ }
  }
  // Try header
  const hdr = response.headers["x-payment-required"];
  if (hdr) {
    try {
      return JSON.parse(Buffer.from(hdr, "base64").toString("utf-8"));
    } catch {
      try { return JSON.parse(hdr); } catch { /* give up */ }
    }
  }
  return null;
}

// ── Solana payment ───────────────────────────────────────────────────────────
// Sends SOL to `payTo` for `amountLamports` and returns the signed tx payload.
// The payload is base64-encoded and sent in X-Payment header.
async function payWithSolana(scheme) {
  const wallet = require("./wallet");
  const { Transaction, SystemProgram, PublicKey, LAMPORTS_PER_SOL } = require("./wallet").loadKeypair
    ? { Transaction: null, SystemProgram: null, PublicKey: null, LAMPORTS_PER_SOL: 1e9 }
    : {};

  // Re-require web3.js properly
  const web3 = (() => {
    try { return require("@solana/web3.js"); } catch {
      throw new Error("@solana/web3.js not installed. Run: cd runner && npm install @solana/web3.js");
    }
  })();

  const keypair = wallet.loadKeypair();
  const conn    = wallet.getConnection();

  const payTo      = scheme.payTo || scheme.pay_to || scheme.recipient;
  const lamports   = scheme.maxAmountRequired
    ? parseInt(scheme.maxAmountRequired, 10)
    : Math.round((parseFloat(scheme.amount || "0.001")) * web3.LAMPORTS_PER_SOL);
  const resource   = scheme.resource || "";

  console.log(`[x402] Paying ${lamports} lamports (${(lamports / web3.LAMPORTS_PER_SOL).toFixed(6)} SOL) → ${payTo}`);

  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  const tx = new web3.Transaction({ recentBlockhash: blockhash, feePayer: keypair.publicKey }).add(
    web3.SystemProgram.transfer({
      fromPubkey: keypair.publicKey,
      toPubkey:   new web3.PublicKey(payTo),
      lamports,
    })
  );
  tx.sign(keypair);
  const serialized = tx.serialize();
  const sig        = tx.signature ? Buffer.from(tx.signature).toString("hex") : "";

  // Submit to network
  const signature = await conn.sendRawTransaction(serialized);
  await conn.confirmTransaction(signature, "confirmed");

  // x402 payment proof payload (base64-encoded JSON)
  const proof = Buffer.from(JSON.stringify({
    x402Version: 1,
    scheme:      "exact",
    network:     scheme.network || "solana-mainnet",
    payload: {
      signature,
      transaction: Buffer.from(serialized).toString("base64"),
    },
  })).toString("base64");

  return { signature, proof, payTo, lamports, resource };
}

// ── Main: fetch with automatic x402 payment ──────────────────────────────────
/**
 * Fetch a URL. If the server returns 402, attempt a Solana x402 payment and retry.
 *
 * @param {string} url
 * @param {object} options — optional fetch options (method, headers, maxPrice)
 * @returns {{ status: number, headers: object, body: string, paid?: object }}
 */
async function fetchWithPayment(url, options = {}) {
  const maxPriceSol  = options.maxPriceSol  ?? parseFloat(process.env.X402_MAX_PRICE_SOL  ?? "0.01");
  const userAgent    = options.userAgent    ?? "HunterAgent/1.0 x402-client";

  const headers = {
    "User-Agent": userAgent,
    "Accept":     "application/json, text/html",
    ...(options.headers || {}),
  };

  // ── First request ──────────────────────────────────────────────────────────
  const first = await rawFetch(url, { ...options, headers });

  if (first.status !== 402) {
    return { status: first.status, headers: first.headers, body: first.body };
  }

  console.log(`[x402] 402 received from ${url}`);

  // ── Parse payment requirement ──────────────────────────────────────────────
  const req402 = parsePaymentRequired(first);
  if (!req402) {
    console.warn("[x402] Could not parse payment requirement — returning 402 as-is");
    return { status: 402, headers: first.headers, body: first.body };
  }

  // Find a Solana scheme we can satisfy
  const accepts = req402.accepts || [req402];
  const scheme  = accepts.find((a) =>
    (a.network || "").toLowerCase().includes("solana") ||
    (a.scheme  || "").toLowerCase() === "exact"
  ) || accepts[0];

  if (!scheme) {
    console.warn("[x402] No acceptable payment scheme found in 402 response");
    return { status: 402, headers: first.headers, body: first.body };
  }

  // Price guard
  const lamports   = parseInt(scheme.maxAmountRequired || "0", 10);
  const priceSol   = lamports / 1e9;
  if (priceSol > maxPriceSol) {
    console.warn(`[x402] Price ${priceSol} SOL exceeds maxPriceSol ${maxPriceSol} — skipping payment`);
    return { status: 402, headers: first.headers, body: first.body };
  }

  // ── Pay ────────────────────────────────────────────────────────────────────
  let payment;
  try {
    payment = await payWithSolana(scheme);
  } catch (err) {
    console.error("[x402] Payment failed:", err.message);
    return { status: 402, headers: first.headers, body: first.body };
  }

  // ── Retry with payment proof ───────────────────────────────────────────────
  const second = await rawFetch(url, {
    ...options,
    headers: {
      ...headers,
      "X-Payment":    payment.proof,
      "X-Payment-Tx": payment.signature,
    },
  });

  // ── Log receipt ────────────────────────────────────────────────────────────
  saveReceipt({
    url,
    network:   scheme.network || "solana-mainnet",
    payTo:     payment.payTo,
    lamports:  payment.lamports,
    signature: payment.signature,
    status:    second.status,
  });

  console.log(`[x402] Paid ${(payment.lamports / 1e9).toFixed(6)} SOL (sig: ${payment.signature.slice(0, 20)}...) → ${second.status}`);
  return { status: second.status, headers: second.headers, body: second.body, paid: payment };
}

module.exports = { fetchWithPayment, parsePaymentRequired };

// ── CLI ────────────────────────────────────────────────────────────────────
if (require.main === module) {
  const url = process.argv[2];
  if (!url) {
    console.error("Usage: node runner/x402_pay.js <URL>");
    process.exit(1);
  }
  fetchWithPayment(url).then((res) => {
    console.log(`\nStatus: ${res.status}`);
    if (res.paid) {
      console.log(`Paid:   ${(res.paid.lamports / 1e9).toFixed(6)} SOL to ${res.paid.payTo}`);
      console.log(`Sig:    ${res.paid.signature}`);
    }
    console.log("\nBody preview:");
    console.log(res.body.slice(0, 500));
  }).catch(e => { console.error(e.message); process.exit(1); });
}
