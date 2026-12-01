const { randomUUID } = require('crypto');

/**
 * Fake Stock Data Generator
 * Simulates realistic market data for MVP phase
 */

const SYMBOLS = ['AAPL', 'TSLA', 'MSFT', 'GOOGL', 'AMZN', 'META', 'NVDA', 'JPM', 'GS', 'BAC'];

const BASE_PRICES = {
  AAPL: 187.22,
  TSLA: 248.50,
  MSFT: 415.80,
  GOOGL: 178.32,
  AMZN: 192.45,
  META: 552.14,
  NVDA: 875.39,
  JPM: 198.72,
  GS: 462.18,
  BAC: 37.84,
};

const COMPANY_NAMES = {
  AAPL: 'Apple Inc.',
  TSLA: 'Tesla Inc.',
  MSFT: 'Microsoft Corp.',
  GOOGL: 'Alphabet Inc.',
  AMZN: 'Amazon.com Inc.',
  META: 'Meta Platforms Inc.',
  NVDA: 'NVIDIA Corp.',
  JPM: 'JPMorgan Chase & Co.',
  GS: 'Goldman Sachs Group Inc.',
  BAC: 'Bank of America Corp.',
};

const NEWS_TEMPLATES = [
  (symbol, name) => `${name} reports strong Q2 earnings, beating analyst expectations`,
  (symbol, name) => `${name} announces new product launch, shares react`,
  (symbol, name) => `Analysts upgrade ${symbol} to Buy, raise price target`,
  (symbol, name) => `${name} CEO speaks at investor conference`,
  (symbol, name) => `${symbol} options activity surges ahead of earnings`,
  (symbol, name) => `${name} expands into new markets, stock rises`,
  (symbol, name) => `Federal Reserve comments impact ${symbol} trading`,
  (symbol, name) => `${name} partnership announcement drives pre-market gains`,
];

const SENTIMENTS = ['positive', 'negative', 'neutral'];

// In-memory price state (persists between calls in the same process)
const currentPrices = { ...BASE_PRICES };
const priceHistory = {};

SYMBOLS.forEach((s) => {
  priceHistory[s] = [];
});

// About 1 in 200 ticks per symbol is a "news shock": a 1.5-3% jump on heavy volume.
// Real markets have these fat-tailed moves; they give the anomaly detector something to find.
const SHOCK_PROBABILITY = 0.005;

function generatePriceMove(symbol) {
  const base = currentPrices[symbol];
  const volatility = base * 0.005; // 0.5% max move per tick
  const shock = Math.random() < SHOCK_PROBABILITY;
  const move = shock
    ? (Math.random() < 0.5 ? -1 : 1) * base * (0.015 + Math.random() * 0.015)
    : (Math.random() - 0.49) * volatility * 2; // slight upward bias
  const newPrice = Math.max(base + move, 1);
  const rounded = parseFloat(newPrice.toFixed(2));
  const change = rounded - base;
  const changePct = (change / base) * 100;

  currentPrices[symbol] = rounded;

  const tick = {
    symbol,
    name: COMPANY_NAMES[symbol],
    price: rounded,
    change: parseFloat(change.toFixed(2)),
    changePct: parseFloat(changePct.toFixed(2)),
    volume: shock ? Math.floor(Math.random() * 15000000) + 15000000 : Math.floor(Math.random() * 5000000) + 500000,
    timestamp: new Date().toISOString(),
  };

  // Keep last 100 ticks per symbol
  priceHistory[symbol].push(tick);
  if (priceHistory[symbol].length > 100) {
    priceHistory[symbol].shift();
  }

  return tick;
}

function generateAllPrices() {
  return SYMBOLS.map(generatePriceMove);
}

function generateSinglePrice(symbol) {
  if (!SYMBOLS.includes(symbol)) return null;
  return generatePriceMove(symbol);
}

function getPriceHistory(symbol, limit = 30) {
  const hist = priceHistory[symbol] || [];
  return hist.slice(-limit);
}

function getAllLatestPrices() {
  return SYMBOLS.map((symbol) => priceHistory[symbol].at(-1) || {
    symbol,
    name: COMPANY_NAMES[symbol],
    price: currentPrices[symbol],
    change: 0,
    changePct: 0,
    volume: 0,
    timestamp: new Date().toISOString(),
  });
}

function getTrendingSymbols() {
  return getAllLatestPrices().sort((a, b) => b.volume - a.volume).slice(0, 5);
}

function generateNews(count = 10, selectedSymbol) {
  const news = [];
  for (let i = 0; i < count; i++) {
    const symbol = selectedSymbol || SYMBOLS[Math.floor(Math.random() * SYMBOLS.length)];
    const template = NEWS_TEMPLATES[Math.floor(Math.random() * NEWS_TEMPLATES.length)];
    const sentiment = SENTIMENTS[Math.floor(Math.random() * SENTIMENTS.length)];
    const score = sentiment === 'positive' ? Math.random() * 0.5 + 0.5
      : sentiment === 'negative' ? -(Math.random() * 0.5 + 0.5)
        : (Math.random() - 0.5) * 0.4;

    news.push({
      id: randomUUID(),
      symbol,
      headline: template(symbol, COMPANY_NAMES[symbol]),
      sentiment,
      score: parseFloat(score.toFixed(3)),
      source: 'AVSA Stock Demo',
      timestamp: new Date(Date.now() - Math.random() * 3600000).toISOString(),
    });
  }
  return news.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
}

function generateMarketSummary() {
  return require('./lib/analytics').summarize(getAllLatestPrices());
}

module.exports = {
  SYMBOLS,
  COMPANY_NAMES,
  generateAllPrices,
  generateSinglePrice,
  getPriceHistory,
  getAllLatestPrices,
  getTrendingSymbols,
  generateNews,
  generateMarketSummary,
};
