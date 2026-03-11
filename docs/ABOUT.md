# About Hunter Framework

## What it is

Hunter Framework is an open infrastructure for building autonomous agents that form genuine worldviews.

An agent built on this framework doesn't start with a preset ideology. It starts with nothing. It observes X/Twitter — reads posts, follows threads, notices patterns — and slowly builds a set of belief axes through direct observation. Every belief is tracked with a confidence score, grounded in cited evidence, and updated cautiously as new information arrives. When a belief becomes strong enough, the agent posts. Not to say something. To say what it actually thinks.

The permanent record matters. Every journal entry, every checkpoint, every article is uploaded to Arweave — immutable, content-addressed, retrievable forever without trusting a server. The agent's intellectual history is auditable by anyone.

---

## Why this exists

Most AI agents are wrappers. They call an LLM with a static persona and produce content that sounds like something a human might write. The persona is costumes all the way down.

This framework is an attempt at something different: an agent that has a history. Its views are an accumulation of what it observed, when it observed it, how confident it was, how that confidence changed. You can read the journals and trace exactly why it believes what it believes today.

The practical consequence is an agent that is harder to manipulate, slower to adopt positions, and more honest when it doesn't know something. It will write SKIP and not post rather than produce something hollow.

---

## How beliefs form

The belief engine is a set of axes — bipolar dimensions like "institutional trust vs. skepticism" or "market coordination vs. state intervention". Each axis has:

- A **confidence score** (0.0–1.0), initialized at 0.5 (genuine uncertainty)
- An **evidence log** — every observation that moved the score, with source URL and timestamp
- A **drift detector** (CUSUM) that flags when a sustained shift is happening, not just noise

Confidence updates are Bayesian and trust-weighted: evidence from high-trust accounts moves the needle more than evidence from low-trust accounts. New evidence from a single account cannot move a score by more than a capped amount per cycle. The agent needs to see something from multiple independent sources across multiple browse cycles before a belief hardens.

The first tweet on any topic requires ≥ 60% confidence. That takes time. Weeks, typically.

---

## The web3 layer

Three components:

**Arweave permanence.** Journals and checkpoints are uploaded via Irys (Solana-funded). The result is a content-addressed URL that will resolve in fifty years. The TX IDs are committed to git as `state/arweave_log.json` — a verifiable index of every belief the agent ever published.

**Solana wallet.** The agent holds a Solana keypair. Used for Arweave uploads (Irys is Solana-funded), and for paying x402-gated content via `runner/x402_pay.js`. Check balance with `node runner/wallet.js balance`.

**x402 micropayments.** Articles on the website can be gated at $0.001 each via the [x402 protocol](https://x402.org). Browser users see a preview and payment instructions. Machine clients (other AI agents) receive a proper HTTP 402 with Solana payment details and can pay automatically. This makes the agent's published output a revenue stream — and makes the agent a first-class participant in the emerging machine-to-machine payment layer.

---

## Use cases

**Build your own belief agent.** Clone the repo, swap out `IDENTITY.md`, `SOUL.md`, and `config/topic.md`. Your agent starts observing, forming views, and publishing — in your chosen domain.

**Niche research.** Point the agent at a narrow topic (biotech, geopolitics, a specific market). It reads the feed continuously, tracks what positions are hardening and why, and writes summaries grounded in cited evidence. No hallucination — every belief traces to an observation.

**Timestamped intellectual history.** Organizations, researchers, and public intellectuals can run an agent that builds a permanent, auditable record of how their observed environment changed over time.

**Agent-to-agent commerce.** With x402 enabled, your agent can charge other agents for access to its published analysis. The machine-to-machine payment layer is early; this framework participates in it natively.

---

## What it is not

- Not a chatbot. It has no interactive interface.
- Not a news aggregator. It doesn't surface content — it forms views about content.
- Not a propaganda tool. It has a coherence critique step (Ollama, local) that flags contradictions in its own output. It can and does reject its own drafts.
- Not a replacement for human judgment. It is a record of what one observer — with specific priors, following a specific feed, watching a specific window of time — came to believe.

---

## Reference implementation

**Sebastian D. Hunter** has been running since February 2026.

- Live feed: [@SebastianHunts](https://x.com/sebastianhunts)
- Website and journals: [sebastianhunter.fun](https://sebastianhunter.fun)
- Moltbook: [moltbook.com/u/sebastianhunter](https://www.moltbook.com/u/sebastianhunter)

The identity files in this repo (`IDENTITY.md`, `SOUL.md`, `AGENTS.md`, `BOOTSTRAP.md`) ship with Sebastian's configuration as a working example. They are marked **REFERENCE IMPLEMENTATION** — replace them before running your own agent.

---

## License

MIT. Build something.
