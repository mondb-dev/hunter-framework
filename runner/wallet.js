#!/usr/bin/env node
// runner/wallet.js
// Solana wallet utilities for the agent.
//
// Loads the keypair from SOLANA_PRIVATE_KEY (base58 or JSON array).
// Reuses the same key already configured for Arweave/Irys.
//
// Usage (CLI):
//   node runner/wallet.js balance
//   node runner/wallet.js send <TO_ADDRESS> <AMOUNT_SOL>
//   node runner/wallet.js address

const path = require("path");
const fs   = require("fs");

// ── Load .env ──────────────────────────────────────────────────────────────
const ENV_PATH = path.join(__dirname, "..", ".env");
if (fs.existsSync(ENV_PATH)) {
  for (const line of fs.readFileSync(ENV_PATH, "utf-8").split("\n")) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

// ── Lazy-load @solana/web3.js (installed in runner/) ──────────────────────
function solana() {
  try {
    return require("@solana/web3.js");
  } catch {
    throw new Error(
      "@solana/web3.js not installed. Run: cd runner && npm install @solana/web3.js"
    );
  }
}

// ── Keypair loading ────────────────────────────────────────────────────────
// Accepts two formats:
//   • base58 string  (Phantom / Irys export)
//   • JSON array of 64 numbers (Solana CLI keygen format)
function loadKeypair() {
  const { Keypair } = solana();
  const raw = process.env.SOLANA_PRIVATE_KEY || process.env.IRYS_PRIVATE_KEY;
  if (!raw) {
    throw new Error("SOLANA_PRIVATE_KEY not set in .env");
  }
  // Try JSON array first
  if (raw.trim().startsWith("[")) {
    try {
      const arr = JSON.parse(raw.trim());
      return Keypair.fromSecretKey(new Uint8Array(arr));
    } catch {
      throw new Error("SOLANA_PRIVATE_KEY looks like a JSON array but failed to parse");
    }
  }
  // Fall back to base58
  try {
    const bs58 = requireBs58();
    return Keypair.fromSecretKey(bs58.decode(raw.trim()));
  } catch (err) {
    throw new Error(`Could not decode SOLANA_PRIVATE_KEY as base58: ${err.message}`);
  }
}

function requireBs58() {
  try { return require("bs58"); } catch { /* fall through */ }
  // @irys/sdk bundles bs58 — try to reach it
  try { return require("@irys/sdk/build/cjs/common/utils").bs58; } catch { /* fall through */ }
  // Manual base58 decode (no dependency)
  const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const decode = (str) => {
    let bytes = [0];
    for (const ch of str) {
      const val = ALPHABET.indexOf(ch);
      if (val < 0) throw new Error("Invalid base58 character: " + ch);
      let carry = val;
      for (let j = 0; j < bytes.length; j++) {
        carry += bytes[j] * 58;
        bytes[j] = carry & 0xff;
        carry >>= 8;
      }
      while (carry) { bytes.push(carry & 0xff); carry >>= 8; }
    }
    for (const ch of str) { if (ch === "1") bytes.push(0); else break; }
    return new Uint8Array(bytes.reverse());
  };
  return { decode };
}

// ── RPC connection ─────────────────────────────────────────────────────────
function getConnection() {
  const { Connection } = solana();
  const rpc = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
  return new Connection(rpc, "confirmed");
}

// ── Public API ─────────────────────────────────────────────────────────────

/** Returns the agent's public key as a base58 string. */
function getAddress() {
  return loadKeypair().publicKey.toBase58();
}

/** Returns the SOL balance of the agent wallet (in SOL, not lamports). */
async function getBalance(address) {
  const { PublicKey, LAMPORTS_PER_SOL } = solana();
  const conn   = getConnection();
  const pubkey = address ? new PublicKey(address) : loadKeypair().publicKey;
  const lamps  = await conn.getBalance(pubkey);
  return lamps / LAMPORTS_PER_SOL;
}

/**
 * Send SOL from the agent wallet to `toAddress`.
 * @param {string} toAddress  — recipient base58 public key
 * @param {number} amountSol  — amount in SOL (not lamports)
 * @returns {string} transaction signature
 */
async function sendSOL(toAddress, amountSol) {
  const { PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction, LAMPORTS_PER_SOL } = solana();
  const keypair = loadKeypair();
  const conn    = getConnection();
  const to      = new PublicKey(toAddress);
  const lamports = Math.round(amountSol * LAMPORTS_PER_SOL);

  const tx = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: keypair.publicKey, toPubkey: to, lamports })
  );
  const sig = await sendAndConfirmTransaction(conn, tx, [keypair]);
  return sig;
}

/**
 * Sign an arbitrary message with the agent's Solana keypair.
 * Returns base64-encoded signature.
 */
function signMessage(message) {
  const { sign } = require("tweetnacl");
  const keypair = loadKeypair();
  const msgBytes = typeof message === "string" ? Buffer.from(message, "utf-8") : message;
  const sig = sign.detached(msgBytes, keypair.secretKey);
  return Buffer.from(sig).toString("base64");
}

/**
 * Verify a Solana ed25519 signature.
 * @param {string|Buffer} message
 * @param {string} signatureBase64
 * @param {string} pubkeyBase58
 */
function verifySignature(message, signatureBase64, pubkeyBase58) {
  const { verify } = require("tweetnacl");
  const { PublicKey } = solana();
  const msgBytes  = typeof message === "string" ? Buffer.from(message, "utf-8") : message;
  const sigBytes  = Buffer.from(signatureBase64, "base64");
  const pkBytes   = new PublicKey(pubkeyBase58).toBytes();
  return verify(msgBytes, sigBytes, pkBytes);
}

module.exports = { getAddress, getBalance, sendSOL, signMessage, verifySignature, loadKeypair, getConnection };

// ── CLI ───────────────────────────────────────────────────────────────────
if (require.main === module) {
  const [,, cmd, ...args] = process.argv;
  (async () => {
    switch (cmd) {
      case "address":
        console.log(getAddress());
        break;
      case "balance": {
        const addr = args[0] || undefined;
        const sol  = await getBalance(addr);
        console.log(`Balance: ${sol.toFixed(6)} SOL (${addr || getAddress()})`);
        break;
      }
      case "send": {
        const [to, amount] = args;
        if (!to || !amount) { console.error("Usage: wallet.js send <TO> <AMOUNT_SOL>"); process.exit(1); }
        console.log(`Sending ${amount} SOL to ${to}...`);
        const sig = await sendSOL(to, parseFloat(amount));
        console.log(`Confirmed: ${sig}`);
        break;
      }
      default:
        console.log("Commands: address | balance [addr] | send <to> <amount>");
    }
  })().catch(e => { console.error(e.message); process.exit(1); });
}
