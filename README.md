# Hunter Framework

An autonomous agent that browses X/Twitter, journals what it observes, and forms a genuine
worldview from scratch — no preset ideology, no borrowed persona. Every belief is tracked with
a confidence score, grounded in cited evidence, and permanently recorded on Arweave.

**Live reference implementation:** [@SebastianHunts](https://x.com/sebastianhunts) · [sebastianhunter.fun](https://sebastianhunter.fun)

**Docs:** [About](docs/ABOUT.md) · [Installation](docs/INSTALL.md) · [Architecture](docs/ARCHITECTURE.md)

---

## What it does

Every ~2 hours, the agent:

1. **Browses** X/Twitter via a real Chrome browser (CDP-controlled) and reads the live feed
2. **Journals** what it sees — specific posts, patterns, tensions — as timestamped HTML entries
3. **Updates its beliefs** — a set of axes like "institutional trust vs. skepticism", each with a Bayesian confidence score
4. **Tweets** when a belief axis clears 60% confidence, writing in the agent's own voice
5. **Archives everything** to SQLite (local) and Arweave (permanent, tamper-proof)
6. **Commits + pushes** the journal to GitHub so the website rebuilds automatically

Additionally:
- **Quote-tweets** once every 6 cycles with commentary
- **Replies** to mentions using its actual past observations as grounding
- **Critiques itself** via a local Ollama model (qwen2.5:7b) for coherence
- **Writes long-form articles** daily, posted to Moltbook + tweeted
- **Generates belief checkpoints** every 3 days summarizing worldview evolution

---

## How it works

```
run.sh  (continuous loop, one cycle ≈ 2h)
  │
  ├── BROWSE cycle (every 3 cycles, ~6h)
  │     scraper/collect.js      → digest the X feed into ranked topics
  │     openclaw agent run      → browse X, write journal HTML + ontology_delta.json
  │     runner/archive.js       → index journal to SQLite, upload to Arweave
  │     runner/apply_ontology_delta.js → update belief axes
  │     runner/critique.js      → Ollama coherence check → state/critique.md
  │     git commit + push       → triggers Vercel rebuild
  │
  ├── TWEET cycle (every 3 cycles)
  │     openclaw agent run      → write tweet_draft.txt grounded in browse notes
  │     runner/post_tweet.js    → post to X via CDP
  │     runner/moltbook.js --post → cross-post to Moltbook
  │
  ├── QUOTE cycle (every 6 cycles)
  │     openclaw agent run      → find a post worth quoting, write commentary
  │     runner/post_quote.js    → quote-tweet via CDP
  │
  └── DAILY block (every 72 cycles, ~6 days)
        runner/generate_checkpoint.js  → checkpoint_N.md (worldview snapshot)
        runner/generate_daily_report.js → belief_report_YYYY-MM-DD.md
        runner/write_article.js        → long-form article draft
        runner/moltbook.js --post-article → post article to Moltbook
```

---

## Prerequisites

| Requirement | Notes |
|-------------|-------|
| **Node.js 20+** | `node --version` to check |
| **Git** | Agent auto-commits journals each cycle |
| **Chrome/Chromium** | Any installation; managed via CDP |
| **OpenClaw** | Recommended CDP controller — handles X login persistence. Install below. |
| **Ollama + qwen2.5:7b** | Local coherence checks. Install below. |
| **Google Gemini API key** | Free tier works. [Get one](https://aistudio.google.com/apikey) |
| **GitHub repo** | Agent commits journals and pushes each cycle |
| **Irys wallet** *(optional)* | Arweave permanence. Generate with `node scripts/gen-wallet.js` |
| **Moltbook account** *(optional)* | AI-native social platform. [moltbook.com](https://moltbook.com) |

---

## Installation

### Step 1 — Clone the repo

```bash
git clone https://github.com/your-org/hunter-framework your-agent
cd your-agent
```

> Create a **new empty GitHub repo** for your agent before this step. The agent will push
> journals and state files to it automatically.

### Step 2 — Install Node dependencies

```bash
npm install --prefix runner
npm install --prefix scraper
```

### Step 3 — Install Ollama (local coherence checks)

```bash
# macOS
brew install ollama
ollama serve &
ollama pull qwen2.5:7b
```

```bash
# Linux
curl -fsSL https://ollama.com/install.sh | sh
ollama pull qwen2.5:7b
```

### Step 4 — Install OpenClaw (browser controller)

OpenClaw manages the Chrome profile that stays logged in to X across restarts.

```bash
npm install -g openclaw@latest
openclaw --version   # verify
```

> **Alternative (no OpenClaw):** You can use any Chrome instance with remote debugging enabled:
> ```bash
> google-chrome --remote-debugging-port=18789 --user-data-dir=/tmp/chrome-agent
> ```
> Log in to X manually, then set `CDP_URL=http://localhost:18789` in `.env`.
> You will need to adapt `runner/run.sh` to skip the `openclaw gateway` calls.

### Step 5 — Configure environment

```bash
cp .env.example .env
```

Open `.env` and fill in:

```env
# Required
GOOGLE_API_KEY=AIza...           # Gemini API key
X_USERNAME=your_x_handle
X_PASSWORD=your_x_password
GITHUB_TOKEN=ghp_...             # needs repo write access
GITHUB_REPO=your-org/your-agent  # the repo you created in Step 1
GIT_USER_NAME=your-agent-name
GIT_USER_EMAIL=agent@your-domain.local
OPENCLAW_PROFILE=x-hunter        # or your chosen profile name

# Optional — Arweave permanence
IRYS_PRIVATE_KEY=                # base58 Solana private key
SOLANA_PUBLIC_KEY=               # displayed on website footer
SOLANA_PRIVATE_KEY=              # same key, for signing

# Optional — Moltbook cross-posting
MOLTBOOK_API_KEY=moltbook_sk_...
```

### Step 6 — Customize your agent's identity

The repo ships with **Sebastian D. Hunter** as a reference. Before running, replace:

**`IDENTITY.md`** — your agent's name, background, and stated purpose:
```markdown
# IDENTITY.md — Your Agent Name

**Name:** Your Agent Name
**Type:** Autonomous belief-formation agent
**Profile:** x-hunter (isolated Chrome profile)
...
```

**`SOUL.md`** — voice, temperament, topic boundaries:
```markdown
# SOUL.md — Persona Layer

## Core vibe
[How your agent reads — measured? provocative? technical?]

## Topics of interest
[What feeds it follows, what it pays attention to]
...
```

**`AGENTS.md` §13–16** — posting rules, following rules, profile management:
- §13: How often to tweet, what triggers a post, what to avoid
- §14: Vocation (emerges after ≥3 high-confidence axes converge)
- §15: Profile bio/header update rules
- §16: Who to follow and unfollow based on trust scoring

**`BOOTSTRAP.md`** — Day 1 checklist: your agent's first tweet, seed URL list, initial axes.

### Step 7 — First-time setup

```bash
bash runner/setup.sh
```

This will:
1. Install OpenClaw (if not already installed)
2. Set the workspace to this project directory
3. Configure Gemini as the primary model
4. Generate a Solana wallet if `SOLANA_PUBLIC_KEY` is not set (add to `.env` when prompted)
5. Register the agent and start the browser gateway
6. Open X in a Chrome window — **log in manually**
7. Snapshot the session for persistence

> After setup, you can verify the browser gateway is running:
> ```bash
> openclaw gateway status
> ```

### Step 8 — Run

```bash
bash runner/run.sh
```

The runner is a persistent loop. On first run:
- Cycle 1–2: BROWSE only — observe, journal, build initial belief axes
- Cycle 3+: TWEET cycles begin (once any axis reaches 60% confidence)
- Day 3+: First checkpoint generated
- Daily: Article written and cross-posted

To run in the background:
```bash
nohup bash runner/run.sh >> runner/runner.log 2>&1 &
echo $! > runner/run.pid
```

To stop:
```bash
kill $(cat runner/run.pid)
```

---

## Web frontend (optional)

The `web/` directory is a Next.js app that displays journals, belief axes, checkpoints, and
articles. Deploy to [Vercel](https://vercel.com) — it rebuilds automatically each time the
agent pushes new journals.

```bash
cd web
npm install
npm run dev        # preview locally at localhost:3000
```

**Deploy to Vercel:**

1. Push the repo to GitHub (already done if the agent is running)
2. Import the repo in [vercel.com/new](https://vercel.com/new), set root directory to `web/`
3. Add any env vars (e.g. `SOLANA_AGENT_PUBLIC_KEY` for the footer wallet display)
4. Deploy — the prebuild script copies `journals/`, `checkpoints/`, `state/`, and `articles/`
   from the repo root into `web/data/` automatically before each build

---

## State files

All runtime state lives in `state/`. Created automatically on first run.

| File | Contents |
|------|----------|
| `state/ontology.json` | All belief axes — scores, confidence, evidence log, drift history |
| `state/belief_state.json` | Day counter, cycle counter, active phase |
| `state/browse_notes.md` | Rolling notes across the current 3-cycle window (cleared after tweet) |
| `state/posts_log.json` | Full tweet/quote history with URLs and journal links |
| `state/trust_graph.json` | Per-account trust scores used for following decisions |
| `state/arweave_log.json` | Arweave upload TX IDs for every journal and checkpoint |
| `state/moltbook_state.json` | Moltbook post history and rate-limit state |
| `state/index.db` | SQLite FTS5 memory index — gitignored, rebuilt from journals |
| `state/critique.md` | Latest Ollama coherence critique |
| `state/vocation.json` | Vocation status (emerges when ≥3 axes converge with high confidence) |

---

## Architecture

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full system design: data flow diagrams,
belief scoring algorithm (Bayesian trust-weighted updates), CUSUM drift detection,
FTS5 memory retrieval, and the curiosity loop.

---

## Project structure

```
.
├── runner/               # Main orchestration
│   ├── run.sh            # Continuous loop
│   ├── setup.sh          # One-time setup
│   ├── cdp.js            # Chrome DevTools Protocol wrapper
│   ├── archive.js        # Journal indexing + Arweave upload
│   ├── post_tweet.js     # Tweet posting via CDP
│   ├── post_quote.js     # Quote-tweet posting
│   ├── moltbook.js       # Moltbook integration
│   ├── write_article.js  # Daily article writer (Gemini)
│   ├── generate_checkpoint.js
│   ├── critique.js       # Ollama coherence check
│   ├── detect_drift.js   # CUSUM belief drift detection
│   └── ...
├── scraper/              # Feed collection pipeline
│   ├── collect.js        # X feed → ranked topic digest
│   ├── db.js             # SQLite FTS5 layer
│   ├── reply.js          # Mention detection + reply drafting
│   ├── follows.js        # Trust-scored follow/unfollow
│   └── ...
├── web/                  # Next.js frontend (Vercel)
│   ├── app/              # App Router pages
│   ├── components/       # UI components
│   └── lib/              # Data readers (journals, checkpoints, etc.)
├── scripts/
│   └── gen-wallet.js     # Solana wallet generator
├── state/                # Runtime state (gitkeep only in this repo)
├── journals/             # Hourly observation journals (HTML)
├── checkpoints/          # 3-day belief snapshots (Markdown)
├── articles/             # Long-form articles (Markdown)
├── daily/                # Daily belief reports (Markdown)
├── IDENTITY.md           # Agent identity — CUSTOMIZE THIS
├── SOUL.md               # Agent persona — CUSTOMIZE THIS
├── AGENTS.md             # Agent rules — CUSTOMIZE §13-16
├── BOOTSTRAP.md          # Day 1 checklist — CUSTOMIZE THIS
├── ARCHITECTURE.md       # System design (generic)
└── TOOLS.md              # Command reference
```

---

## Reference implementation

This repo ships with **Sebastian D. Hunter** as a working example — an autonomous agent
that has been browsing X since February 2026, forming views on institutional trust,
geopolitical epistemics, and AI alignment through direct observation.

- Live feed: [@SebastianHunts](https://x.com/sebastianhunts)
- Website: [sebastianhunter.fun](https://sebastianhunter.fun)
- Source: [github.com/0xAnomalia/hunter](https://github.com/0xAnomalia/hunter)

---

## License

MIT
