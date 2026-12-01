const router = require('express').Router();
const market = require('../services/marketService');

router.get('/status', (_req, res) => {
  res.json({ success: true, data: market.mlStatus() });
});

router.get('/anomalies', async (_req, res, next) => {
  try { res.json({ success: true, data: await market.anomalies() }); } catch (err) { next(err); }
});

// Try the trained model on any headline: /api/ml/sentiment?text=Shares%20jump%20after%20earnings%20beat
router.get('/sentiment', (req, res) => {
  const text = typeof req.query.text === 'string' ? req.query.text.trim() : '';
  if (!text || text.length > 500) return res.status(400).json({ success: false, error: 'Provide text between 1 and 500 characters.' });
  if (!market.predictSentiment) return res.status(503).json({ success: false, error: 'No sentiment model is loaded. Train one with ml/sentiment/train.py.' });
  const { label, score, confidence, probabilities, knownTerms } = market.predictSentiment(text);
  res.json({ success: true, data: { text, label, score, confidence, probabilities, knownTerms } });
});

module.exports = router;
