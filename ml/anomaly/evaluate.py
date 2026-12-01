"""Compare two anomaly detectors on price/volume series with known (injected) anomalies.

Detectors
    robust-z          The rule the API uses (backend/lib/anomaly.js): a point is
                      anomalous when |return z| or volume z >= 3.5, where z uses
                      the median and MAD of the previous `window` points.
    isolation-forest  scikit-learn IsolationForest on trailing-window features.

Real price data has no "anomaly" labels, so this script creates them: it injects
price jumps and volume spikes at random points, then measures how many each
detector finds (recall) and how many of its alarms are real (precision).
Unplanned anomalies already in real data count as false alarms, so real-data
precision is a lower bound.

Usage (from the repository root):
    python ml/anomaly/evaluate.py                       # synthetic fat-tailed series
    python ml/anomaly/evaluate.py --csv ml/data/history.csv
    python ml/anomaly/evaluate.py --csv ml/data/history.csv --report ml/anomaly/report.json

The CSV needs symbol,timestamp,price,volume columns; backend/scripts/export-history.js writes one.
"""
import argparse
import csv
import json
from collections import defaultdict

import numpy as np
from sklearn.ensemble import IsolationForest
from sklearn.metrics import average_precision_score, precision_recall_fscore_support

WINDOW, THRESHOLD, Z_CAP = 30, 3.5, 99.0


def robust_z(value, sample):
    """Mirror of robustZ() in backend/lib/anomaly.js."""
    center = np.median(sample)
    deviations = np.abs(sample - center)
    scale = max(np.median(deviations) / 0.6745, 1.253314 * deviations.mean())
    if scale <= 1e-12:
        z = 0.0 if value == center else np.sign(value - center) * Z_CAP
    else:
        z = (value - center) / scale
    return float(np.clip(z, -Z_CAP, Z_CAP))


def synthetic(rng, symbols=10, steps=2000):
    """Random walks with fat-tailed (Student t, df=4) returns and log-normal volume."""
    series = {}
    for s in range(symbols):
        returns = rng.standard_t(4, steps) * 0.001
        prices = 100 * np.exp(np.cumsum(returns))
        volume = rng.lognormal(mean=13, sigma=0.5, size=steps)
        series[f"SYM{s}"] = (prices, volume)
    return series


def load_csv(path):
    rows = defaultdict(list)
    with open(path, newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            rows[row["symbol"]].append((row["timestamp"], float(row["price"]), float(row["volume"])))
    series = {}
    for symbol, items in rows.items():
        items.sort()
        if len(items) > WINDOW + 10:
            series[symbol] = (np.array([p for _, p, _ in items]), np.array([v for _, _, v in items]))
    if not series:
        raise SystemExit(f"No symbol in {path} has more than {WINDOW + 10} rows.")
    return series


def inject(rng, prices, volume, rate):
    """Add persistent price jumps and/or one-off volume spikes. Returns copies and labels."""
    prices, volume = prices.copy(), volume.copy()
    labels = np.zeros(len(prices), dtype=bool)
    typical = np.median(np.abs(np.diff(np.log(prices)))) or 1e-4
    candidates = np.arange(WINDOW + 1, len(prices))
    for i in rng.choice(candidates, size=max(1, int(rate * len(candidates))), replace=False):
        kind = rng.choice(["price", "volume", "both"])
        if kind in ("price", "both"):
            prices[i:] *= np.exp(rng.choice([-1, 1]) * typical * rng.uniform(8, 15))
        if kind in ("volume", "both"):
            volume[i] *= rng.uniform(5, 15)
        labels[i] = True
    return prices, volume, labels


def features(prices, volume):
    """Trailing-window features for every point from WINDOW + 1 onward (no look-ahead)."""
    returns = np.diff(np.log(prices), prepend=np.nan)
    log_volume = np.log1p(volume)
    rows = []
    for i in range(WINDOW + 1, len(prices)):
        ret_z = robust_z(returns[i], returns[i - WINDOW:i])
        vol_z = robust_z(log_volume[i], log_volume[i - WINDOW:i])
        rows.append([ret_z, vol_z, abs(ret_z), returns[i]])
    return np.array(rows)


def summarize(name, labels, predicted, scores):
    precision, recall, f1, _ = precision_recall_fscore_support(labels, predicted, average="binary", zero_division=0)
    return {"detector": name, "alarms": int(predicted.sum()), "precision": round(precision, 3),
            "recall": round(recall, 3), "f1": round(f1, 3),
            "averagePrecision": round(average_precision_score(labels, scores), 3)}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--csv", help="symbol,timestamp,price,volume history; synthetic data when omitted")
    parser.add_argument("--rate", type=float, default=0.01, help="Share of points to inject anomalies into")
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--report", help="Write results as JSON")
    args = parser.parse_args(argv)
    rng = np.random.default_rng(args.seed)

    series = load_csv(args.csv) if args.csv else synthetic(rng)
    all_features, all_labels = [], []
    for prices, volume in series.values():
        prices, volume, labels = inject(rng, prices, volume, args.rate)
        all_features.append(features(prices, volume))
        all_labels.append(labels[WINDOW + 1:])
    x, y = np.vstack(all_features), np.concatenate(all_labels)

    robust_score = np.maximum(np.abs(x[:, 0]), x[:, 1])
    forest = IsolationForest(n_estimators=300, contamination="auto", random_state=args.seed).fit(x)
    forest_score = -forest.score_samples(x)  # higher = more anomalous

    results = [
        summarize(f"robust-z (|z| >= {THRESHOLD})", y, robust_score >= THRESHOLD, robust_score),
        summarize("isolation-forest (contamination=auto)", y, forest.predict(x) == -1, forest_score),
    ]
    print(f"{len(series)} series, {len(y)} scored points, {int(y.sum())} injected anomalies "
          f"({'synthetic' if not args.csv else args.csv})\n")
    print(f"{'detector':40} {'alarms':>7} {'precision':>9} {'recall':>7} {'F1':>6} {'avg prec':>9}")
    for r in results:
        print(f"{r['detector']:40} {r['alarms']:>7} {r['precision']:>9} {r['recall']:>7} {r['f1']:>6} {r['averagePrecision']:>9}")
    print("\nAverage precision ranks every point by score, so it compares detectors without picking a threshold.")
    if args.report:
        with open(args.report, "w", encoding="utf-8") as handle:
            json.dump({"source": args.csv or "synthetic", "points": len(y), "injected": int(y.sum()),
                       "window": WINDOW, "results": results}, handle, indent=2)


if __name__ == "__main__":
    main()
