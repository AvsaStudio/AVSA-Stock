#!/usr/bin/env node
/**
 * Export price history for every symbol to CSV for the Python ML scripts.
 *
 *   npm --prefix backend run export:history -- --limit 5000 --out ml/data/history.csv
 *
 * Uses the configured DATA_MODE. Alpaca mode returns real one-minute IEX bars
 * (up to 10,000 per symbol from the last 7 days); demo mode keeps only the last
 * 100 simulated ticks, so it is useful for trying the pipeline, not for research.
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const fs = require('fs');
const path = require('path');
const market = require('../services/marketService');

function option(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
}

async function main() {
  const limit = Number(option('limit', '5000'));
  if (!Number.isInteger(limit) || limit < 1 || limit > 10000) throw new Error('--limit must be an integer from 1 to 10000');
  const out = path.resolve(process.cwd(), option('out', path.join(__dirname, '../../ml/data/history.csv')));
  const { prices } = await market.snapshot();
  const lines = ['symbol,timestamp,price,volume'];
  for (const { symbol } of prices) {
    const points = await market.history(symbol, limit);
    for (const p of points) lines.push([symbol, p.timestamp, p.price, p.volume ?? 0].join(','));
    console.log(`${symbol}: ${points.length} rows`);
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${lines.join('\n')}\n`);
  console.log(`Wrote ${lines.length - 1} rows from ${market.mode} mode to ${out}`);
}

main().then(() => process.exit(0), (err) => { console.error(err.message); process.exit(1); });
