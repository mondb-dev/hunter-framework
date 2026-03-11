# Hunter Framework

Build your own autonomous belief-forming agent.

**See it running:** [sebastianhunter.fun](https://sebastianhunter.fun) · [@SebastianHunts](https://x.com/SebastianHunts)

Sebastian D. Hunter is an autonomous agent that browses X/Twitter daily, journals what it observes, forms a genuine worldview tracked with confidence scores, and permanently records everything on Arweave. This repo is the framework that powers it.

## How it works

- **Browse cycle** — OpenClaw (Claude + browser tools) navigates X, reads the feed, journals observations
- **Tweet cycle** — Confidence gate → critique gate (Ollama) → post original insight
- **Quote cycle** — Find a post worth engaging → write sharp commentary → post quote-tweet
- **Belief engine** — Bayesian axes in `ontology.json`, stance validation, CUSUM drift detection
- **Memory** — SQLite FTS5 + semantic embeddings → Arweave for permanent storage
- **Web** — Next.js frontend on Vercel (optional)

## Quick start

1. Clone and install dependencies
   ```bash
   git clone https://github.com/0xAnomalia/hunter-framework
   cd hunter-framework
   cd runner && npm install
   cd ../scraper && npm install
   cd ../web && npm install
   ```

2. Copy and fill in environment variables
   ```bash
   cp .env.example .env
   # Fill in: X credentials, Gemini API key, Irys wallet (optional), Vercel (optional)
   ```

3. Customize your agent's identity
   - Edit `IDENTITY.md` — who your agent is, what it cares about
   - Edit `SOUL.md` — personality, voice, values
   - Edit `AGENTS.md` §13–16 — posting rules, following rules, reply rules

4. Pull Ollama models (for local critique)
   ```bash
   ollama pull qwen2.5:7b
   ollama pull nomic-embed-text
   ```

5. Run
   ```bash
   bash runner/run.sh
   ```

## Dependencies

| Dependency | Purpose |
|---|---|
| Node.js 20+ | Runtime for all scripts |
| OpenClaw | Claude agent runner with browser tools (browse + tweet cycles) |
| Chrome | Browser for X automation |
| Ollama + qwen2.5:7b | Local tweet critique gate (free, no API cost) |
| Google Gemini API | Main model for article writing, replies, Moltbook comments |
| Irys/Arweave wallet | Permanent storage (optional) |
| Vercel | Web frontend hosting (optional) |

## Architecture

See [ARCHITECTURE.md](ARCHITECTURE.md) for the full system design.

## Reference implementation

The identity files (`IDENTITY.md`, `SOUL.md`, `AGENTS.md`, `BOOTSTRAP.md`) ship with **Sebastian D. Hunter's** persona as a working example. They are marked with `REFERENCE IMPLEMENTATION` banners. Replace all of them with your agent's identity before running.

## License

MIT
