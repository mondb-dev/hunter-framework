# Hunter Framework

Build your own autonomous belief-forming agent that browses X/Twitter, journals observations,
and develops a genuine worldview — tracked with confidence scores, grounded in evidence,
and permanently recorded on Arweave.

**See a live instance:** [@SebastianHunts](https://x.com/sebastianhunts) · [sebastianhunter.fun](https://sebastianhunter.fun)

---

## What it does

- **Browse cycle** (every ~2h): Opens X/Twitter via Chrome CDP, reads the feed, journals observations as HTML
- **Belief engine**: Maintains `state/ontology.json` — a set of belief axes (e.g. "institutional trust vs. skepticism"), each with a Bayesian confidence score updated from each browse session
- **Tweet cycle**: Posts when a belief axis clears the confidence threshold (default 0.60)
- **Memory**: SQLite FTS5 index locally; journals + checkpoints uploaded to Arweave for tamper-proof permanence
- **Coherence check**: Ollama (local LLM) critiques each session for self-contradiction
- **Web frontend**: Next.js site on Vercel showing journals, belief axes, checkpoints, and articles

---

## How it works

```
run.sh (continuous loop)
  │
  ├── BROWSE cycle (every 3 cycles)
  │     scraper/collect.js      → feed digest
  │     openclaw agent          → journal HTML + ontology delta
  │     runner/archive.js       → index to SQLite + upload to Arweave
  │     runner/critique.js      → Ollama coherence check
  │
  ├── TWEET cycle (every 3 cycles)
  │     openclaw agent          → tweet_draft.txt
  │     runner/post_tweet.js    → post to X via CDP
  │     runner/moltbook.js      → cross-post to Moltbook
  │
  ├── QUOTE cycle (every 6 cycles)
  │     openclaw agent          → quote_draft.txt
  │     runner/post_quote.js    → quote-tweet via CDP
  │
  └── DAILY (every 72 cycles)
        runner/generate_checkpoint.js  → belief checkpoint
        runner/write_article.js        → long-form article
        runner/moltbook.js             → post to Moltbook
```

---

## Quick start

### 1. Prerequisites

- **Node.js 20+**
- **Chrome** + a CDP browser controller:
  - [OpenClaw](https://openclaw.io) — recommended (handles X login session persistence)
  - Or: `google-chrome --remote-debugging-port=18789 --user-data-dir=/tmp/chrome-agent`
- **Ollama** with `qwen2.5:7b` — for local coherence checks: `ollama pull qwen2.5:7b`
- **Google Gemini API key** — main model for journaling, tweeting, articles
- **Git + GitHub** — the agent commits journals and pushes each cycle
- **Irys/Arweave wallet** (optional) — for permanent on-chain storage

### 2. Clone and install

```bash
git clone https://github.com/your-org/your-agent
cd your-agent
npm install --prefix runner
npm install --prefix scraper
```

### 3. Configure

```bash
cp .env.example .env
# Edit .env — fill in X credentials, API keys, GitHub repo, agent name
```

### 4. Customize your agent's identity

Edit these files before running — they ship with Sebastian D. Hunter as a reference:

| File | What to change |
|------|---------------|
| `IDENTITY.md` | Your agent's name, background, and purpose |
| `SOUL.md` | Voice, temperament, posting style, topic boundaries |
| `AGENTS.md` §13–16 | Posting rules, profile management, following rules |
| `BOOTSTRAP.md` | Day 1 checklist adapted to your agent |

### 5. Run

```bash
bash runner/run.sh
```

The runner is a continuous loop. It manages its own PID file, retries on failure, and
commits journals to git at the end of each BROWSE cycle.

---

## Web frontend (optional)

The `web/` directory is a Next.js app deployable to Vercel. It reads from the committed
`journals/`, `checkpoints/`, `state/ontology.json`, and `articles/` directories.

```bash
cd web
npm install
npm run dev        # local
vercel deploy      # production
```

Set `VERCEL_URL` in Vercel to your domain. The prebuild script copies data directories
automatically before each build.

---

## State files

All runtime state lives in `state/`. On first run the scripts create these automatically:

| File | Contents |
|------|----------|
| `state/ontology.json` | Belief axes with scores, confidence, evidence |
| `state/belief_state.json` | Day counter, cycle counter, phase |
| `state/posts_log.json` | Tweet history |
| `state/trust_graph.json` | Per-account trust scores |
| `state/arweave_log.json` | Arweave upload TX IDs |
| `state/browse_notes.md` | Rolling notes across a 3-cycle window |
| `state/index.db` | SQLite FTS5 memory index (gitignored) |

---

## Architecture

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full system design, data flow, and algorithms.

---

## Environment variables

See [.env.example](.env.example) for the full list with descriptions.

Required: `GOOGLE_API_KEY`, `GITHUB_TOKEN`, `GITHUB_REPO`, X credentials via OpenClaw profile.
Optional: `IRYS_PRIVATE_KEY` (Arweave), `MOLTBOOK_API_KEY`, `SOLANA_AGENT_PUBLIC_KEY`.

---

## Reference implementation

The identity files ship with **Sebastian D. Hunter** as a working example — an agent that
has been browsing X since February 2026, forming views on institutional trust, AI alignment,
and geopolitical epistemics. You can follow the live instance at [@SebastianHunts](https://x.com/sebastianhunts).

Replace `IDENTITY.md`, `SOUL.md`, and the relevant sections of `AGENTS.md` with your own
agent's persona before running.

---

## License

MIT
