#!/usr/bin/env node
/*
  polymarket-scanner (read-only)

  Uses ONLY public Polymarket Gamma endpoints:
    https://gamma-api.polymarket.com/markets

  Examples:
    node scripts/polymarket-scanner.mjs --topic election --limit 50 --format table
    node scripts/polymarket-scanner.mjs --tag-id 100381 --limit 100 --fair 0.55 --edge-threshold 0.05 --alerts-only --format jsonl

  Notes:
  - No auth, no betting/trading.
  - "Edge" is a simple placeholder: edge = fair_probability - market_probability.
*/

import { setTimeout as sleep } from 'node:timers/promises';

const GAMMA_ORIGIN = 'https://gamma-api.polymarket.com';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const v = argv[i + 1];
    if (v && !v.startsWith('--')) {
      out[k] = v;
      i++;
    } else {
      out[k] = true;
    }
  }
  return out;
}

function toBool(v, def) {
  if (v === undefined) return def;
  if (v === true) return true;
  const s = String(v).toLowerCase();
  if (['1', 'true', 'yes', 'y'].includes(s)) return true;
  if (['0', 'false', 'no', 'n'].includes(s)) return false;
  return def;
}

function toNum(v, def) {
  if (v === undefined) return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

function die(msg, extra = {}) {
  const payload = { ok: false, error: msg, ...extra };
  process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
  process.exit(1);
}

function safeJsonParseMaybe(s) {
  if (s === null || s === undefined) return null;
  if (Array.isArray(s) || typeof s === 'object') return s;
  if (typeof s !== 'string') return null;
  const trimmed = s.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function normalizeText(x) {
  return String(x ?? '').toLowerCase();
}

function pickProbability(market) {
  const outcomesRaw = safeJsonParseMaybe(market?.outcomes);
  const pricesRaw = safeJsonParseMaybe(market?.outcomePrices);

  const outcomes = Array.isArray(outcomesRaw) ? outcomesRaw.map(String) : [];
  const prices = Array.isArray(pricesRaw) ? pricesRaw.map((p) => Number(p)) : [];

  // Some payloads store numeric-ish strings; coerce.
  const pairs = [];
  for (let i = 0; i < Math.min(outcomes.length, prices.length); i++) {
    const price = prices[i];
    if (!Number.isFinite(price)) continue;
    pairs.push({ outcome: outcomes[i], p: price });
  }

  // Prefer explicit "Yes" if present.
  const yesIdx = pairs.findIndex((x) => normalizeText(x.outcome) === 'yes');
  if (yesIdx >= 0) return { outcome: pairs[yesIdx].outcome, p: pairs[yesIdx].p, all: pairs };

  // Otherwise fall back to first outcome.
  if (pairs.length > 0) return { outcome: pairs[0].outcome, p: pairs[0].p, all: pairs };

  return { outcome: null, p: null, all: [] };
}

function marketUrl(m) {
  const slug = m?.slug;
  if (!slug) return null;
  return `https://polymarket.com/market/${slug}`;
}

async function fetchJson(url, { timeoutMs = 15000 } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'accept': 'application/json',
        'user-agent': 'clawdbot-polymarket-scanner/1.0'
      },
      signal: ctl.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      die('HTTP error from Gamma API', { status: res.status, url: String(url), bodySnippet: text.slice(0, 500) });
    }
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

async function getMarketsPage(params) {
  const u = new URL('/markets', GAMMA_ORIGIN);
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    u.searchParams.set(k, String(v));
  }
  return await fetchJson(u);
}

