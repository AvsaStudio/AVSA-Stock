const fs = require('fs');
const path = require('path');

/**
 * Scores headlines with a model trained by ml/sentiment/train.py.
 *
 * The JSON file holds a TF-IDF vocabulary and logistic-regression weights.
 * This file repeats scikit-learn's inference steps so the API needs no Python:
 *   lowercase -> tokens (2+ word characters) -> 1-2 word n-grams
 *   -> sublinear term frequency x IDF -> L2 normalization -> softmax(W·x + b)
 */
const FORMAT = 'avsa-tfidf-logreg/1';
const DEFAULT_PATH = path.join(__dirname, '..', 'models', 'sentiment-model.json');
// Python's (?u)\b\w\w+\b: runs of 2+ letters, digits or underscores.
const TOKEN = /[\p{L}\p{N}_]{2,}/gu;

function tokenize(text) {
  return String(text).toLowerCase().match(TOKEN) || [];
}

function ngrams(tokens, [min, max]) {
  const grams = [];
  for (let n = min; n <= max; n++) {
    for (let i = 0; i + n <= tokens.length; i++) grams.push(tokens.slice(i, i + n).join(' '));
  }
  return grams;
}

function createSentimentModel(model) {
  if (model?.format !== FORMAT) throw new Error(`Unsupported sentiment model format: ${model?.format}`);
  const { classes, terms, idf, coef, intercept, vectorizer } = model;
  if (!['negative', 'neutral', 'positive'].every((label) => classes.includes(label))) throw new Error('Sentiment model must have negative, neutral and positive classes');
  if (idf.length !== terms.length || coef.some((row) => row.length !== terms.length)) throw new Error('Sentiment model weights do not match its vocabulary');
  const index = new Map(terms.map((term, i) => [term, i]));

  function vectorize(text) {
    const counts = new Map();
    for (const gram of ngrams(tokenize(text), vectorizer.ngramRange)) {
      const i = index.get(gram);
      if (i !== undefined) counts.set(i, (counts.get(i) || 0) + 1);
    }
    const weights = [...counts].map(([i, count]) => [i, (vectorizer.sublinearTf ? 1 + Math.log(count) : count) * idf[i]]);
    const norm = Math.hypot(...weights.map(([, w]) => w));
    return norm ? weights.map(([i, w]) => [i, w / norm]) : weights;
  }

  function predict(text) {
    const features = vectorize(text);
    const logits = classes.map((_, k) => features.reduce((sum, [i, w]) => sum + w * coef[k][i], intercept[k]));
    const top = Math.max(...logits);
    const exps = logits.map((z) => Math.exp(z - top));
    const total = exps.reduce((a, b) => a + b, 0);
    const probabilities = Object.fromEntries(classes.map((label, k) => [label, exps[k] / total]));
    const label = classes[logits.indexOf(top)];
    return {
      label,
      // -1 (certainly negative) to +1 (certainly positive), the scale the dashboard already uses.
      score: Number((probabilities.positive - probabilities.negative).toFixed(3)),
      confidence: Number(probabilities[label].toFixed(3)),
      probabilities,
      knownTerms: features.length,
    };
  }

  const info = {
    loaded: true,
    algorithm: model.algorithm,
    trainedAt: model.trainedAt,
    dataset: model.dataset,
    features: terms.length,
    metrics: model.metrics && {
      accuracy: model.metrics.accuracy, macroF1: model.metrics.macroF1,
      baselineMacroF1: model.metrics.baselineMacroF1, cvMacroF1Mean: model.metrics.cvMacroF1Mean, testSize: model.metrics.testSize,
    },
  };
  return { predict, info };
}

/** Returns null when no model has been trained yet, so the API keeps working without one. */
function loadSentimentModel(file = process.env.SENTIMENT_MODEL_PATH || DEFAULT_PATH) {
  if (!fs.existsSync(file)) return null;
  try {
    return createSentimentModel(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (err) {
    console.warn('[Sentiment model]', `Ignoring ${file}: ${err.message}`);
    return null;
  }
}

module.exports = { createSentimentModel, loadSentimentModel, tokenize, ngrams };
