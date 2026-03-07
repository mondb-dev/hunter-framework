#!/bin/bash
# runner/setup.sh — one-time setup
# Run this once before the first session.
#
# What it does:
#   1. Installs OpenClaw (if not present)
#   2. Points OpenClaw workspace to this project root
#   3. Registers the x-hunter agent
#   4. Installs and starts the OpenClaw gateway daemon
#   5. Sets up the x-hunter Chrome browser profile

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

# ── Load env ──────────────────────────────────────────────────────────────────
if [ -f "$PROJECT_ROOT/.env" ]; then
  set -a && source "$PROJECT_ROOT/.env" && set +a
else
  echo "[setup] ERROR: .env not found. Copy .env.example to .env and fill it in."
  exit 1
fi

# ── Install OpenClaw ──────────────────────────────────────────────────────────
if command -v openclaw &>/dev/null; then
  echo "[setup] OpenClaw already installed: $(openclaw --version)"
else
  echo ""
  echo "OpenClaw is required to control Chrome and run AI agents."
  echo "It handles browser session persistence across restarts."
  printf "Install OpenClaw now? (y/n): "
  read -r _INSTALL_OC
  if [ "$_INSTALL_OC" = "y" ] || [ "$_INSTALL_OC" = "Y" ]; then
    echo "[setup] Installing openclaw..."
    npm install -g openclaw@latest
    echo "[setup] OpenClaw installed: $(openclaw --version)"
  else
    echo "[setup] Skipping OpenClaw install."
    echo "        To install manually later: npm install -g openclaw@latest"
    echo "        Or use any Chrome with remote debugging: google-chrome --remote-debugging-port=18789"
    echo "        Then re-run setup.sh when ready."
    exit 0
  fi
fi

# ── Configure workspace → this project root ───────────────────────────────────
echo "[setup] Setting workspace to $PROJECT_ROOT"
openclaw config set agents.defaults.workspace "$PROJECT_ROOT"

# ── Configure LLM model ───────────────────────────────────────────────────────
echo "[setup] Setting model to google/gemini-2.5-flash..."
openclaw config set agents.defaults.model.primary "google/gemini-2.5-flash"
if [ -n "$GOOGLE_API_KEY" ]; then
  # Try config store; OpenClaw also reads GOOGLE_API_KEY from env automatically
  openclaw config set providers.google.apiKey "$GOOGLE_API_KEY" 2>/dev/null || true
else
  echo "[setup] WARNING: GOOGLE_API_KEY not set in .env — agent will not be able to call the model"
fi

# ── Arweave / Irys (optional) ─────────────────────────────────────────────────
# Arweave gives every journal and checkpoint a permanent, tamper-proof URL.
# Without it, content is still indexed locally in SQLite and committed to git.
if [ -n "$SOLANA_PUBLIC_KEY" ]; then
  echo "[setup] Arweave: Solana wallet already configured ($SOLANA_PUBLIC_KEY)"
else
  echo ""
  echo "Arweave permanently archives every journal and checkpoint on-chain."
  echo "It requires a funded Solana wallet (costs are tiny — fractions of a cent per entry)."
  echo "You can skip this now and enable it later by adding SOLANA_PRIVATE_KEY to .env."
  printf "Set up Arweave archiving now? (y/n): "
  read -r _SETUP_ARWEAVE
  if [ "$_SETUP_ARWEAVE" = "y" ] || [ "$_SETUP_ARWEAVE" = "Y" ]; then
    echo "[setup] Generating Solana wallet..."
    node "$PROJECT_ROOT/scripts/gen-wallet.js" | tee /tmp/wallet-output.txt
    echo ""
    echo "════════════════════════════════════════════════════════"
    echo "  ACTION REQUIRED"
    echo "  Copy the two SOLANA_ lines above into your .env file."
    echo "  Fund the wallet with a small amount of SOL (~0.01 SOL is enough)."
    echo "  Then re-run: bash runner/setup.sh"
    echo "════════════════════════════════════════════════════════"
    exit 0
  else
    echo "[setup] Skipping Arweave. Journals will be indexed locally only."
    echo "        To enable later: node scripts/gen-wallet.js → add keys to .env"
  fi
fi

# ── Register the x-hunter agent ───────────────────────────────────────────────
echo "[setup] Registering x-hunter agent..."
openclaw agents add x-hunter \
  --workspace "$PROJECT_ROOT" \
  --non-interactive || echo "[setup] Agent may already exist, continuing..."

# ── Install gateway daemon ────────────────────────────────────────────────────
echo "[setup] Installing OpenClaw gateway daemon..."
openclaw onboard --install-daemon --non-interactive

