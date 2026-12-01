"""Train a financial-headline sentiment classifier and export it for the Node API.

The model is TF-IDF (words + two-word phrases) followed by logistic regression.
Training happens here in Python with scikit-learn; the exported JSON holds only
the vocabulary, IDF weights and coefficients, so the Express API can score
headlines in plain JavaScript without a Python service in production.

Usage (from the repository root):
    python ml/sentiment/train.py --data ml/data/Sentences_AllAgree.txt
    python ml/sentiment/train.py --data my_labels.csv --out backend/models/sentiment-model.json

Accepted data formats:
    * Financial PhraseBank text files: one "sentence@label" per line (latin-1).
    * CSV with "text" and "label" columns (UTF-8).
Labels must be negative, neutral or positive.
"""
import argparse
import csv
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from sklearn.dummy import DummyClassifier
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, f1_score
from sklearn.model_selection import StratifiedKFold, cross_val_score, train_test_split
from sklearn.pipeline import make_pipeline

LABELS = ("negative", "neutral", "positive")
# scikit-learn's default token pattern. backend/lib/sentimentModel.js mirrors it.
TOKEN_PATTERN = r"(?u)\b\w\w+\b"
FORMAT = "avsa-tfidf-logreg/1"
ROOT = Path(__file__).resolve().parents[2]


def load(path):
    path = Path(path)
    texts, labels = [], []
    if path.suffix.lower() == ".csv":
        with path.open(newline="", encoding="utf-8") as handle:
            for row in csv.DictReader(handle):
                texts.append(row["text"].strip())
                labels.append(row["label"].strip().lower())
    else:
        for line in path.read_text(encoding="latin-1").splitlines():
            if "@" not in line:
                continue
            text, label = line.rsplit("@", 1)
            texts.append(text.strip())
            labels.append(label.strip().lower())
    unknown = sorted(set(labels) - set(LABELS))
    if unknown:
        sys.exit(f"Unknown labels {unknown}; expected {LABELS}.")
    missing = sorted(set(LABELS) - set(labels))
    if missing:
        sys.exit(f"Every class needs examples; missing {missing}.")
    if len(texts) < 30:
        sys.exit("Need at least 30 labeled examples.")
    return texts, labels


def build(min_df, max_features, c):
    return make_pipeline(
        TfidfVectorizer(lowercase=True, token_pattern=TOKEN_PATTERN, ngram_range=(1, 2),
                        min_df=min_df, max_features=max_features, sublinear_tf=True),
        LogisticRegression(C=c, class_weight="balanced", max_iter=5000),
    )


def evaluate(texts, labels, args):
    """Hold out a stratified test set and compare against a majority-class baseline."""
    x_train, x_test, y_train, y_test = train_test_split(
        texts, labels, test_size=args.test_size, stratify=labels, random_state=args.seed)
    model = build(args.min_df, args.max_features, args.c).fit(x_train, y_train)
    baseline = DummyClassifier(strategy="most_frequent").fit(x_train, y_train)
    predicted, base_predicted = model.predict(x_test), baseline.predict(x_test)

    folds = StratifiedKFold(n_splits=min(5, min(y_train.count(label) for label in LABELS)),
                            shuffle=True, random_state=args.seed)
    cv = cross_val_score(build(args.min_df, args.max_features, args.c), x_train, y_train,
                         cv=folds, scoring="f1_macro")

    print(classification_report(y_test, predicted, digits=3, zero_division=0))
    print("Confusion matrix (rows = true, columns = predicted):", list(LABELS))
    print(confusion_matrix(y_test, predicted, labels=list(LABELS)))
    metrics = {
        "testSize": len(y_test),
        "accuracy": round(accuracy_score(y_test, predicted), 4),
        "macroF1": round(f1_score(y_test, predicted, average="macro"), 4),
        "baselineAccuracy": round(accuracy_score(y_test, base_predicted), 4),
        "baselineMacroF1": round(f1_score(y_test, base_predicted, average="macro", zero_division=0), 4),
        "cvMacroF1Mean": round(float(cv.mean()), 4),
        "cvMacroF1Std": round(float(cv.std()), 4),
        "confusionMatrix": confusion_matrix(y_test, predicted, labels=list(LABELS)).tolist(),
    }
    print(f"\nHeld-out macro-F1 {metrics['macroF1']} vs majority baseline {metrics['baselineMacroF1']}"
          f" | {folds.n_splits}-fold CV macro-F1 {metrics['cvMacroF1Mean']} ± {metrics['cvMacroF1Std']}")
    return metrics


def export(model, texts, labels, metrics, args):
    vectorizer, classifier = model[0], model[-1]
    if list(classifier.classes_) != list(LABELS):
        sys.exit(f"Unexpected class order {classifier.classes_}")
    examples = texts[:: max(1, len(texts) // 8)][:8]
    probabilities = model.predict_proba(examples)
    payload = {
        "format": FORMAT,
        "trainedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "algorithm": "TF-IDF (1-2 word n-grams, sublinear tf, l2) + multinomial logistic regression",
        "dataset": {
            "name": args.dataset_name or Path(args.data).name,
            "examples": len(texts),
            "classCounts": {label: labels.count(label) for label in LABELS},
        },
        "classes": list(classifier.classes_),
        "vectorizer": {"lowercase": True, "ngramRange": [1, 2], "sublinearTf": True, "norm": "l2"},
        "terms": vectorizer.get_feature_names_out().tolist(),
        "idf": np.round(vectorizer.idf_, 8).tolist(),
        "coef": np.round(classifier.coef_, 8).tolist(),
        "intercept": np.round(classifier.intercept_, 8).tolist(),
        "metrics": metrics,
        # Checked by backend/test/sentiment.test.js so JS scoring matches scikit-learn.
        "parityExamples": [
            {"text": text, "probabilities": dict(zip(LABELS, np.round(row, 8).tolist()))}
            for text, row in zip(examples, probabilities)
        ],
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"Exported {len(payload['terms'])} features to {out} ({out.stat().st_size // 1024} KB)")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", required=True, help="PhraseBank .txt or CSV with text,label columns")
    parser.add_argument("--out", default=str(ROOT / "backend" / "models" / "sentiment-model.json"))
    parser.add_argument("--dataset-name", help="Name stored in the model metadata")
    parser.add_argument("--min-df", type=int, default=2, help="Ignore n-grams seen in fewer documents")
    parser.add_argument("--max-features", type=int, default=10000)
    parser.add_argument("--c", type=float, default=4.0, help="Inverse regularization strength")
    parser.add_argument("--test-size", type=float, default=0.2)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args(argv)

    texts, labels = load(args.data)
    print(f"Loaded {len(texts)} examples: " + ", ".join(f"{l}={labels.count(l)}" for l in LABELS))
    metrics = evaluate(texts, labels, args)
    # Metrics come from the held-out split; the exported model is refit on every example.
    export(build(args.min_df, args.max_features, args.c).fit(texts, labels), texts, labels, metrics, args)


if __name__ == "__main__":
    main()