function formatTable(rows) {
  const lines = [];
  for (const r of rows) {
    const pStr = r.marketP == null ? 'n/a' : (r.marketP * 100).toFixed(1) + '%';
    const fairStr = r.fairP == null ? 'n/a' : (r.fairP * 100).toFixed(1) + '%';
    const edgeStr = r.edge == null ? 'n/a' : (r.edge * 100).toFixed(1) + 'pp';
    const spreadStr = r.spread == null ? 'n/a' : (r.spread * 100).toFixed(1) + 'pp';

    lines.push([
      `Q: ${r.question}`,
      `  Market p(${r.outcomeLabel ?? 'outcome'}): ${pStr} | Fair: ${fairStr} | Edge: ${edgeStr} | Spread: ${spreadStr}`,
      `  Volume24h: ${r.volume24hr ?? 'n/a'} | Liquidity: ${r.liquidity ?? 'n/a'}`,
      `  URL: ${r.url ?? 'n/a'}`,
    ].join('\n'));
  }
  return lines.join('\n\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const topic = args.topic ? String(args.topic) : '';
  const tagId = args['tag-id'] ? String(args['tag-id']) : '';
  const limit = Math.max(1, Math.min(500, Math.floor(toNum(args.limit, 50))));
  const maxPages = Math.max(1, Math.min(50, Math.floor(toNum(args['max-pages'], 3))));
  const closed = toBool(args.closed, false);

  const minVolume24h = toNum(args['min-volume-24h'], 0);
  const minLiquidity = toNum(args['min-liquidity'], 0);

  const fairP = args.fair !== undefined ? toNum(args.fair, 0.5) : 0.5; // placeholder by default
  if (!(fairP >= 0 && fairP <= 1)) die('--fair must be between 0 and 1');

  const edgeThreshold = toNum(args['edge-threshold'], 0.05);
  const alertsOnly = toBool(args['alerts-only'], false);

  const format = String(args.format ?? 'table');
  if (!['table', 'json', 'jsonl'].includes(format)) {
    die('Invalid --format. Use: table|json|jsonl');
  }

  const requestParamsBase = {
    closed: String(closed),
    limit: String(limit),
    offset: '0',
    order: 'volume24hr',
    ascending: 'false',
  };
  if (tagId) requestParamsBase.tag_id = tagId;

  const topicNorm = normalizeText(topic);

  const collected = [];
  for (let page = 0; page < maxPages; page++) {
    const offset = page * limit;
    const params = { ...requestParamsBase, offset: String(offset) };

    const markets = await getMarketsPage(params);
    if (!Array.isArray(markets)) {
      die('Unexpected Gamma /markets response (expected JSON array)', { url: `${GAMMA_ORIGIN}/markets`, sample: markets });
    }
    if (markets.length === 0) break;

    for (const m of markets) {
      const question = String(m?.question ?? '');
      const url = marketUrl(m);

      if (topicNorm) {
        const hay = [
          question,
          m?.description,
          m?.category,
          ...(Array.isArray(m?.events) ? m.events.map((e) => e?.title) : []),
        ].map((x) => normalizeText(x)).join(' | ');
        if (!hay.includes(topicNorm)) continue;
      }

      const { outcome, p, all } = pickProbability(m);

      const bestBid = Number(m?.bestBid);
      const bestAsk = Number(m?.bestAsk);
      const spread = (Number.isFinite(bestBid) && Number.isFinite(bestAsk) && bestAsk >= bestBid)
        ? (bestAsk - bestBid)
        : null;

      const vol24 = Number(m?.volume24hr);
      const liq = Number(m?.liquidityNum ?? m?.liquidity);

      if (Number.isFinite(vol24) && vol24 < minVolume24h) continue;
      if (Number.isFinite(liq) && liq < minLiquidity) continue;

      const marketP = Number.isFinite(p) ? p : null;
      const edge = marketP == null ? null : (fairP - marketP);
      const absEdge = edge == null ? null : Math.abs(edge);

      const row = {
        id: m?.id ?? null,
        slug: m?.slug ?? null,
        question,
        category: m?.category ?? null,
        closed: Boolean(m?.closed),
        outcomeLabel: outcome,
        marketP,
        fairP,
        edge,
        absEdge,
        bestBid: Number.isFinite(bestBid) ? bestBid : null,
        bestAsk: Number.isFinite(bestAsk) ? bestAsk : null,
        spread,
        volume24hr: Number.isFinite(vol24) ? vol24 : null,
        liquidity: Number.isFinite(liq) ? liq : null,
        outcomes: all,
        url,
      };

      if (alertsOnly) {
        if (absEdge != null && absEdge >= edgeThreshold) collected.push(row);
      } else {
        collected.push(row);
      }
    }

    // Be polite.
    await sleep(150);
  }

  // Sort: strongest edges first when alertsOnly, otherwise by volume24hr desc.
  collected.sort((a, b) => {
    const ax = alertsOnly ? (b.absEdge ?? -1) - (a.absEdge ?? -1) : (b.volume24hr ?? -1) - (a.volume24hr ?? -1);
    if (ax !== 0) return ax;
    return String(a.slug ?? '').localeCompare(String(b.slug ?? ''));
  });

  if (format === 'json') {
    process.stdout.write(JSON.stringify({
      ok: true,
      source: 'gamma-api.polymarket.com',
      query: { topic: topic || null, tagId: tagId || null, closed, limit, maxPages, minVolume24h, minLiquidity, fairP, edgeThreshold, alertsOnly },
      count: collected.length,
      results: collected,
    }, null, 2) + '\n');
    return;
  }

  if (format === 'jsonl') {
    for (const r of collected) process.stdout.write(JSON.stringify(r) + '\n');
    return;
  }

  // table
  process.stdout.write(formatTable(collected) + (collected.length ? '\n' : ''));
}

main().catch((err) => {
  die('Unhandled error', { message: err?.message ?? String(err) });
});
