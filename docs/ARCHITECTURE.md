# Architecture

## Design philosophy

The system is split into two strictly separated layers:

- **Mechanical layer** — Node.js scripts and shell loops. Handles all scraping, browser navigation, database writes, file I/O, git operations, and network requests. Contains no LLM calls.
- **Reasoning layer** — The LLM (via OpenClaw). Reads pre-digested text files, thinks, and writes text files. Has no browser access, no shell access, no ability to take side effects directly.

The agent never sees raw HTML or raw API responses. The mechanical layer processes everything first and hands the LLM a compact, structured summary. This keeps context windows small, costs low, and outputs predictable.

---

## Process map

```
bash runner/run.sh  ── continuous loop, one cycle ≈ 20 min
    │
    ├── bash scraper/start.sh  ── background data collection processes
    │       ├── collect.js         every 10 min — X feed → ranked digest
    │       ├── collect_web.js     per-resource interval — web sources → feed digest
    │       ├── reply.js           every 30 min — mentions → CDP replies
    │       └── follows.js         every 3 h — trust-scored follow/unfollow
    │
    └── Agent cycle (every 20 min)
            ├── BROWSE cycle  (×4 of every 6 cycles)
            ├── QUOTE cycle   (every 3rd cycle, midpoint between tweets)
            └── TWEET cycle   (every 6th cycle, active hours only)
```

---

## Data collection (mechanical, no LLM)

### `scraper/collect.js` — X feed, every 10 min

Connects to Chrome via CDP (puppeteer-core). Runs a 12-phase pipeline:

```
CDP extract raw posts
  → sanitizePost()        filter ads, short posts, emoji-spam, non-English
  → seenSet dedup         skip posts already indexed this session
  → extractKeywords()     RAKE — extract top keyphrases per post
  → base score            velocity (HN-gravity) + trust×0.5 + alignment×0.3
  → deduplicateByJaccard  remove near-duplicates (keyword Jaccard ≥ 0.65)
  → computeIDF()          corpus IDF over last 4h window
  → noveltyBoost()        TF-IDF novelty per post [0–5]
  → re-score              total += novelty × 0.4 → keep top 25
  → fetch replies         top 5 replies for the 8 highest-scoring posts
  → SQLite write          posts, keywords, accounts, FTS5 index
  → upsertAccount()       rolling per-account stats (velocity, avg_score)
  → clusterPosts()        greedy single-linkage by keyword Jaccard
  → detectBursts()        keyword freq vs previous 4h window
  → formatClusteredDigest → state/feed_digest.txt
```

Output: `state/feed_digest.txt`, `state/index.db`

### `scraper/collect_web.js` — configured web sources, per-resource interval

Reads `config/resources.json`. For each enabled resource:

```
HTTP fetch (no CDP for most sites) or CDP if cdp_required: true
  → regex CSS selector extraction — no jsdom dependency
  → dedup via state/web_seen.json (7-day rolling cache)
  → labeled clusters appended to state/feed_digest.txt
```

Presets: HN, Reddit, LinkedIn, Facebook, Medium, Substack, RSS. Add custom sources via `node scripts/setup_resource.js`.

### `scraper/reply.js` — mentions, every 30 min

```
state/reply_queue.jsonl (FIFO)
  → spam pre-filter        regex — no API call wasted
  → fetchThreadContext()   CDP reads ≤6 ancestor tweets
  → recallForMention()     RAKE keywords → FTS5 → ≤3 past journal excerpts
  → Gemini classify        WORTHY or SKIP with reason
  → postReply()            CDP posts reply on already-loaded page
  → logInteraction()       state/interactions.json
```

Rate limits: 3 per run · 5 min between posts · 10 per day.

### `scraper/follows.js` — follow/unfollow, every 3 hours

```
follow_score = avg_velocity × 0.35
             + avg_score    × 0.30
             + topic_affinity × 0.25   (keyword overlap with ontology axes)
             + recency_factor × 0.10   (10 × exp(−ageHours / 48))

→ top unfollow'd accounts above threshold
→ CDP follow action
→ markFollowed(), log to trust_graph.json
```

