const { summarize, sentiment } = require('../lib/analytics');
const anomaly = require('../lib/anomaly');
const { loadSentimentModel } = require('../lib/sentimentModel');

function unavailable(message) {
  return Object.assign(new Error(message), { status: 503 });
}

function createMarketService({ mode = 'demo', redis, cassandra, generator, provider = require('./alpacaService'), now = Date.now, sentimentModel = null }) {
  if (!['demo', 'kafka', 'alpaca'].includes(mode)) throw new Error('DATA_MODE must be demo, kafka or alpaca');
  let demoSnapshot;
  let nextTick = 0;
  let nextNews = 0;
  const scored = new Map();

  // With a trained model, every headline is scored by it, including Alpaca's unrated ones.
  function scoreNews(news) {
    if (!sentimentModel || !news) return news;
    return news.map((item) => {
      let result = scored.get(item.headline);
      if (!result) {
        const { label, score, confidence } = sentimentModel.predict(item.headline);
        result = { sentiment: label, score, confidence, scoredBy: 'model' };
        if (scored.size >= 500) scored.delete(scored.keys().next().value);
        scored.set(item.headline, result);
      }
      return { ...item, ...result };
    });
  }

  async function snapshot() {
    if (mode === 'alpaca') {
      const current = await provider.snapshot();
      return { ...current, news: scoreNews(current.news) };
    }
    let prices, news;
    if (mode === 'demo') {
      if (!demoSnapshot || now() >= nextTick) {
        prices = generator.generateAllPrices();
        nextTick = now() + 1000;
      } else prices = demoSnapshot.prices;
      if (!demoSnapshot || now() >= nextNews) {
        news = [...generator.generateNews(3), ...(demoSnapshot?.news || [])].slice(0, 30);
        nextNews = now() + 30000;
      } else news = demoSnapshot.news;
      demoSnapshot = { prices, news };
    } else {
      // The consumer owns these keys. The API never writes or fabricates pipeline data.
      [prices, news] = await Promise.all([redis.getAllPrices({ required: true }), redis.getNews({ required: true })]);
      if (!prices?.length) throw unavailable('Waiting for the market pipeline. No recent prices are available.');
      const newest = Math.max(...prices.map((p) => Date.parse(p.timestamp)));
      if (!Number.isFinite(newest) || now() - newest > 15000) throw unavailable('Market pipeline prices are stale.');
      news = news || [];
    }
    return { prices, news: scoreNews(news), summary: summarize(prices), source: mode, simulated: true, timestamp: new Date(now()).toISOString() };
  }

  async function history(symbol, limit) {
    if (mode === 'alpaca') return provider.history(symbol, limit);
    if (mode === 'demo') {
      await snapshot();
      return generator.getPriceHistory(symbol, limit);
    }
    return cassandra.getPriceHistory(symbol, limit, { required: true });
  }

  async function recentReport() {
    if (mode === 'alpaca') return provider.dailyReport();
    const current = await snapshot();
    const rows = await Promise.all(current.prices.map(async (tick) => {
      const ticks = await history(tick.symbol, 200);
      const values = ticks.length ? ticks : [tick];
      const prices = values.map((p) => p.price);
      return { symbol: tick.symbol, open: prices[0], close: prices.at(-1), high: Math.max(...prices), low: Math.min(...prices), volume: values.reduce((sum, p) => sum + p.volume, 0), tickCount: values.length };
    }));
    return { date: current.timestamp.slice(0, 10), generatedAt: current.timestamp, scope: 'recent', source: mode, simulated: true, marketSummary: current.summary, topHeadlines: current.news.slice(0, 5).map((n) => n.headline), symbolAnalytics: rows };
  }

  return {
    mode, snapshot, history, recentReport,
    async trending() { return [...(await snapshot()).prices].sort((a, b) => b.volume - a.volume).slice(0, 5); },
    async sentiment() {
      if (mode === 'alpaca' && !sentimentModel) return { available: false, overallLabel: 'Not rated', bySymbol: {} };
      const current = await snapshot();
      return { ...sentiment(current.news, generator.SYMBOLS), available: true, scoredBy: sentimentModel ? 'model' : 'generated' };
    },
    async anomalies(options = {}) {
      const settings = { ...anomaly.DEFAULTS, ...options };
      const { prices } = await snapshot();
      const results = await Promise.allSettled(prices.map((tick) => history(tick.symbol, 200)));
      return {
        method: 'robust-z', description: 'Log return and log volume vs. the median and MAD of the previous window',
        ...settings, source: mode, generatedAt: new Date(now()).toISOString(),
        symbols: prices.map((tick, i) => results[i].status === 'fulfilled'
          ? anomaly.summarizeSymbol(tick.symbol, results[i].value, settings)
          : { symbol: tick.symbol, available: false, error: results[i].reason?.status ? results[i].reason.message : 'History unavailable' }),
      };
    },
    mlStatus() {
      return { sentiment: sentimentModel ? sentimentModel.info : { loaded: false }, anomalies: { method: 'robust-z', ...anomaly.DEFAULTS } };
    },
    predictSentiment: sentimentModel ? (text) => sentimentModel.predict(text) : null,
  };
}

const market = createMarketService({
  mode: process.env.DATA_MODE || 'demo',
  redis: require('./redisService'),
  cassandra: require('./cassandraService'),
  generator: require('../dataGenerator'),
  sentimentModel: loadSentimentModel(),
});
module.exports = market;
module.exports.createMarketService = createMarketService;
