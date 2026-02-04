---
name: polymarket-scanner
version: 0.1.0
description: Read-only Polymarket market scanner (Gamma API). Lists markets by topic/tag, fetches current implied probabilities, computes a simple placeholder "edge" vs a user-supplied fair probability, and emits alert-friendly output.
metadata: {"clawdbot":{"requires":{"bins":["node"]}}}
---

# polymarket-scanner (PAID candidate, read-only)

A minimal, publish-safe scanner for **public Polymarket markets**.

What it does:
- Lists markets (Gamma `/markets`) with optional **topic** or **tag_id** filtering
- Extracts current implied probabilities (`outcomePrices`)
- Computes a **simple edge** vs a **user-supplied fair probability** (placeholder model)
- Outputs either:
  - human `table`
  - structured `json`
  - alert-friendly `jsonl`

What it does **not** do:
- No auth, no keys
- No trading/betting
- No private endpoints

## Public data source

- Gamma API: `https://gamma-api.polymarket.com/markets`

## Command

From this skill directory:

```bash
node scripts/polymarket-scanner.mjs --limit 25 --max-pages 2 --format table
```

### Common options

- `--topic "fed"` – keyword filter (case-insensitive) across question/description/category/event title
- `--tag-id 100381` – filter by Polymarket tag ID
- `--closed true|false` – include closed markets (default: false)
- `--limit 1..500` – page size (default: 50)
- `--max-pages 1..50` – pages to scan (default: 3)
- `--min-volume-24h N` – numeric filter
- `--min-liquidity N` – numeric filter
- `--fair 0..1` – *your* fair probability (default: 0.5 placeholder)
- `--edge-threshold 0..1` – alerts fire when `abs(edge) >= threshold` (default: 0.05)
- `--alerts-only true|false` – only output flagged opportunities
- `--format table|json|jsonl`

## Edge definition (intentionally simple)

For a given market outcome (prefers outcome named `"Yes"`, else uses the first outcome):

- `marketP` = implied probability from `outcomePrices`
- `fairP` = value passed via `--fair`
- `edge = fairP - marketP`

This is a **placeholder**. In a real paid version, you’d plug in a proper fair-value model per market type.

## Example outputs

### Table

```bash
node scripts/polymarket-scanner.mjs --limit 3 --max-pages 1 --format table
```

Example (yours will differ):

```
Q: Will Trump nominate Stephen Miran as the next Fed chair?
  Market p(Yes): 0.1% | Fair: 50.0% | Edge: 50.0pp | Spread: n/a
  Volume24h: 3275572.7649980024 | Liquidity: 903134.24644
  URL: https://polymarket.com/market/will-trump-nominate-stephen-miran-as-the-next-fed-chair
```

### JSON (structured)

```bash
node scripts/polymarket-scanner.mjs --topic fed --limit 10 --max-pages 1 --format json
```

### JSONL (alert-friendly)

```bash
node scripts/polymarket-scanner.mjs --topic fed --fair 0.35 --edge-threshold 0.07 --alerts-only true --format jsonl
```

Each line is a standalone JSON object with fields like:
- `question`, `slug`, `url`
- `marketP`, `fairP`, `edge`, `absEdge`
- `bestBid`, `bestAsk`, `spread`
- `volume24hr`, `liquidity`

## Notes / limitations

- Topic filtering is done client-side after fetching `/markets` pages.
- Gamma sometimes returns `outcomes` / `outcomePrices` as JSON-encoded strings; the script handles this.
- Spread is derived from `bestBid`/`bestAsk` when available.

## Security / publishing notes

- No cookies, no tokens, no auth.json.
- Requests are hard-coded to `https://gamma-api.polymarket.com`.
- Read-only by design.

## Roadmap (paid version)

- Better fair-value module hooks (pluggable strategies)
- Alert routing adapters (Telegram/Discord/webhook) 
- Continuous scan + dedupe state (still read-only)
- Per-market-type handling (binary, categorical, sports lines)
