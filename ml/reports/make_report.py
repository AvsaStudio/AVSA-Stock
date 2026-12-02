"""Build one interactive HTML report (Plotly) for the ML work in this project.

Sections
    1. Sentiment models side by side: accuracy, macro-F1, cross-validation, baseline
    2. Confusion matrix for each model (hover a cell to see counts and examples of the mistake type)
    3. The words that push each model toward negative / neutral / positive
    4. Anomaly detection: precision-recall curves, robust z-score vs Isolation Forest
    5. Anomaly scatter: return z vs volume z, injected anomalies highlighted

Usage (from the repository root, with the ml/.venv active):
    python ml/reports/make_report.py
    python ml/reports/make_report.py --csv ml/data/history.csv     # real prices for sections 4-5
    python ml/reports/make_report.py --offline                     # embed Plotly (works without internet)

Models are read from backend/models/sentiment-model.json plus any ml/data/model-*.json
(for example one trained with --out ml/data/model-50agree.json). Open the printed path in a browser.
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
from sklearn.ensemble import IsolationForest
from sklearn.metrics import average_precision_score, precision_recall_curve

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "ml" / "anomaly"))
import evaluate  # noqa: E402  (reuses the exact detector and features from evaluate.py)

LABELS = ["negative", "neutral", "positive"]
COLORS = {"negative": "#ff4d4d", "neutral": "#6c8ebf", "positive": "#00d4a0",
          "robust": "#f0a500", "forest": "#8b5cf6", "baseline": "#4a5568"}


# ---------------------------------------------------------------- data (no Plotly needed)

def load_models(paths=None):
    if paths is None:
        paths = [ROOT / "backend" / "models" / "sentiment-model.json"]
        paths += sorted((ROOT / "ml" / "data").glob("model-*.json"))
    models = []
    for path in map(Path, paths):
        if path.exists():
            model = json.loads(path.read_text(encoding="utf-8"))
            model["_label"] = model.get("dataset", {}).get("name") or path.stem
            model["_path"] = str(path.relative_to(ROOT)) if path.is_relative_to(ROOT) else str(path)
            models.append(model)
    return models


def top_terms(model, label, k=15):
    """Terms with the largest positive weight for one class: they push a headline toward it."""
    weights = np.asarray(model["coef"][model["classes"].index(label)])
    order = np.argsort(weights)[::-1][:k]
    return [model["terms"][i] for i in order], weights[order].tolist()


def anomaly_data(csv=None, rate=0.01, seed=7):
    rng = np.random.default_rng(seed)
    series = evaluate.load_csv(csv) if csv else evaluate.synthetic(rng)
    features, labels = [], []
    for prices, volume in series.values():
        prices, volume, injected = evaluate.inject(rng, prices, volume, rate)
        features.append(evaluate.features(prices, volume))
        labels.append(injected[evaluate.WINDOW + 1:])
    x, y = np.vstack(features), np.concatenate(labels)
    robust = np.maximum(np.abs(x[:, 0]), x[:, 1])
    forest = -IsolationForest(n_estimators=300, random_state=seed).fit(x).score_samples(x)
    return {"x": x, "y": y, "robust": robust, "forest": forest, "source": csv or "synthetic random walks"}


# ---------------------------------------------------------------- figures

def figures(models, anomalies):
    import plotly.graph_objects as go
    from plotly.subplots import make_subplots

    layout = dict(template="plotly_dark", paper_bgcolor="#0d1117", plot_bgcolor="#0d1117",
                  font=dict(family="Menlo, monospace", size=12), margin=dict(l=60, r=30, t=60, b=50))
    out = []

    if models:
        # 1. Metric comparison
        metrics = [("accuracy", "Accuracy"), ("macroF1", "Macro-F1 (test)"),
                   ("cvMacroF1Mean", "Macro-F1 (5-fold CV)"), ("baselineMacroF1", "Baseline macro-F1")]
        fig = go.Figure()
        for model in models:
            m = model["metrics"]
            fig.add_bar(name=model["_label"], x=[name for _, name in metrics], y=[m.get(key) for key, _ in metrics],
                        text=[f"{m.get(key, 0):.1%}" for key, _ in metrics], textposition="outside",
                        customdata=[[model["dataset"]["examples"], m["testSize"]]] * len(metrics),
                        hovertemplate="%{x}: %{y:.1%}<br>%{customdata[0]} sentences, %{customdata[1]} in test set<extra>%{fullData.name}</extra>")
        fig.update_layout(title="Sentiment models: held-out scores", barmode="group", yaxis=dict(range=[0, 1.1], tickformat=".0%"),
                          legend=dict(orientation="h", y=-0.15), **layout)
        out.append(("Sentiment model comparison", fig,
                    "Baseline = always predicting the most common label. CV is the average over five different splits, "
                    "so it is usually the fairer estimate. Click legend entries to hide a model."))

        # 2. Confusion matrices
        fig = make_subplots(rows=1, cols=len(models), subplot_titles=[m["_label"] for m in models], horizontal_spacing=0.12)
        for i, model in enumerate(models, start=1):
            counts = np.asarray(model["metrics"]["confusionMatrix"])
            share = counts / counts.sum(axis=1, keepdims=True)
            fig.add_trace(go.Heatmap(z=share, x=LABELS, y=LABELS, zmin=0, zmax=1, colorscale="Blues", showscale=i == 1,
                                     text=counts, texttemplate="%{text}<br>(%{z:.0%})",
                                     hovertemplate="true %{y} → predicted %{x}<br>%{text} sentences (%{z:.1%} of true %{y})<extra></extra>"),
                          row=1, col=i)
            fig.update_xaxes(title_text="predicted", row=1, col=i)
            fig.update_yaxes(title_text="true" if i == 1 else None, autorange="reversed", row=1, col=i)
        fig.update_layout(title="Confusion matrices (row = true label, share of that row)", height=420, **layout)
        out.append(("Where each model is right and wrong", fig,
                    "The diagonal is correct. Off-diagonal cells show which labels get mixed up; "
                    "negative ↔ positive mistakes are the costly ones."))

        # 3. Influential words, one figure per model
        for model in models:
            fig = make_subplots(rows=1, cols=3, subplot_titles=LABELS, horizontal_spacing=0.14)
            for i, label in enumerate(LABELS, start=1):
                terms, weights = top_terms(model, label)
                fig.add_bar(x=weights[::-1], y=terms[::-1], orientation="h", marker_color=COLORS[label], showlegend=False,
                            hovertemplate="'%{y}' weight %{x:.2f}<extra>" + label + "</extra>", row=1, col=i)
            fig.update_layout(title=f"Words that push toward each label: {model['_label']}", height=520, **layout)
            out.append((f"What the model learned ({model['_label']})", fig,
                        "Logistic-regression weights per word or two-word phrase. Larger = stronger push toward that label. "
                        "This is how you check that a model learned sensible signals rather than noise."))

    # 4. Precision-recall curves
    y = anomalies["y"]
    fig = go.Figure()
    for key, name in (("robust", "Robust z-score"), ("forest", "Isolation Forest")):
        precision, recall, _ = precision_recall_curve(y, anomalies[key])
        ap = average_precision_score(y, anomalies[key])
        fig.add_scatter(x=recall, y=precision, mode="lines", name=f"{name} (avg precision {ap:.2f})",
                        line=dict(color=COLORS[key], width=2),
                        hovertemplate="recall %{x:.2f}, precision %{y:.2f}<extra>" + name + "</extra>")
    flagged = anomalies["robust"] >= evaluate.THRESHOLD
    p_at = (flagged & y).sum() / max(flagged.sum(), 1)
    r_at = (flagged & y).sum() / max(y.sum(), 1)
    fig.add_scatter(x=[r_at], y=[p_at], mode="markers", name=f"Live setting |z| ≥ {evaluate.THRESHOLD}",
                    marker=dict(color=COLORS["robust"], size=12, symbol="star"))
    fig.add_hline(y=y.mean(), line_dash="dot", line_color=COLORS["baseline"],
                  annotation_text=f"random guessing ({y.mean():.1%})", annotation_position="bottom right")
    fig.update_layout(title=f"Anomaly detectors: precision vs recall ({anomalies['source']})",
                      xaxis=dict(title="recall (share of injected anomalies caught)", range=[0, 1.02]),
                      yaxis=dict(title="precision (share of alarms that are real)", range=[0, 1.05]),
                      legend=dict(orientation="h", y=-0.2), **layout)
    out.append(("Anomaly detection trade-off", fig,
                "Each curve sweeps the alarm threshold. Up and to the right is better. "
                "The star is the threshold the website uses."))

    # 5. Scatter of the two features
    x = anomalies["x"]
    rng = np.random.default_rng(0)
    normal = np.flatnonzero(~y)
    normal = rng.choice(normal, size=min(len(normal), 4000), replace=False)
    fig = go.Figure()
    for idx, name, color, size in ((normal, "normal points (sample)", COLORS["baseline"], 4),
                                   (np.flatnonzero(y), "injected anomalies", COLORS["negative"], 8)):
        fig.add_scattergl(x=x[idx, 0], y=x[idx, 1], mode="markers", name=name,
                          marker=dict(color=color, size=size, opacity=0.7),
                          customdata=np.c_[anomalies["robust"][idx], anomalies["forest"][idx]],
                          hovertemplate="return z %{x:.1f}, volume z %{y:.1f}<br>robust score %{customdata[0]:.1f}, "
                                        "forest score %{customdata[1]:.2f}<extra>%{fullData.name}</extra>")
    t = evaluate.THRESHOLD
    fig.add_shape(type="rect", x0=-t, x1=t, y0=-50, y1=t, line=dict(color=COLORS["robust"], dash="dash"), fillcolor="rgba(0,0,0,0)")
    fig.update_layout(title="Return z vs volume z (dashed box = not flagged by the live rule)",
                      xaxis=dict(title="return z-score", range=[-15, 15]), yaxis=dict(title="volume z-score", range=[-6, 15]),
                      legend=dict(orientation="h", y=-0.2), height=560, **layout)
    out.append(("What the detector sees", fig,
                "Points outside the dashed box are flagged. Red points inside it are missed anomalies; "
                "grey points outside it are false alarms. Drag to zoom, double-click to reset."))
    return out


def write_html(sections, path, offline):
    parts, include = [], (True if offline else "cdn")
    for i, (heading, fig, note) in enumerate(sections):
        parts.append(f"<section><h2>{heading}</h2><p>{note}</p>"
                     + fig.to_html(full_html=False, include_plotlyjs=include if i == 0 else False, config={"displaylogo": False})
                     + "</section>")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"""<!DOCTYPE html><html><head><meta charset="utf-8"><title>AVSA Stock · ML report</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{{background:#0a0e1a;color:#c9d1d9;font-family:Menlo,monospace;max-width:1100px;margin:0 auto;padding:24px}}
h1{{color:#f0a500;font-size:20px}} h2{{color:#f0a500;font-size:14px;letter-spacing:1px;margin-top:36px}}
p{{color:#8b9ab4;font-size:12px;line-height:1.5}} section{{border-top:1px solid #1e2a3a}}</style></head>
<body><h1>AVSA STOCK · MACHINE LEARNING REPORT</h1>
<p>Generated by ml/reports/make_report.py. Hover for details, click legend items to show or hide, drag to zoom.</p>
{''.join(parts)}</body></html>""", encoding="utf-8")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--models", nargs="*", help="Model JSON files (default: live model + ml/data/model-*.json)")
    parser.add_argument("--csv", help="symbol,timestamp,price,volume history for the anomaly sections")
    parser.add_argument("--out", default=str(ROOT / "ml" / "reports" / "ml-report.html"))
    parser.add_argument("--offline", action="store_true", help="Embed Plotly (about 4.5 MB) instead of loading it from a CDN")
    args = parser.parse_args(argv)
    try:
        import plotly  # noqa: F401
    except ImportError:
        sys.exit("Plotly is not installed. Run: pip install -r ml/requirements.txt")

    models = load_models(args.models)
    if not models:
        print("No sentiment model found; the report will only include the anomaly sections.")
    sections = figures(models, anomaly_data(args.csv))
    out = Path(args.out)
    write_html(sections, out, args.offline)
    print(f"Wrote {len(sections)} interactive charts to {out}\nOpen it with:  open {out}")


if __name__ == "__main__":
    main()
