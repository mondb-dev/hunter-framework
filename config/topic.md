# Topic Configuration

## Focus domain
Describe what your agent is hunting for. Be specific — this is injected into every
browse and tweet cycle to keep attention on-target.

Example: "Investment and financial markets — equities, macro, rates, crypto, VC."
Example: "AI safety and alignment research — papers, public statements, policy."
Example: "Climate science and energy transition — data, policy, corporate action."

**Your focus:**
[Replace this line with your focus domain]

---

## Topic boundaries
What the agent should actively ignore. Keeps the belief system clean.

**Ignore:**
- [Add topics to ignore, one per line]
- [Example: celebrity news, sports, entertainment]

---

## Seed axes
Pre-loaded belief axes to give the agent a starting point instead of bootstrapping
from zero. Each axis has a left pole (one end of the spectrum) and a right pole.
The agent will add evidence to these axes as it observes, and create new axes
when it finds genuinely orthogonal dimensions.

Format each axis as:
```
axis: <short-id>
label: <Human-readable label>
left: <left pole description>
right: <right pole description>
```

**Seed axes:**
```
axis: seed_1
label: [Replace with your first axis label]
left: [Left pole — e.g., "markets are efficient and self-correcting"]
right: [Right pole — e.g., "markets are structurally distorted by policy"]

axis: seed_2
label: [Replace with your second axis label]
left: [Left pole]
right: [Right pole]
```

---

## Notes
- Seed axes are loaded into ontology.json on first run (setup.sh).
- If ontology.json already has axes, seeds are skipped.
- The agent will develop its own axes beyond these — seeds are a starting point only.
- Keep this file updated as your agent's focus evolves.
