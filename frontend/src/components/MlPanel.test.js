import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import MlPanel from './MlPanel';
import { getJson } from '../api';
jest.mock('../api', () => ({ getJson: jest.fn() }));

let container, root;
const anomalies = {
  method: 'robust-z', window: 30, threshold: 3.5, source: 'demo',
  symbols: [
    { symbol: 'AAPL', available: true, scored: 60, flaggedCount: 1, latest: { returnZ: 4.2, volumeZ: 5.1, flags: ['price-jump', 'volume-spike'] }, recent: [{ flags: ['price-jump'], returnPct: 2.1, timestamp: '2026-12-01T15:00:00Z' }] },
    { symbol: 'MSFT', available: false, points: 3 },
  ],
};
const routes = (model) => (path) => {
  if (path === '/api/ml/status') return Promise.resolve({ sentiment: model, anomalies: { method: 'robust-z' } });
  if (path === '/api/ml/anomalies') return Promise.resolve(anomalies);
  if (path.startsWith('/api/ml/sentiment')) return Promise.resolve({ label: 'negative', score: -0.8, confidence: 0.85, knownTerms: 4 });
  return Promise.reject(new Error(`unexpected ${path}`));
};
beforeEach(() => { container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); getJson.mockReset(); });

test('explains how to train when no sentiment model is loaded and lists flagged symbols', async () => {
  getJson.mockImplementation(routes({ loaded: false }));
  await act(async () => { root.render(<MlPanel />); });
  expect(container.textContent).toContain('No model trained yet');
  const row = container.querySelector('tr.ml-flagged');
  expect(row.textContent).toContain('AAPL');
  expect(row.textContent).toContain('price-jump');
  expect(container.querySelector('input')).toBeNull();
  expect(container.querySelector('a.ml-report-link').getAttribute('href')).toBe('/ml-report.html');
});

test('shows model metrics and scores a typed headline', async () => {
  getJson.mockImplementation(routes({ loaded: true, algorithm: 'TF-IDF + LR', trainedAt: '2026-12-01T00:00:00Z', dataset: { name: 'PhraseBank', examples: 2264 }, metrics: { macroF1: 0.86, baselineMacroF1: 0.25 } }));
  await act(async () => { root.render(<MlPanel />); });
  expect(container.textContent).toContain('86.0%');
  const input = container.querySelector('input');
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  act(() => { setValue.call(input, 'Shares fall after guidance cut'); input.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(getJson).toHaveBeenCalledWith('/api/ml/sentiment?text=Shares%20fall%20after%20guidance%20cut');
  expect(container.textContent).toContain('negative');
});
