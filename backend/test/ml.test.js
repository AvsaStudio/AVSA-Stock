const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createSentimentModel, loadSentimentModel, tokenize } = require('../lib/sentimentModel');
const { robustZ, scoreSeries, summarizeSymbol } = require('../lib/anomaly');
const { createMarketService } = require('../services/marketService');
const generator = require('../dataGenerator');

// Trained by ml/sentiment/train.py on ml/sentiment/sample_headlines.csv; see ml/README.md.
const fixture = require('./fixtures/sentiment-model.fixture.json');

test('JavaScript sentiment scoring matches scikit-learn probabilities', () => {
  const model = createSentimentModel(fixture);
  assert.ok(fixture.parityExamples.length >= 5);
  for (const { text, probabilities } of fixture.parityExamples) {
    const result = model.predict(text);
    for (const [label, expected] of Object.entries(probabilities)) {
      assert.ok(Math.abs(result.probabilities[label] - expected) < 1e-5, `${label} for "${text}": ${result.probabilities[label]} vs ${expected}`);
    }
    assert.ok(result.score >= -1 && result.score <= 1);
  }
});

test('tokenizer follows scikit-learn rules and unknown text stays neutral-ish', () => {
  assert.deepEqual(tokenize("Q3 profit: AT&T's 10-K I/O x"), ['q3', 'profit', 'at', '10']);
  const result = createSentimentModel(fixture).predict('zzzz qqqq');
  assert.equal(result.knownTerms, 0);
  assert.ok(Math.abs(result.probabilities.negative + result.probabilities.neutral + result.probabilities.positive - 1) < 1e-9);
});

test('invalid or missing model files are ignored instead of crashing the API', () => {
  assert.equal(loadSentimentModel(path.join(__dirname, 'does-not-exist.json')), null);
  assert.throws(() => createSentimentModel({ format: 'other' }), /Unsupported/);
});

test('market service scores headlines with the model, including unrated Alpaca news', async () => {
  const sentimentModel = createSentimentModel(fixture);
  const provider = { snapshot: async () => ({ prices: [], news: [{ id: '1', symbol: 'AAPL', headline: 'Shares jump after earnings beat analyst expectations', sentiment: 'unrated', score: null }] }) };
  const service = createMarketService({ mode: 'alpaca', provider, generator, sentimentModel });
  const [item] = (await service.snapshot()).news;
  assert.equal(item.scoredBy, 'model');
  assert.ok(['negative', 'neutral', 'positive'].includes(item.sentiment));
  assert.ok(Number.isFinite(item.score));
  const sentiment = await service.sentiment();
  assert.equal(sentiment.available, true);
  assert.equal(sentiment.scoredBy, 'model');
  assert.equal(service.mlStatus().sentiment.loaded, true);

  const untrained = createMarketService({ mode: 'alpaca', provider, generator });
  assert.equal((await untrained.snapshot()).news[0].sentiment, 'unrated');
  assert.equal((await untrained.sentiment()).available, false);
});

test('robust z-score flags a price jump and volume spike but not normal noise', () => {
  assert.equal(robustZ(5, [5, 5, 5, 5]), 0);
  // Same values are asserted in ml/tests/test_ml.py so Python and JavaScript agree.
  assert.equal(robustZ(10, [1, 2, 3, 2, 1, 2, 3]), 5.396);
  assert.ok(Math.abs(robustZ(-0.004, [0.001, -0.002, 0.0005, 0, 0.0015, -0.001]) + 2.866625) < 1e-6);
  const points = Array.from({ length: 60 }, (_, i) => ({ timestamp: String(i), price: 100 + (i % 3) * 0.1, volume: 1000 + (i % 4) * 10 }));
  points[50] = { ...points[50], price: 112, volume: 9000 };
  const rows = scoreSeries(points, { window: 30 });
  const spike = rows.find((row) => row.timestamp === '50');
  assert.deepEqual(spike.flags, ['price-jump', 'volume-spike']);
  assert.ok(rows.filter((row) => Number(row.timestamp) < 50).every((row) => row.flags.length === 0));
});

test('anomaly summaries need enough history and report the latest point', async () => {
  assert.equal(summarizeSymbol('AAPL', [{ price: 1, volume: 1 }]).available, false);
  const service = createMarketService({ mode: 'demo', generator });
  const result = await service.anomalies({ window: 5 });
  assert.equal(result.method, 'robust-z');
  assert.equal(result.symbols.length, generator.SYMBOLS.length);
});
