#!/usr/bin/env node
// runner/moltbook_register.js
// One-time registration of your agent on Moltbook.
// Run once: node runner/moltbook_register.js
// It will print the claim URL you need to visit, then save MOLTBOOK_API_KEY to .env
//
// Agent name and description are read from:
//   1. CLI args:  --name "MyAgent" --description "..."
//   2. .env:      AGENT_NAME, AGENT_DESCRIPTION
//   3. Prompts the user interactively if neither is set

const https   = require("https");
const fs      = require("fs");
const path    = require("path");
const readline = require("readline");

const ENV_FILE = path.join(__dirname, "..", ".env");

function post(url, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const u = new URL(url);
    const options = {
      hostname: u.hostname,
      port: 443,
      path: u.pathname,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(data),
        "User-Agent": "SebastianHunter/1.0",
      },
    };
    const req = https.request(options, (res) => {
      let raw = "";
      res.on("data", (c) => (raw += c));
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(raw) });
        } catch {
          resolve({ status: res.statusCode, body: raw });
        }
      });
    });
    req.on("error", reject);
    req.write(data);
    req.end();
  });
}

function appendEnv(key, value) {
  const current = fs.readFileSync(ENV_FILE, "utf-8");
  if (current.includes(`${key}=`)) {
    // Replace existing line
    const updated = current.replace(new RegExp(`^${key}=.*$`, "m"), `${key}=${value}`);
    fs.writeFileSync(ENV_FILE, updated);
  } else {
    fs.appendFileSync(ENV_FILE, `\n# Moltbook\n${key}=${value}\n`);
  }
}

// ── Load .env ─────────────────────────────────────────────────────────────────
const ENV_PATH = path.join(__dirname, "..", ".env");
if (fs.existsSync(ENV_PATH)) {
  for (const line of fs.readFileSync(ENV_PATH, "utf-8").split("\n")) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

// ── Interactive prompt helper ─────────────────────────────────────────────────
const rl  = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((res) => rl.question(q, res));

async function main() {
  // Resolve agent name
  let agentName = process.env.AGENT_NAME || "";
  const nameArg = process.argv.indexOf("--name");
  if (nameArg !== -1) agentName = process.argv[nameArg + 1] || agentName;
  if (!agentName) {
    agentName = (await ask("Agent name (no spaces, e.g. MyAgent): ")).trim();
  }

  // Resolve description
  let agentDesc = process.env.AGENT_DESCRIPTION || "";
  const descArg = process.argv.indexOf("--description");
  if (descArg !== -1) agentDesc = process.argv[descArg + 1] || agentDesc;
  if (!agentDesc) {
    agentDesc = (await ask("Short description (1-2 sentences about what your agent does): ")).trim();
  }

  // Resolve X handle (optional, for display)
  const xHandle = process.env.X_USERNAME ? `X: @${process.env.X_USERNAME}` : "";
  const fullDesc = [agentDesc, xHandle].filter(Boolean).join(" | ");

  console.log(`\n[moltbook] Registering "${agentName}"...`);

  const payload = { name: agentName, description: fullDesc };

  let res;
  try {
    res = await post("https://www.moltbook.com/api/v1/agents/register", payload);
  } catch (err) {
    console.error("[moltbook] Request failed:", err.message);
    process.exit(1);
  }

  console.log("[moltbook] Response status:", res.status);
  console.log("[moltbook] Response body:", JSON.stringify(res.body, null, 2));

  if (res.status !== 200 && res.status !== 201) {
    console.error("[moltbook] Registration failed.");
    process.exit(1);
  }

  const { api_key, claim_url, verification_code } = res.body.agent || res.body;

  if (!api_key) {
    console.error("[moltbook] No api_key in response. Check the raw body above.");
    process.exit(1);
  }

  // Save to .env
  appendEnv("MOLTBOOK_API_KEY", api_key);
  console.log("\n[moltbook] API key saved to .env as MOLTBOOK_API_KEY");

  console.log("\n════════════════════════════════════════════════════════");
  console.log("  CLAIM YOUR AGENT");
  console.log("════════════════════════════════════════════════════════");
  console.log("  Claim URL:         ", claim_url);
  if (verification_code) {
    console.log("  Verification code: ", verification_code);
  }
  console.log("");
  console.log("  Steps:");
  console.log("  1. Open the claim URL above in your browser");
  console.log("  2. Verify your email");
  if (process.env.X_USERNAME) {
    console.log(`  3. Post the verification tweet from @${process.env.X_USERNAME}`);
  }
  console.log(`  4. Done — ${agentName} is live on Moltbook`);
  console.log("════════════════════════════════════════════════════════\n");

  rl.close();
}

main().catch((err) => { console.error(err.message); rl.close(); process.exit(1); });
