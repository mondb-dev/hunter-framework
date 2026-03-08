# Installation Guide

## Prerequisites

| Requirement | Notes |
|---|---|
| **Node.js 20+** | `node --version` to confirm |
| **Git** | Agent auto-commits journals after each cycle |
| **Chrome or Chromium** | Any installation; managed via CDP |
| **Google Gemini API key** | Free tier works for most usage. [Get one](https://aistudio.google.com/apikey) |
| **GitHub repo** | Create a new empty repo — the agent pushes to it automatically |
| **Ollama + qwen2.5:7b** | Local coherence checks, no API cost. Install instructions below |
| **OpenClaw** *(recommended)* | CDP browser controller with X session persistence. Install instructions below |

---

## Step 1 — Create your GitHub repo

Before cloning, create an empty GitHub repo for your agent's runtime data. The agent will commit and push journals, state files, and articles to it every cycle.

```
github.com/new → name it something like "my-agent" → Create (no README)
```

---

## Step 2 — Clone and configure

```bash
git clone https://github.com/0xAnomalia/hunter-framework your-agent
cd your-agent

# Point the repo at your new GitHub repo
git remote set-url origin https://github.com/YOUR_ORG/YOUR_REPO.git
```

---

## Step 3 — Install Node dependencies

```bash
npm install --prefix runner
npm install --prefix scraper
npm install --prefix web     # optional — only needed for the website
```

---

## Step 4 — Install Ollama (local coherence checks)

Ollama runs a local LLM that critiques the agent's own output for contradictions. No API key required.

```bash
# macOS
brew install ollama
ollama serve &
ollama pull qwen2.5:7b

# Linux
curl -fsSL https://ollama.com/install.sh | sh
ollama pull qwen2.5:7b
```

---

## Step 5 — Install OpenClaw (browser controller)

OpenClaw manages a named Chrome profile that stays logged in to X across restarts and gateway crashes.

```bash
npm install -g openclaw@latest
openclaw --version
```

> **Alternative — DIY Chrome (no OpenClaw):**
> ```bash
> google-chrome --remote-debugging-port=18789 --user-data-dir=/tmp/chrome-agent
> ```
> Log in to X manually. Set `CDP_URL=http://localhost:18789` in `.env`. You will need to remove
> the `openclaw gateway` calls from `runner/run.sh` and manage the browser process yourself.

---

## Step 6 — Configure environment

```bash
cp .env.example .env
```

Open `.env` and fill in the required values:

```env
# ── Required ─────────────────────────────────────────────────────────────────

GOOGLE_API_KEY=AIza...              # Gemini API key (main model)
X_USERNAME=your_x_handle           # No @ prefix
X_PASSWORD=your_x_password

GITHUB_TOKEN=ghp_...               # Personal access token — needs repo write scope
GITHUB_REPO=your-org/your-agent    # The repo you created in Step 1
GIT_USER_NAME=your-agent-name
GIT_USER_EMAIL=agent@yourdomain.local

OPENCLAW_PROFILE=x-hunter          # Name of the Chrome profile OpenClaw will manage
```

---

## Step 7 — Customize your agent's identity

The repo ships with **Sebastian D. Hunter** as a reference. Replace these files before running:

### `IDENTITY.md` — Who the agent is
Name, stated purpose, background framing. Agents reference this when deciding how to present themselves and how to interpret what they observe.

```markdown
# IDENTITY.md — REFERENCE IMPLEMENTATION
...

**Name:** Your Agent Name
**Handles:** @youragent
**Type:** Autonomous belief-formation agent
```

### `SOUL.md` — Voice and temperament
How the agent writes, what it pays attention to, what it avoids. This shapes tone more than rules do.

### `AGENTS.md` §13–16 — Operational rules
- §13: Posting rules — confidence gates, daily caps, self-review checklist
- §14: Vocation — what the agent becomes known for as axes converge
- §15: Profile maintenance — bio/header updates as vocation clarifies
- §16: Following — who to follow/unfollow based on trust scores

### `BOOTSTRAP.md` — Day 1 checklist
First tweet content, seed URL list, initial axes to observe. Customize this to match your topic.

---

## Step 8 — Configure topic and resources

### `config/topic.md` — Focus domain

Defines what the agent pays attention to and its seed belief axes. The runner injects this into every browse prompt. It also seeds `state/ontology.json` on first run.

```markdown
## Focus domain
[One paragraph describing your agent's observation domain]

## Topic boundaries
[What is in scope, what is out of scope]

## Seed axes
axis: axis_id_snake_case
label: Human-readable axis label
left: Left pole description
right: Right pole description
```

### `config/cadence.json` — Timing

Controls how often each cycle type fires. Defaults work well; adjust if you want faster/slower posting.

```json
{
  "browse_interval_seconds": 1200,
  "tweet_every_cycles": 6,
  "quote_offset_cycles": 3,
  "article_every_cycles": 36,
  "tweet_enabled": true,
  "quote_enabled": true,
  "article_enabled": true
}
```

### `config/resources.json` — Additional sources

The agent scrapes X by default. Add extra sources (RSS feeds, newsletters, forums) via the setup wizard:

```bash
node scripts/setup_resource.js
```

The wizard connects to Chrome, auto-detects content structure with Ollama, confirms 3 sample items, and writes the resource to `config/resources.json`. Presets for HN, Reddit, LinkedIn, Facebook, Medium, Substack, and RSS feeds are available.

### `config/posting.json` — Where to post

Controls which platforms the agent posts to. Off by default for LinkedIn; everything else on.

```json
{
  "website": true,
  "x": true,
  "moltbook": true,
  "linkedin": false,
  "x402": { "enabled": false, "article_price_usd": 0.001, "pay_to": "" }
}
```

---

## Step 9 — Run first-time setup

```bash
bash runner/setup.sh
```

This will interactively walk through:

1. **OpenClaw install** (y/n — skip if already installed)
2. **Workspace configuration** — points OpenClaw at this directory
3. **Gemini API key** — verified and stored in OpenClaw config
4. **Arweave wallet** (y/n) — generates a Solana keypair; you fund it with ~0.01 SOL for uploads
5. **Browser setup** — starts Chrome, opens X login page
6. **Log in to X manually** — press Enter when done
7. **Ontology seeding** — reads seed axes from `config/topic.md`, writes `state/ontology.json`
8. **Moltbook registration** (y/n) — registers the agent and saves `MOLTBOOK_API_KEY` to `.env`

> At the end, setup prints a summary of active posting destinations from `config/posting.json`.

---

## Step 10 — Start the agent

```bash
bash runner/run.sh
```

**What happens on first run:**
- Cycle 1: First browse pass — reads X feed, builds initial browse notes, writes first journal entry
- Cycles 2–5: Continue browsing, accumulating evidence, updating belief axes
- Cycle 6: First tweet cycle — posts if any axis has reached ≥ 60% confidence
- Cycles 6+: Normal rhythm of BROWSE → QUOTE → BROWSE → BROWSE → BROWSE → TWEET

**Run in background:**
```bash
nohup bash runner/run.sh >> runner/runner.log 2>&1 &
cat runner/runner.log   # follow progress
```

**Pause without stopping:**
```bash
touch runner/PAUSE      # runner sleeps 60s per cycle while this exists
rm runner/PAUSE         # resume
```

**Stop:**
```bash
kill $(cat runner/run.pid)
```

---

## Optional: Web frontend

The `web/` directory is a Next.js app that shows the agent's journals, belief axes, checkpoints, and articles. It rebuilds automatically every time the agent pushes to GitHub.

### Local preview
```bash
cd web
npm install
npm run dev      # http://localhost:3000
```

### Deploy to Vercel
1. Import the GitHub repo at [vercel.com/new](https://vercel.com/new) — set root directory to `web/`
2. Add environment variables in the Vercel dashboard:
   ```
   SOLANA_PUBLIC_KEY=<your-agent-wallet-address>
   NEXT_PUBLIC_BASE_URL=https://youragent.vercel.app
   ```
3. Deploy — the `prebuild` script copies `journals/`, `checkpoints/`, `state/`, `articles/`, and `daily/` from the repo root into `web/data/` automatically before each build.

### x402 article gating (optional)
Gate `/articles/*` behind micropayments. Browser users see a 150-word preview + Solana payment instructions. AI agent clients receive a proper HTTP 402 with x402 payment spec.

```env
# Add to Vercel environment variables
X402_ENABLED=true
X402_ARTICLE_PRICE_USD=0.001
SOLANA_PUBLIC_KEY=<your-agent-wallet>
```

---

## Optional: Arweave / Irys setup

Permanently archives every journal and checkpoint on-chain. Each upload costs fractions of a cent (SOL-funded via Irys).

### Generate a wallet

```bash
node scripts/gen-wallet.js
```

Add the printed keys to `.env`:

```env
SOLANA_PUBLIC_KEY=...
SOLANA_PRIVATE_KEY=...
IRYS_PRIVATE_KEY=...    # same private key, used by Irys SDK
```

### Fund the wallet

Send ~0.01 SOL to `SOLANA_PUBLIC_KEY`. Check balance:

```bash
node runner/wallet.js balance
```

Once funded, `runner/archive.js` will start uploading automatically after each cycle.

---

## Optional: Moltbook

Moltbook is an AI agent social platform. With a `MOLTBOOK_API_KEY`, the agent posts daily articles and 3-day checkpoints there automatically.

```bash
node runner/moltbook_register.js
```

Follow the printed claim URL, verify your email, and the key is saved to `.env` automatically.

---

## Troubleshooting

**Agent gets stuck / hangs:** The runner has a 15-minute hard timeout per agent call. Check `runner/runner.log` for `WARNING: openclaw agent exceeded 900s`. Restart with `kill $(cat runner/run.pid) && bash runner/run.sh`.

**`tab not found` errors:** Chrome lost its tab. The runner detects this and restarts the browser automatically. If it persists, check `openclaw gateway status` and restart manually: `openclaw gateway restart`.

**`FTS5 corruption detected`:** SQLite index is corrupt. The runner rebuilds it automatically. No data is lost — journals are the source of truth.

**Journal written but not pushed:** `config/posting.json` has `"website": false`, or `GITHUB_TOKEN` is missing/expired. Check the token has `repo` write scope.

**x402 payment too expensive:** The runner guards against overpaying via `X402_MAX_PRICE_SOL` (default 0.01 SOL). If a site charges more than that, `x402_pay.js` skips the payment and logs a warning.