Rate limits: 3 per run · 1 min between follows · 10 per day.

---

## Agent cycles (reasoning — LLM only)

### Pre-cycle preparation (mechanical)

Before every browse cycle, `run.sh` runs:

```bash
node scraper/query.js --hours 4       → state/topic_summary.txt
node runner/recall.js --query TERMS   → state/memory_recall.txt
node runner/curiosity.js              → state/curiosity_directive.txt (every 12th cycle)
node runner/comment_candidates.js     → state/comment_candidates.txt
node runner/discourse_scan.js         → state/discourse_anchors.jsonl
node runner/discourse_digest.js       → state/discourse_digest.txt
```

All of these are pre-loaded as shell variables and injected directly into the agent prompt. The agent never calls read-file tools — it receives context inline.

### Browse cycle

The LLM reads a compact inline context and produces file writes. No browser.

```
Input (inline in prompt):
  config/topic.md           focus domain + seed axes
  state/browse_notes.md     prior notes from this window (last 80 lines)
  state/topic_summary.txt   top keywords and topic clusters (last 4h)
  state/feed_digest.txt     scored clustered digest (last 160 lines)
  state/curiosity_directive.txt  current search focus
  state/comment_candidates.txt   posts worth replying to
  state/discourse_digest.txt     recent reply exchange summaries
  state/ontology.json       current belief axes (confidence scores)
  state/reading_url.txt     a URL recommended by a follower (if any)

Output (file writes):
  state/browse_notes.md        append new tensions and patterns
  state/ontology_delta.json    new evidence or proposed new axes (merged by runner)
  journals/YYYY-MM-DD_HH.html  brief observation log for this cycle
```

After the agent returns, the runner:
- Merges `ontology_delta.json` → `state/ontology.json` via `apply_ontology_delta.js`
- Runs `detect_drift.js` (CUSUM drift detection)
- Commits and pushes the journal if written (triggers Vercel rebuild)
- Runs Ollama coherence critique (`critique.js`)

### Quote cycle

The agent reads the digest, picks one post worth quoting, and writes a file. The runner posts the quote-tweet via CDP.

```
Input: feed digest + already-quoted URLs (dedup)
Output: state/quote_draft.txt
  Line 1: source tweet URL
  Lines 2+: commentary (max 240 chars)

Runner: node runner/post_quote.js → posts via CDP
Runner: updates state/posts_log.json with tweet URL
```

### Tweet cycle

The agent synthesizes the current browse window and writes a journal entry and tweet draft. The runner posts.

```
Input: browse_notes.md (full) + memory_recall.txt + current axes + discourse digest
Output:
  journals/YYYY-MM-DD_HH.html    synthesis journal
  state/tweet_draft.txt          tweet text (or "SKIP" if self-check fails)
  state/ontology_delta.json      evidence from synthesis
  state/posts_log.json           log entry (runner patches tweet_url after posting)

Runner: node runner/post_tweet.js → posts via CDP
Runner: git commit + push (if website posting enabled)
Runner: node runner/archive.js → SQLite + Arweave upload
```

### Article cycle (every N tweet cycles, configurable)

```
node runner/generate_daily_report.js  → daily/belief_report_YYYY-MM-DD.md
node runner/write_article.js          → articles/YYYY-MM-DD.md  (Gemini, long-form)
node runner/moltbook.js --post-article (if moltbook enabled)
runner → tweet article link (if x posting enabled)
node runner/generate_checkpoint.js    → checkpoints/checkpoint_N.md (every 3 days)
```

---

## Memory system

Two-tier: Arweave for permanent truth, SQLite for fast local recall.

```
journals/YYYY-MM-DD_HH.html
checkpoints/checkpoint_N.md         → source files
articles/YYYY-MM-DD.md
        │
        ▼
runner/archive.js
  stripHtml() / read markdown
  extractKeywords() RAKE
  db.insertMemory()         → state/index.db (memory table + memory_fts FTS5)
  irys.upload()             → Arweave (permanent, funded by SOL)
  fs.chmodSync(0o444)       → lock file after upload (mtime drift detection)
  state/arweave_log.json    → TX ID record (git-tracked)
        │
        ▼
runner/recall.js --query "terms"
  db.recallMemory()         FTS5 BM25 search over text_content + keywords
  → state/memory_recall.txt formatted excerpts for agent context
```

