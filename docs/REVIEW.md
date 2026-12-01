# AVSA Stock verification and remaining setup

Updated December 1, 2026.

## December 1, 2026 update

- **Live site finding:** the Netlify deploy at avsastock.netlify.app serves the same bundle as the local `frontend/build` (`main.c44672a3.js`), and that bundle calls `http://localhost:4000`. Visitors therefore see no market data. The fix is in README "Deployment structure": deploy the API, set `REACT_APP_API_URL`, redeploy. A `prebuild` check now stops hosted builds without an `https://` API URL.
- **Machine learning added:**
  - Headline sentiment: scikit-learn training script with JSON export and a JavaScript scorer. The backend test checks the JavaScript probabilities against scikit-learn's to 1e-5.
  - Robust z-score anomaly detection: API route and dashboard panel.
  - Python evaluation of the anomaly detector against an Isolation Forest, using injected anomalies.
  - The demo generator emits rare price/volume shocks.
- **Checks run:**
  - 13 backend tests (`npm --prefix backend test`).
  - 4 frontend tests.
  - Production build into a temporary folder; `frontend/build` was left unchanged.
  - 3 Python tests (scikit-learn 1.9, Python 3.13).
  - Manual demo-mode API run: `/api/ml/status`, `/api/ml/anomalies` and `/api/ml/sentiment` with the fixture model.
- **Not yet done:**
  - No production sentiment model is committed. Training needs the Financial PhraseBank (or other labeled data) downloaded to `ml/data/`; see [ml/README.md](../ml/README.md).
  - The anomaly evaluation has run on synthetic data only. Real-data runs need Alpaca keys and `npm --prefix backend run export:history`.
  - The ML panel has not been checked in a browser at mobile width.


## Implemented

- One backend listener, shared snapshots for REST and WebSocket clients, and explicit demo/Kafka/Alpaca modes.
- Kafka consumers own the pipeline price/news cache. The API refuses missing/stale pipeline data instead of generating replacements.
- Alpaca IEX adapter with server-only credentials, batched/cached snapshots, history, headlines, rate-limit handling, setup instructions and a connection-check command.
- Shared Redis helpers with connection timeouts, cooldowns and required-service errors; Cassandra connection initialization is shared and keyspace names are validated.
- Consistent cached news and summaries, deduplicated news IDs, bounded chart history, request cancellation, reconnect cleanup and error/retry UI.
- Responsive dashboard columns, horizontally scrollable stock tables and keyboard-accessible symbol selection.
- Separate Airflow initialization, scheduler and webserver; constrained Python dependency image; PostgreSQL readiness; no silent random-report or failed-upload success paths.
- Daily pipeline reports aggregate all stored pages, use New York dates and share the frontend report shape. Reports explicitly describe stored data; they do not claim complete exchange coverage.
- Spark container profile, persistent checkpoints, finalized windows and monotonic Redis updates. The analytics API and pipeline panel expose the output. Spark requires several minutes of continuous input before finalized results appear.
- Clean process shutdown and service readiness checks in the launch script. `--all` starts the simulated pipeline and Spark; containers remain until explicitly stopped.
- Removed unused imports/dependencies and redundant cache/publisher labels. Node 22 is consistent across package metadata and Render configuration.

## Checks completed

- Backend automated tests: seven passing tests covering all documented REST routes, WebSocket snapshots, invalid requests, source consistency, pipeline outages and the Alpaca adapter.
- Frontend automated tests: two passing tests covering snapshot/news replacement, error recovery, REST fallback, reconnect and unmount cleanup.
- Frontend production build passes.
- Browser: stock selection, analytics navigation and mobile dashboard checked; no page-wide horizontal overflow at a 390-pixel viewport. The equities table scrolls within its own container.
- Docker Compose (including streaming profile), shell and Python syntax checks pass.

## Not yet verified / needs your setup

- **Live Alpaca connection:** create the account and enter keys locally; follow [Market data setup](MARKET_DATA_SETUP.md). No keys were printed or committed.
- **Full container integration:** Docker CLI exists but its daemon is unavailable here. Airflow/Spark images, scheduled runs, real Redis/Cassandra reconnect behavior and container restart recovery have not been executed. Syntax/configuration checks do not prove these runtime integrations.
- **Dependency audit:** external npm audit was not run because network approval was declined. No vulnerability-free claim is made. Existing container/dependency versions still need a security/update review before public production use.
- **Deployment:** the frontend is published on Netlify (see the update above); no backend deployment was performed or verified. Real-data mode is separate from the simulated Kafka pipeline. Public redistribution requires provider permissions appropriate to the intended use.

## Reproduce checks

```bash
npm --prefix backend test
CI=true npm --prefix frontend test -- --watchAll=false --runInBand
CI=true npm --prefix frontend run build
bash -n start.sh
docker compose -f docker/docker-compose.yml --profile streaming config --quiet
```

With a working Docker installation: run `./start.sh --all`, then inspect `docker compose -f docker/docker-compose.yml --profile streaming ps` and logs. Verify prices/history, wait for Spark window outputs, and trigger the Airflow DAG for a date with stored data. A day without stored ticks deliberately fails instead of creating a fake report.
