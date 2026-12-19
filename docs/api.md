# Local API

Every response includes `mode` and `requestId`. Trading results can be rejected even when HTTP is 200; inspect `result.status` and risk checks. Invalid requests return 400, local-access guards 403, unknown routes 404, dependency failures generally 503. Readiness is 503 until successful recent reconciliation. Liveness does not imply trading readiness.

All mutations require `Content-Type: application/json`, `X-Local-Action: confirm`, and a JSON object body (use `{}` when no fields are needed). Browser-origin requests are disabled. Bind only to localhost; do not reverse-proxy or publicly expose this unauthenticated interface.

| GET endpoint | Result / parameters |
| --- | --- |
| `/health` | Process liveness |
| `/ready` | DB and recent brokerage reconciliation status, stream connection states |
| `/status`, `/risk/status` | Persisted controls, configured limits, symbols, reconciliation time, Chicago reporting time |
| `/account` | Equity, cash, buying power, prior-close equity and account restrictions |
| `/positions` | Current authoritative broker positions |
| `/orders` | Local order intents and last reconciled status |
| `/trades` | Persisted actual fill activities |
| `/signals` | Signals and their last execution status |
| `/strategies` | Controlled validation strategy descriptor |
| `/strategy/backtest/config` | Backtest defaults, strategy version, and local NQ dataset identity |
| `/strategy/backtests?limit=50&offset=0` | Saved backtest summaries without the large trade ledger |
| `/strategy/backtests/:uuid` | One immutable saved run, including exact parameters, dataset SHA-256, and every modeled trade |
| `/strategy/runner` | Current runner settings/evaluations and `observation` virtual position, completed win/loss counts, estimated realized P&L and recent virtual trades for this settings version |
| `/strategy/runner/observations?limit=20` | Read-only settings-version list with virtual trade totals; maximum 100 versions |
| `/strategy/runner/observations/:version?limit=50&offset=0` | Version snapshot, completed-trade statistics, latest 90 close dates and paginated virtual ledger; maximum 100 rows per page |
| `/strategy/runner/observations/:version.csv` | Full virtual trade CSV for one version, up to 10,000 rows; no brokerage orders |
| `/execution/quality?limit=50&offset=0` | Latest platform order intents joined to saved risk-check prices and broker FILL activities; bounded to 100 rows per page |
| `/strategy/runner/replay/config` | Current saved runner settings, historical feed and replay defaults |
| `/strategy/runner/replays?limit=20` | Saved runner replay summaries |
| `/strategy/runner/replays/:uuid` | One saved runner replay with full trades and equity curve |
| `/strategy/runner/sweep/config` | Fixed 49-combination intraday search grid and default dates/costs |
| `/strategy/runner/sweeps?limit=20` | Saved runner parameter-search summaries |
| `/strategy/runner/sweeps/:uuid` | One saved train/holdout report and leading holdout trade ledger |
| `/strategy/runner/walk-forward/config` | Current runner snapshot and defaults for three-fold chronological validation |
| `/strategy/runner/walk-forwards?limit=20` | Saved walk-forward summaries |
| `/strategy/runner/walk-forwards/:uuid` | One saved report with all folds and selected holdout trades |
| `/performance` | Account equity change since previous close, not strategy attribution |
| `/clock` | Broker market clock, next open/close |
| `/calendar?start=2026-12-01&end=2026-12-31` | Trading sessions, holidays and early-close times from Alpaca |
| `/market/latest?symbol=QQQ` | Latest trade with timestamp and configured feed |
| `/market/bars?symbol=QQQ&start=2026-12-01&end=2026-12-02` | Historical bars and `nextPageToken`; use `pageToken` to continue |
| `/news/assessments` | Saved news assessments, outcomes, all-history directional scorecard, optional AI research, and observer status |
| `/paper/readiness` | Read-only runner and news paper execution prerequisites, blockers, and next actions |
| `/paper/acceptance/preflight` | Reconcile and check the paper account, market clock, QQQ quote and one-share budget without submitting an order |
| `/operations/alerts` | Read-only operational alerts for stale reconciliation, unresolved/aged orders, streams, runner bars/errors and position mismatch |
| `/operations/incidents?limit=30` | Persistent operational incidents with first/last seen, observation count and automatic resolution time |
| `/assistant/status` | Whether read-only AI chat is configured and its available capabilities |
| `/broker/orders?status=all` | Broker history page (max 500); `status=open/closed/all`, optional `until` |
| `/audit/decisions`, `/audit/risk` | Saved decisions and risk checks/context |
| `/audit/order-events`, `/audit/events` | Order transitions, controls, stream events and errors |
| `/audit/snapshots`, `/audit/sessions` | Account/position snapshots and process sessions |
| `/openapi.json` | Basic OpenAPI discovery specification |

