/**
 * Unusual price and volume moves, measured with a robust z-score.
 *
 * For each point, the current one-step log return and log volume are compared
 * with the previous `window` points only (no look-ahead):
 *   z = 0.6745 * (x - median) / MAD
 * MAD (median absolute deviation) is not inflated by the outliers it is trying
 * to find, unlike a mean/standard-deviation z-score. 3.5 is the usual cut-off
 * (Iglewicz & Hoaglin). When more than half of the window is (nearly) identical,
 * as with sparse trading, MAD collapses toward zero and tiny moves would look
 * extreme, so the scale is never smaller than 1.2533 x the mean absolute
 * deviation (the equivalent estimate for normal data).
 * ml/anomaly/evaluate.py mirrors this function and compares it with an
 * Isolation Forest on the same features.
 */
const DEFAULTS = { window: 30, threshold: 3.5 };
const Z_CAP = 99;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function robustZ(value, sample) {
  const center = median(sample);
  const deviations = sample.map((x) => Math.abs(x - center));
  const meanAd = deviations.reduce((a, b) => a + b, 0) / deviations.length;
  const scale = Math.max(median(deviations) / 0.6745, 1.253314 * meanAd);
  const z = scale > 1e-12 ? (value - center) / scale : value === center ? 0 : Math.sign(value - center) * Z_CAP;
  return Math.max(-Z_CAP, Math.min(Z_CAP, z));
}

/** points: chronological [{ price, volume, timestamp }]. Returns one row per scored point. */
function scoreSeries(points, { window = DEFAULTS.window, threshold = DEFAULTS.threshold } = {}) {
  const clean = points.filter((p) => p.price > 0 && Number.isFinite(p.price));
  const returns = clean.map((p, i) => (i ? Math.log(p.price / clean[i - 1].price) : 0));
  const logVolume = clean.map((p) => Math.log1p(Math.max(0, Number(p.volume) || 0)));
  const rows = [];
  // returns[0] is a placeholder, so the first full window of returns ends at index `window`.
  for (let i = window + 1; i < clean.length; i++) {
    const returnZ = robustZ(returns[i], returns.slice(i - window, i));
    const volumeZ = robustZ(logVolume[i], logVolume.slice(i - window, i));
    const flags = [];
    if (Math.abs(returnZ) >= threshold) flags.push(returnZ > 0 ? 'price-jump' : 'price-drop');
    if (volumeZ >= threshold) flags.push('volume-spike');
    rows.push({
      timestamp: clean[i].timestamp, price: clean[i].price,
      returnPct: Number((returns[i] * 100).toFixed(4)),
      returnZ: Number(returnZ.toFixed(2)), volumeZ: Number(volumeZ.toFixed(2)), flags,
    });
  }
  return rows;
}

function summarizeSymbol(symbol, points, options = {}) {
  const window = options.window ?? DEFAULTS.window;
  const rows = scoreSeries(points, options);
  if (!rows.length) return { symbol, available: false, points: points.length, needed: window + 2 };
  const flagged = rows.filter((row) => row.flags.length);
  return { symbol, available: true, points: points.length, scored: rows.length, flaggedCount: flagged.length, latest: rows.at(-1), recent: flagged.slice(-5).reverse() };
}

module.exports = { DEFAULTS, median, robustZ, scoreSeries, summarizeSymbol };
