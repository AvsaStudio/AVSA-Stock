import React, { useState } from 'react';
import { useResource } from '../hooks/useResource';
import { getJson } from '../api';

const LABEL_COLOR = { positive: '#00d4a0', negative: '#ff4d4d', neutral: '#6c8ebf' };
const pct = (value) => (Number.isFinite(value) ? `${(value * 100).toFixed(1)}%` : '—');

export default function MlPanel({ onSelectSymbol, onOpenReport }) {
  const status = useResource('/api/ml/status', 60000);
  const anomalies = useResource('/api/ml/anomalies', 15000);
  const model = status.data?.sentiment;

  return (
    <section className="stream-panel ml-panel" aria-label="Machine learning">
      <h2>MACHINE LEARNING</h2>
      <p className="ml-muted">
        <a className="ml-report-link" href={`${process.env.PUBLIC_URL || ''}/report/`} onClick={(event) => { if (onOpenReport) { event.preventDefault(); onOpenReport(); } }}>View the full interactive report →</a>
        {' '}Model accuracy, mistakes, the words the model relies on, and how the anomaly detector compares with an Isolation Forest.
      </p>

      <h3>Headline sentiment model</h3>
      {status.error && <p role="alert">{status.error} <button onClick={status.retry}>Retry</button></p>}
      {model?.loaded && (
        <>
          <p>{model.algorithm}</p>
          <p className="ml-muted">
            Trained {model.trainedAt?.slice(0, 10)} on {model.dataset?.examples?.toLocaleString()} sentences ({model.dataset?.name}).
            {model.metrics && <> Held-out macro-F1 <strong>{pct(model.metrics.macroF1)}</strong> vs. {pct(model.metrics.baselineMacroF1)} for always guessing the most common label.</>}
          </p>
          <TryHeadline />
        </>
      )}
      {status.data && !model?.loaded && (
        <p className="ml-muted">No model trained yet. Run <code>ml/sentiment/train.py</code> (see <code>ml/README.md</code>), then restart the backend. Until then, demo headlines use generated scores.</p>
      )}

      <h3>Unusual moves</h3>
      {anomalies.error && <p role="alert">{anomalies.error} <button onClick={anomalies.retry}>Retry</button></p>}
      {anomalies.data && <AnomalyTable data={anomalies.data} onSelectSymbol={onSelectSymbol} />}
    </section>
  );
}

function TryHeadline() {
  const [text, setText] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  async function submit(event) {
    event.preventDefault();
    if (!text.trim()) return;
    setError(null);
    try { setResult(await getJson(`/api/ml/sentiment?text=${encodeURIComponent(text.trim())}`)); }
    catch (err) { setResult(null); setError(err.message); }
  }
  return (
    <form className="ml-try" onSubmit={submit}>
      <label htmlFor="ml-headline">Try a headline</label>
      <div>
        <input id="ml-headline" value={text} maxLength={500} placeholder="e.g. Shares fall after the company cuts guidance" onChange={(e) => setText(e.target.value)} />
        <button type="submit">Score</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {result && (
        <p aria-live="polite">
          <strong style={{ color: LABEL_COLOR[result.label] }}>{result.label}</strong>
          {' '}· score {result.score > 0 ? '+' : ''}{result.score.toFixed(2)} · {pct(result.confidence)} confident
          {result.knownTerms === 0 && ' · none of these words were in the training data'}
        </p>
      )}
    </form>
  );
}

function AnomalyTable({ data, onSelectSymbol }) {
  const ready = data.symbols.filter((s) => s.available);
  return (
    <>
      <p className="ml-muted">
        Each new {data.source === 'alpaca' ? 'one-minute bar' : 'tick'} is compared with the previous {data.window}: robust z-score of the log return and log volume (median/MAD). |z| ≥ {data.threshold} is flagged.
      </p>
      {!ready.length && <p>Collecting history… the first scores appear after {data.window + 2} points.</p>}
      {ready.length > 0 && (
        <div className="ml-table-wrap">
          <table className="ml-table">
            <thead>
              <tr><th scope="col">Symbol</th><th scope="col">Return z</th><th scope="col">Volume z</th><th scope="col">Flagged</th><th scope="col">Most recent flag</th></tr>
            </thead>
            <tbody>
              {ready.map((s) => (
                <tr key={s.symbol} className={s.latest.flags.length ? 'ml-flagged' : undefined}>
                  <th scope="row"><button className="symbol-button" onClick={() => onSelectSymbol?.(s.symbol)}>{s.symbol}</button></th>
                  <td>{s.latest.returnZ.toFixed(1)}</td>
                  <td>{s.latest.volumeZ.toFixed(1)}</td>
                  <td>{s.flaggedCount} / {s.scored}</td>
                  <td>{s.recent[0] ? `${s.recent[0].flags.join(', ')} (${s.recent[0].returnPct > 0 ? '+' : ''}${s.recent[0].returnPct.toFixed(2)}%) at ${new Date(s.recent[0].timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.symbols.filter((s) => s.error).map((s) => <p key={s.symbol} role="alert">{s.symbol}: {s.error}</p>)}
    </>
  );
}