Local collection endpoints accept `limit` (1–500, default 100) and `offset` (default 0). For broker order history, `until` is a timestamp boundary, not an opaque cursor. At timestamp ties or a 500-row boundary, use broker order IDs to verify completeness rather than assuming an exhaustive export.

| POST endpoint | Body / behavior |
| --- | --- |
| `/trading/start` | `{}`; reconcile then enable paper entries; refuses a kill switch or unknown intent |
| `/trading/stop` | `{}`; disable new entries |
| `/trading/kill-switch` | `{"enabled":true}`; persist kill switch and stop entries; false clears switch but does not restart |
| `/test/signals` | Controlled paper-only signal input below |
| `/positions/close` | Same signal input with action forced to `CLOSE_POSITION`; requires ID and symbol |
| `/orders/cancel` | `{"orderId":"broker UUID"}`; explicit cancel followed by reconciliation |
| `/orders/preview` | Paper order fields such as `{"symbol":"QQQ","action":"BUY","qty":1,"orderType":"limit","limitPrice":"500.00"}`; current risk checks, without saving a signal or submitting an order |
| `/reconcile` | `{}`; refresh orders, fill activities and portfolio snapshots |
| `/strategy/backtest` | `{"values":{...},"checks":false}`; validate, replay, and save the completed test in PostgreSQL |
| `/strategy/runner/replay` | `{ "from": "YYYY-MM-DD", "to": "YYYY-MM-DD", "startingCash": 10000, "slippageBps": 5, "feePerOrder": 0 }`; historical research using saved runner settings; no orders |
| `/strategy/runner/sweep` | Same date and cost fields as runner replay; search the fixed 49-pair grid with an earlier training period and later holdout; no orders or runner-setting changes |
| `/strategy/runner/walk-forward` | Same date and cost fields; three expanding training windows and disjoint later holdouts; no orders or runner-setting changes |
| `/paper/acceptance/record` | `{ "buySignalId": "uuid", "closeSignalId": "uuid" }`; verify both paper broker fills and a flat QQQ position |
| `/news/assessments/:uuid/analyze` | `{}`; optional on-demand AI research of saved headlines, requiring `OPENAI_API_KEY` in `.env`; never submits orders |
| `/assistant/chat` | `{ "messages": [{ "role": "user", "content": "What is the latest SPY news?" }] }`; AI chat response with `answer`, `sources`, and optional navigation or paper order draft `actions`; drafts never submit orders; requires the API key or an authorized ChatGPT connection |
| `/assistant/chatgpt/connect` | `{}` or `{ "clientId": "saved client ID" }`; start local ChatGPT OAuth sign-in, returning an OpenAI authorization URL |
| `/assistant/provider` | `{ "provider": "api_key" }` or `{ "provider": "chatgpt", "clientId": "saved client ID" }`; choose the chat provider |
| `/assistant/chatgpt/disconnect` | `{}`; revoke the selected ChatGPT session when possible and clear its locally saved tokens |

Successful backtests are saved automatically. Each record includes the active paper/live environment label, strategy ID and version, all validated parameters, dataset metadata and SHA-256, metrics, comparison runs, optional robustness checks, and the full trade ledger. Invalid or interrupted tests are not saved as completed runs. History is immutable through the API: there are no update or delete routes.

New runner replay, search and walk-forward records include `dataset.quality` with per-session expected/observed minute counts, missing minutes, complete five-minute candles, gap lengths and early-close flags, plus `dataset.calendarSha256`. Old saved runs may not contain those fields. The quality status is diagnostic; it does not filter or alter simulated trades.

New runner research runs also use the Alpaca calendar to exclude bars after an early close and schedule forced exits five minutes before that close. Older saved runs retain their original model version and results. Observe-mode trade estimates are separate from actual brokerage fills and account performance.

