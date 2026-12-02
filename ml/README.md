# Machine learning

Two models feed the dashboard. Both follow the same pattern: **train and evaluate in Python, serve from Node.** The API never runs Python, so the Render/Netlify deployment does not change.

| Model | Where it is trained | Where it runs | What the dashboard shows |
| --- | --- | --- | --- |
| Headline sentiment: TF-IDF + logistic regression | `ml/sentiment/train.py` (scikit-learn) | `backend/lib/sentimentModel.js` reads the exported JSON | News feed labels/scores, market sentiment panel, "try a headline" box |
| Unusual moves: robust z-score (median/MAD) | Rule-based; `ml/anomaly/evaluate.py` compares it with an Isolation Forest | `backend/lib/anomaly.js` | Analytics tab → "Unusual moves" table |

```text
labeled headlines ──> train.py ──> backend/models/sentiment-model.json ──> Express ──> React
price history ──> export-history.js ──> ml/data/history.csv ──> evaluate.py ──> report (choose detector/threshold)
```

## Setup

From the repository root (`avsa-stock/`):

```bash
python3 -m venv ml/.venv
source ml/.venv/bin/activate
pip install -r ml/requirements.txt
python -m unittest discover ml/tests      # three quick checks
```

## 1. Train the sentiment model

**Get labeled data.** The recommended dataset is the [Financial PhraseBank](https://huggingface.co/datasets/takala/financial_phrasebank) (Malo et al., 2014): about 4,800 financial news sentences labeled negative / neutral / positive by finance-literate annotators. Download it and place `Sentences_AllAgree.txt` (or another agreement level) in `ml/data/`. The dataset is licensed CC BY-NC-SA 3.0, so `ml/data/` is git-ignored; the trained model file contains weights, not the sentences, apart from eight short parity examples.

```bash
python ml/sentiment/train.py --data ml/data/Sentences_AllAgree.txt --dataset-name "Financial PhraseBank (all agree)"
```

The script:

1. Holds out a stratified 20% test set and prints precision, recall, F1 and a confusion matrix.
2. Compares against a majority-class baseline. On PhraseBank most sentences are neutral, so accuracy alone flatters any model. **Macro-F1** (the average of the three per-class F1 scores) is the headline metric.
3. Runs 5-fold cross-validation on the training split to show how stable the score is.
4. Refits on all examples and writes `backend/models/sentiment-model.json`.

Restart the backend. `GET /api/ml/status` now reports the model and its metrics. Every headline, including Alpaca's previously "unrated" ones, is scored, and the analytics tab has a box to try your own sentences:

```bash
curl 'http://localhost:4000/api/ml/sentiment?text=Shares%20fall%20after%20guidance%20cut'
```

`ml/sentiment/sample_headlines.csv` is a 42-row sample for tests only. A model trained on it is not meaningful.

**Why JSON instead of pickle?** A pickle needs Python to load, and loading one runs code. The JSON holds only numbers and the vocabulary, and the backend test (`backend/test/ml.test.js`) checks that the JavaScript probabilities match scikit-learn's to five decimal places.

**Ideas to try next:**

- Tune `--c`, `--min-df` and `--max-features`, or replace the split with `GridSearchCV`.
- Compare `LinearSVC` or `ComplementNB`.
- Fine-tune FinBERT as a transformer comparison. It would need a Python inference service, or ONNX in Node.
- Error analysis: print the held-out sentences the model gets most confidently wrong.

## Interactive report (Plotly)

```bash
python ml/reports/make_report.py
open ml/reports/ml-report.html
```

One HTML page with five interactive charts:
1. Model comparison against the baseline.
2. Confusion matrices.
3. The words each sentiment class relies on.
4. Precision-recall curves for the anomaly detectors.
5. A return-vs-volume scatter showing what the anomaly detector catches and misses.

**Publish it on the website:** the dashboard's **REPORT** tab shows `/report/`, served by Netlify from `frontend/public/report/index.html`. After retraining, refresh the published copy and push:

```bash
python ml/reports/make_report.py --out frontend/public/report/index.html
```

It includes the live model plus any `ml/data/model-*.json` you trained with `--out`. Add `--csv ml/data/history.csv` to use real prices, or `--offline` to embed Plotly so it opens without internet. The generated HTML is git-ignored.

## 2. Evaluate the anomaly detector

Real price data has no anomaly labels, so `evaluate.py` injects known price jumps and volume spikes, then measures how many each detector finds.

```bash
python ml/anomaly/evaluate.py                        # synthetic fat-tailed random walks

# with real data (DATA_MODE=alpaca and keys in backend/.env)
npm --prefix backend run export:history -- --limit 5000 --out ml/data/history.csv
python ml/anomaly/evaluate.py --csv ml/data/history.csv --report ml/anomaly/report.json
```

Sample output on synthetic data (seed 7):

```text
detector                                  alarms precision  recall     F1  avg prec
robust-z (|z| >= 3.5)                        477     0.344   0.863  0.492      0.54
isolation-forest (contamination=auto)       2254     0.079   0.937  0.146     0.509
```

How to read it:

- **Precision:** of the alarms, how many were real.
- **Recall:** of the real anomalies, how many were caught.
- **Average precision** ranks every point by score, so it compares detectors without choosing a threshold.

Here the simple robust z-score beats the Isolation Forest at default settings. Fat-tailed returns cause false alarms for both. In real data, natural jumps count as false alarms, so precision is a lower bound.

**Ideas to try next:**

- Sweep `THRESHOLD` and `WINDOW` and plot a precision-recall curve.
- Set `IsolationForest(contamination=...)` to the injection rate.
- Add features such as time of day, spread, or rolling volatility.
- Try a Local Outlier Factor or an autoencoder.
- If a model wins, export its decision rule to `backend/lib/anomaly.js` the same way the sentiment model is exported.

The same robust-statistics idea is used in security monitoring to flag unusual login counts or network traffic per host.