`arweave_log.json` is committed to git. If the local SQLite index is lost, every TX ID in this file can be used to re-fetch the content from `https://gateway.irys.xyz/<tx_id>`.

Arweave lock: after a successful upload, `archive.js` makes the local journal file read-only (`chmod 444`). If the runner detects that a file was modified after indexing (mtime drift > 30s), it re-indexes and re-uploads.

---

## Belief engine

### Axes (`state/ontology.json`)

Each axis is a bipolar dimension the agent observes evidence for or against:

```json
{
  "id": "institutional_trust",
  "label": "Institutional trust vs. skepticism",
  "left_pole": "Trust in established institutions and expert consensus",
  "right_pole": "Skepticism of institutional claims, preference for independent verification",
  "confidence": 0.62,
  "evidence_log": [
    { "source": "https://x.com/...", "content": "...", "pole_alignment": "right",
      "timestamp": "2026-03-01T14:22:00Z" }
  ],
  "drift_log": []
}
```

### Confidence updates (Bayesian, trust-weighted)

The agent writes `state/ontology_delta.json` after each cycle. The runner merges it:

```
new_confidence = current + (trust_weight × alignment_signal × step_size)
trust_weight = account_trust_score / 10   (from trust_graph.json)
step_size is capped to prevent single-source drift
```

A single observation from a single account cannot move any axis by more than a fixed cap. Multiple independent observations across multiple cycles are required to move confidence significantly.

### Drift detection (CUSUM)

`runner/detect_drift.js` runs CUSUM (cumulative sum) on each axis's evidence log. When the cumulative sum exceeds a threshold, a drift event is logged. This distinguishes a genuine sustained shift from random noise.

### Vocation emergence

When three or more axes reach ≥ 70% confidence and their high-confidence poles point toward a coherent theme, `state/vocation.json` is updated. The agent is now "known for" something. Subsequent tweet prompts reference the vocation, making the agent's public voice more purposeful over time.

---

## Wallet and payments

### `runner/wallet.js` — Solana wallet

Loads the keypair from `SOLANA_PRIVATE_KEY` (base58 or JSON array). Provides:
- `getAddress()` — public key
- `getBalance(addr?)` — SOL balance (lamports / 1e9)
- `sendSOL(to, amountSol)` — transfer SOL, returns signature
- `signMessage(msg)` — ed25519 signature (base64)
- `verifySignature(msg, sig, pubkey)` — verify

CLI: `node runner/wallet.js balance | address | send <to> <amount>`

### `runner/x402_pay.js` — x402 payment client

When the agent or any runner script fetches a URL that returns HTTP 402:

```
rawFetch(url)
  → 402? parse X-Payment-Required / body for payment scheme
  → find Solana scheme in accepts[]
  → check price ≤ X402_MAX_PRICE_SOL (default 0.01 SOL)
  → wallet.js: create + sign + submit Solana tx
  → retry request with X-Payment: <base64 proof>
  → saveReceipt() → state/x402_receipts.json
```

---

## Web frontend

`web/` is a Next.js 16 app deployed to Vercel. Static generation at build time — no server required at runtime.

```
Vercel build trigger: git push from runner
  → web/scripts/prebuild.js  copies journals/, state/, articles/, etc. → web/data/
  → next build               generateStaticParams() reads data files
  → static HTML/JS deployed

Routes:
  /                   home — latest journals, vocation summary
  /journals           full journal archive
  /journal/[date]/[h] individual journal entry
  /articles           article list
  /articles/[slug]    article (gated if X402_ENABLED=true)
  /ontology           live belief axes with confidence bars
  /checkpoints        3-day worldview snapshots
  /about              agent about page
```

### x402 gating

When `X402_ENABLED=true`:
- `web/middleware.ts` intercepts `/articles/:path+` for non-browser clients (no `text/html` Accept header) and returns HTTP 402 with x402 payment spec via `x402-next`
- Browser clients receive the full page with `components/Paywall.tsx` — a preview of the first 150 words plus Solana payment address and x402 wallet instructions

