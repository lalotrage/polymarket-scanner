# polymarket-scanner

A minimal, publish-safe **read-only** scanner for **public Polymarket markets** (Gamma API).

- Fetches markets from `https://gamma-api.polymarket.com/markets`
- Extracts implied probabilities (`outcomePrices`)
- Computes a simple placeholder `edge` vs a user-supplied fair probability
- Outputs `table`, `json`, or alert-friendly `jsonl`

## Usage

```bash
node scripts/polymarket-scanner.mjs --limit 25 --max-pages 2 --format table
```

Examples:

```bash
node scripts/polymarket-scanner.mjs --topic fed --limit 10 --max-pages 1 --format json
node scripts/polymarket-scanner.mjs --topic fed --fair 0.35 --edge-threshold 0.07 --alerts-only true --format jsonl
```

## Skill spec

See [SKILL.md](./SKILL.md).

## License

MIT — see [LICENSE](./LICENSE).