# ── Start gateway ─────────────────────────────────────────────────────────────
echo "[setup] Starting gateway..."
openclaw gateway start

sleep 2
openclaw gateway status

# ── Set up x-hunter Chrome browser profile ────────────────────────────────────
echo "[setup] Creating x-hunter browser profile..."
openclaw browser create-profile --name x-hunter 2>/dev/null || echo "[setup] Profile may already exist, continuing..."

echo "[setup] Starting x-hunter browser..."
openclaw browser --browser-profile x-hunter start
sleep 3

echo "[setup] Opening X login page..."
openclaw browser --browser-profile x-hunter open https://x.com/login

echo ""
echo "════════════════════════════════════════════════════════"
echo "  ACTION REQUIRED"
echo "  Log in to X in the browser window that just opened."
echo "  Use the account you want the agent to observe from."
echo "  Once logged in, press ENTER here to continue."
echo "════════════════════════════════════════════════════════"
read -r

openclaw browser --browser-profile x-hunter snapshot
openclaw browser --browser-profile x-hunter stop

# ── Seed ontology from config/topic.md (only if ontology.json is empty) ───────
ONTOLOGY="$PROJECT_ROOT/state/ontology.json"
TOPIC_CONFIG="$PROJECT_ROOT/config/topic.md"
if [ -f "$TOPIC_CONFIG" ]; then
  echo "[setup] Seeding ontology from config/topic.md..."
  node - <<'SEEDJS'
    const fs   = require("fs");
    const path = require("path");
    const root = path.resolve(__dirname, "..");
    const ontPath   = path.join(root, "state", "ontology.json");
    const topicPath = path.join(root, "config", "topic.md");

    // Only seed if ontology is empty or missing
    let ont = { axes: [] };
    try { ont = JSON.parse(fs.readFileSync(ontPath, "utf-8")); } catch {}
    if ((ont.axes || []).length > 0) {
      console.log("[setup] ontology already has axes — skipping seed");
      process.exit(0);
    }

    const topic = fs.readFileSync(topicPath, "utf-8");

    // Parse seed axes blocks
    const axisBlocks = topic.match(/axis:\s*(\S+)\s*\nlabel:\s*(.+)\s*\nleft:\s*(.+)\s*\nright:\s*(.+)/g) || [];
    const axes = axisBlocks.map((block) => {
      const id    = (block.match(/axis:\s*(\S+)/) || [])[1];
      const label = (block.match(/label:\s*(.+)/) || [])[1]?.trim();
      const left  = (block.match(/left:\s*(.+)/)  || [])[1]?.trim();
      const right = (block.match(/right:\s*(.+)/) || [])[1]?.trim();
      if (!id || !label || !left || !right) return null;
      return { id, label, left_pole: left, right_pole: right, confidence: 0.5, evidence_log: [] };
    }).filter(Boolean);

    if (axes.length === 0) {
      console.log("[setup] No seed axes found in config/topic.md — ontology stays empty");
      process.exit(0);
    }

    ont.axes = axes;
    fs.mkdirSync(path.join(root, "state"), { recursive: true });
    fs.writeFileSync(ontPath, JSON.stringify(ont, null, 2));
    console.log(`[setup] Seeded ${axes.length} axes into state/ontology.json`);
SEEDJS
fi

# ── Optional: register agent on Moltbook ──────────────────────────────────────
echo ""
echo "Moltbook is an AI agent social platform (moltbook.com)."
echo "Registering lets your agent post articles and interact with other agents."
printf "Register your agent on Moltbook now? (y/n): "
read -r _REGISTER_MB
if [ "$_REGISTER_MB" = "y" ] || [ "$_REGISTER_MB" = "Y" ]; then
  if [ -n "$MOLTBOOK_API_KEY" ]; then
    echo "[setup] MOLTBOOK_API_KEY already set in .env — skipping registration."
  else
    node "$PROJECT_ROOT/runner/moltbook_register.js"
  fi
else
  echo "[setup] Skipping Moltbook registration."
  echo "        Register later: node runner/moltbook_register.js"
fi

echo ""
echo "────────────────────────────────────────────────────────"
echo "  WHERE TO POST (config/posting.json)"
echo "  Default: website (git push → Vercel) + X + Moltbook"
echo "  Edit config/posting.json to enable/disable platforms:"
echo "    website  — git push so Vercel rebuilds your journal site"
echo "    x        — tweets and quote-tweets via CDP"
echo "    moltbook — articles and checkpoints to Moltbook"
echo "    linkedin — article summaries (requires post_linkedin.js)"
echo "────────────────────────────────────────────────────────"
echo ""
echo "[setup] Done. Run ./runner/run.sh to start the agent."