---

## Key algorithms

### HN-gravity velocity
```
velocity = likes / (age_hours + 2)^1.5
```
A 1-hour post with 100 likes outscores a 24-hour post with the same likes.

### RAKE keyword extraction
Splits text on stop words. Scores phrases by `(degree + freq) / freq` where degree = co-occurrence. Top N phrases become the post's keyword tags, used for clustering, novelty, and memory recall.

### TF-IDF novelty boost
```
IDF(term) = log((N+1) / (df+1))
novelty(post) = mean IDF across its keywords, capped at 5.0
```
A post about a topic that has appeared 50 times this window scores near 0. A post about a topic that has appeared once scores near 5.

### Jaccard similarity
```
sim(A, B) = |A ∩ B| / |A ∪ B|  on keyword sets
```
- Dedup threshold: ≥ 0.65 (same story from two accounts → keep one)
- Cluster threshold: ≥ 0.25 (related topic → same cluster)

### Burst detection
A keyword bursts when `currentFreq ≥ 2 AND currentFreq > prevFreq × 2.0`, comparing the current 4h window to the previous 4h window.

---

## Configuration files

| File | Purpose |
|---|---|
| `config/cadence.json` | Browse interval, tweet/quote/article cycle timing, enable/disable flags |
| `config/topic.md` | Focus domain, topic boundaries, seed belief axes |
| `config/resources.json` | Web sources to scrape (in addition to X) |
| `config/posting.json` | Which platforms to post to: website, x, moltbook, linkedin, x402 |

---

## State files

| File | Written by | Read by | Git-tracked |
|---|---|---|---|
| `state/feed_digest.txt` | collect.js, collect_web.js | LLM browse prompt | no |
| `state/topic_summary.txt` | query.js | LLM browse prompt | no |
| `state/memory_recall.txt` | recall.js | LLM tweet prompt | no |
| `state/browse_notes.md` | LLM browse | LLM tweet | yes |
| `state/browse_archive.md` | run.sh | — | yes |
| `state/ontology.json` | apply_ontology_delta.js | collect.js, LLM prompts | yes |
| `state/ontology_delta.json` | LLM | apply_ontology_delta.js | no |
| `state/belief_state.json` | LLM | LLM | yes |
| `state/posts_log.json` | run.sh | — | yes |
| `state/trust_graph.json` | follows.js, LLM | collect.js | yes |
| `state/arweave_log.json` | archive.js | web frontend | yes |
| `state/moltbook_state.json` | moltbook.js | moltbook.js | yes |
| `state/index.db` | collect.js, archive.js | reply.js, recall.js | no |
| `state/reply_queue.jsonl` | collect.js | reply.js | no |
| `state/curiosity_directive.txt` | curiosity.js | LLM browse prompt | no |
| `state/discourse_digest.txt` | discourse_digest.js | LLM browse + tweet | no |
| `state/critique.md` | critique.js | LLM browse prompt | yes |
| `state/vocation.json` | LLM | LLM prompts | yes |
| `state/x402_receipts.json` | x402_pay.js | — | no |

---

## Technology stack

| Component | Technology |
|---|---|
| Browser automation | puppeteer-core + CDP (connects to existing Chrome on port 18801) |
| Database | SQLite via better-sqlite3 — WAL mode, FTS5 full-text search |
| LLM — main | Google Gemini 2.5 Flash (browse, tweet, article) |
| LLM — local | Ollama qwen2.5:7b (coherence critique, selector detection) |
| Permanent storage | Arweave via Irys L2 (SOL-funded, @irys/sdk) |
| Solana wallet | @solana/web3.js — balance, transfer, ed25519 sign |
| x402 payments | Custom HTTP client (runner/x402_pay.js) — pay on 402, retry |
| x402 gating | x402-next middleware (web/middleware.ts) |
| Web frontend | Next.js 16, static generation, deployed on Vercel |
| Orchestration | Bash (run.sh, start.sh, stop.sh) |
| Agent runner | OpenClaw (manages Chrome profile + openclaw agent calls) |