`GET /strategy/runner` now also returns `observation.spreadPnl`, `spreadPriced`, `passiveHoldPnl` and `dataRecovery`. Spread-aware results count only completed virtual trades with fresh bid/ask quotes at both ends. Paper decisions require a complete latest candle from live stream bars even when older warmup bars were recovered from historical data.

The observation version detail also returns `activity` counts and up to eight common `action`/`outcome`/`reason` groups from persisted runner evaluations. `/execution/quality` is read-only and uses the active account mode. Positive `driftBps`/`driftUsd` indicates adverse price movement from the risk-check trade price to fill VWAP. Missing prices and unfilled orders have null drift. This comparison is not an NBBO best-execution measure.

## Controlled input

```json
{
  "id": "d0d956b8-3772-4eca-8075-1a418d01cc50",
  "symbol": "QQQ",
  "action": "BUY",
  "qty": 1,
  "orderType": "limit",
  "limitPrice": "500.00",
  "reason": "Explicit paper lifecycle validation"
}
```

The displayed price is an example, not a recommendation or current quote. Obtain a fresh price and choose your own test limit.

`id` is a caller-generated UUID and is the idempotency key. `action` is BUY, SELL, HOLD, REDUCE_POSITION or CLOSE_POSITION. `qty` is a positive integer except for HOLD/CLOSE_POSITION; CLOSE_POSITION derives the whole-share quantity from the current broker position. SELL and REDUCE_POSITION both reduce an existing long holding and cannot create a short. `orderType` defaults to market; limit requires a positive decimal string with at most two decimal places. Only DAY orders and regular market hours are supported. `reason` defaults to an explicit test label. Optional `timestamp` must be fresh; strategy identity/version and metadata are generated internally. Clients cannot supply their own portfolio, price or risk approvals.

Use a fresh UUID for each genuinely new signal, and the same UUID when retrying the same request after a lost HTTP response. A duplicate signal returns its stored record; it does not execute again. Do not use new IDs to bypass an unknown submission.

## Dashboard API

The browser uses `/api/*` paths on the same origin. Existing unprefixed routes remain available for scripts and old links. `GET /api/dashboard` returns recent snapshots, orders, signals, controls, broker clock/quote, stream states, the first 100 journal trades, and `allocation`: current broker holdings grouped by verified fill source with known held exposure against the portfolio limit. Unmatched inventory is marked unverified. Open buy orders are excluded from the allocation display and still count in the execution risk check. `GET /api/journal` returns the full derived FIFO journal for inspection and CSV export. `GET /api/audit/signals/:uuid` returns one signal's decisions, risk evaluations, order events and fills. Credentials and account IDs are omitted from dashboard responses.

The dashboard is a static SvelteKit build served by the Node API. The UI is not allowed to bypass the paper-only engine, risk checks, or order idempotency. Same-origin browser requests are accepted; cross-origin requests are rejected. Localhost access is still required.

## Editable paper operating settings

`GET /api/settings` returns active values, saved overrides, a pending-restart flag, and the allowed key list. `POST /api/settings` accepts `{"values":{"MAX_ORDER_VALUE":250,"SYMBOLS":"QQQ,SPY"}}` with the usual local-action confirmation header. Allowed keys are `MAX_ORDER_VALUE`, `MAX_POSITION_VALUE`, `MAX_PORTFOLIO_EXPOSURE`, `MAX_DAILY_LOSS`, `MAX_TRADES_PER_DAY`, `MAX_DATA_AGE_SECONDS`, `SYMBOLS`, `MARKET_DATA_FEED`, `BAR_TIMEFRAME`, and `RECONCILE_INTERVAL_MS`. The startup validator checks all edits. Saving stops entries and persists the settings in PostgreSQL; `npm start` applies them and clears the pending flag. Entry enablement is refused until restart. Credentials, the active mode, network binding, and database URL cannot be edited through this endpoint. Settings are stored for the active environment.

## Active account switch

`GET /api/paper/overview` and `GET /api/live/overview` provide read-only account, position and open-order snapshots. `POST /api/trading/environment` with `{"mode":"paper"}` or `{"mode":"live"}` and `X-Local-Action: confirm` changes the active environment after validation, then restarts the app. It stops entries and refuses a switch with open or unresolved orders on either account. Live mode requires distinct live credentials, `LIVE_TRADING_ENABLED=true`, and all six explicit `MAX_*` values. It does not enable live order endpoints.
