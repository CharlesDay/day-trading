# Nasdaq paper trading platform

A single-repository JavaScript/Node.js modular monolith for controlled, auditable Alpaca paper trading and local strategy research. PostgreSQL is the only supporting service. The news page offers optional, on-demand AI research on saved evidence; it cannot submit orders or alter rule verdicts. An AI chat bubble can answer questions using news, saved assessments, market status, trade outcomes, and backtests, navigate the dashboard, and prepare paper drafts for explicit review. No cloud infrastructure or app authentication is included. The local dashboard is built with SvelteKit and Tailwind.

**Paper brokerage connectivity is working. The buy/close acceptance round trip is pending market hours. Live order controls are deliberately unavailable.**

## Start locally

Prerequisites: Docker Desktop with Compose; Node.js 24 for host-side development/tests.

```sh
cd /Users/user/projects/day-trading
cp .env.example .env
# Add ALPACA_PAPER_KEY and ALPACA_PAPER_SECRET to .env (never commit it).
docker compose up --build
```

The management API is at `http://127.0.0.1:3000`. PostgreSQL is published only to localhost on port 5432. Use `APP_PORT` and `POSTGRES_PORT` environment variables to change host mappings. Container application port remains 3000. If developing on the host with another database port, update `DATABASE_URL` accordingly.

With blank credentials the application starts in an explicit degraded state: `/health` is 200, `/ready` is 503, trading stays stopped, and no brokerage connections are made. With valid credentials it reconciles and connects streams, but **still starts stopped**. Migrations run automatically while holding the executor lock.

Get paper keys from Alpaca's Trading Dashboard in **Paper Trading** mode. Set `ALPACA_PAPER_KEY` and `ALPACA_PAPER_SECRET` for paper trading. Live keys are separate and optional until you connect the live account. Resetting a paper account may require new keys; changing account IDs requires a separate database to keep history isolated. See [Alpaca paper trading](https://docs.alpaca.markets/us/docs/paper-trading).

```sh
npm ci
npm run check
npm test
# Optional host development, with Compose PostgreSQL running:
npm run dev
```

Do not run the host engine and container engine against the same database concurrently. The second executor will refuse to start.

## Validate the lifecycle

Read-only paper connectivity check (requires credentials, never submits orders):

```sh
PAPER_INTEGRATION=true npm run test:paper
```

Explicit paper-order acceptance test (submits one QQQ share, waits for fill, closes it, stops entries):

```sh
PAPER_ORDER_TEST=true TRADING_MODE=paper npm run test:paper:orders
```

This second command requires a running API and a dedicated paper account with no positions or open orders. It refuses non-paper servers. It skips if the market is closed and reports that actual execution remains untested. On timeout or an ambiguous result, it stops new entries and reports the IDs; inspect existing orders and positions before any further action. It does not silently cancel or liquidate a partly completed test. Market fills are not price-guaranteed; use manual limit signals for bounded entry prices.

When the round trip completes, the app verifies both broker fills and the flat QQQ position, then records the acceptance for the active paper account. Check `GET /api/paper/acceptance` for its status. Both paper entry paths require this recorded gate: the parameter runner also needs `PAPER_STRATEGY_ENABLED=true`, and the reviewed news proposal path needs `NEWS_PAPER_EXECUTION_ENABLED=true` in the ignored `.env` followed by `npm start`. Approval of a news proposal alone never places an order. See [news and trend observer](docs/news-intelligence.md).

The Overview page now has a **Paper execution acceptance** guide. Its preflight checks the active paper account, clock, QQQ price, runner state, open orders, and one-share risk budget. During market hours, explicitly click **Submit paper buy**, wait for the recorded broker fill, click **Submit paper close**, then **Record acceptance** after the broker reports a flat QQQ position. Each step is separate. Signal IDs are saved in the browser so a reload or uncertain response can be inspected and retried with the same ID. The guide stops new entries after the buy request; it does not automatically close a position. A failed or ambiguous step requires inspecting Orders and Signals before proceeding.

The Overview page includes **Paper trading readiness**. It checks broker reconciliation, the acceptance round trip, entry controls, unresolved orders, market hours, the runner's ticker and mode, market stream, and the separate runner/news `.env` gates. Each path shows its next setup action. The news path still requires review and an explicit paper submit click; the readiness view never places orders.

The **Strategy runner** page includes a historical replay of the runner's current five-minute signal rules. It loads up to 31 days of Alpaca one-minute bars, models next-minute fills, whole-share sizing, slippage and fees, and saves a dataset hash and full trade ledger. It is research only; the actual paper risk checks and broker fill behavior are not simulated. See [the runner guide](docs/parameter-runner.md).

**Observe mode** now follows a virtual position across live market bars and records estimated entries, exits, wins, losses and realized P&L for the current settings version. Its gross estimate uses the latest market trade at observation time, with no brokerage order, slippage, fees or risk execution. Saving runner settings starts a fresh virtual position; historical versions remain stored. The runner's paper and virtual exit schedule uses the broker's session close, so an early-close day advances the exit to five minutes before close. New replay, search and walk-forward runs use the saved market calendar for the same early-close schedule; older runs are unchanged.

Observation results now also show a spread-aware estimate when fresh bid and ask quotes exist at both ends of a virtual trade, plus a labeled continuous-hold price comparison. These figures are estimates, not broker fills or a proof of profitability. The runner can rebuild missing same-session warmup bars from Alpaca historical minutes after a restart or stream gap. **Paper mode still requires every minute of the latest decision candle to come from the live stream**; restored candles can never trigger an immediate paper order. The runner page shows recovery status and errors.

The runner page also keeps a read-only history of settings versions and their Observe results. Select a version to see daily virtual P&L, win rate, average trade, profit factor, realized drawdown and a paginated trade ledger, or download that version's full CSV. Changing settings retires any still-open virtual position from the old version without counting it as a completed win or loss. Earlier configuration events are imported where available; very old versions may have trades but no recoverable settings snapshot.

The version report now includes a **decision funnel**: total evaluated candles, buy and close proposals, holds, errors, paper signals and the most common recorded reasons. It helps explain why an observed strategy has few or no trades without implying that every proposal became an order.

**Orders → Execution quality** joins each platform order with its saved decision trade price and deduplicated Alpaca fill activities. It shows fill quantity, VWAP, partial or unfilled status, time from local intent to first fill, and adverse or favorable decision-to-fill price movement. The summary covers the displayed page and separates missing benchmarks and audit issues. This is a diagnostic comparison, not NBBO execution slippage: an IEX decision trade and Alpaca's simulated paper fill can use different prices. [Alpaca account activities](https://docs.alpaca.markets/us/docs/account-activities) · [Paper trading assumptions](https://docs.alpaca.markets/us/docs/paper-trading)

Optional critical-incident and app-down notifications can be sent to a generic HTTPS JSON webhook. Put `ALERT_WEBHOOK_URL` in the ignored `.env`, then run `npm start`; the same command starts a small watchdog container only when the URL is configured. The payload contains event code, severity and timestamp, not account balances, positions, credentials or incident detail. See [operations](docs/operations.md). If the entire computer or Docker host is off, this local watchdog cannot send; use an independent uptime monitor for that case.

New runner research runs also include a **minute-bar coverage** report. It compares the selected feed with Alpaca's regular-session calendar, accounts for early closes, counts incomplete five-minute candles and highlights sparse sessions. A missing IEX minute can mean there was no IEX trade; inspect coverage before interpreting a replay or ranking. Older saved runs show that coverage was not recorded.

The same page now has **Runner parameter search**. It compares 49 bounded short/long average pairs on earlier sessions, ranks only combinations with at least three completed training trades, and displays later-session results for the ten training leaders alongside the current saved settings. It saves the dataset hash, grid, split and results. This is a research comparison; it never changes runner settings or submits orders.

**Runner walk-forward validation** repeats that 49-setting search across three expanding training windows. Each winner is tested on its own later, nonoverlapping holdout and compared with the unchanged saved runner settings. It stores every fold, the dataset hash and selected holdout trades. Pooled modeled P&L sums separate holdouts, not a continuous account balance; rerunning with changes after seeing results can still overfit. No runner settings or orders change.

New runner searches also show the training leader's holdout trade ledger and replay that same holdout with 5, 10 and 20 extra basis points of adverse slippage. The saved runner pair is shown under the same cost assumptions. These checks expose cost sensitivity; they do not add independent data or change the ranking. Older saved searches retain their original results.

**Overview → Operations attention** summarizes stale reconciliation, unresolved intents, aged working orders, disconnected streams during market hours, delayed runner bars, recent runner errors and runner position discrepancies. It links to the relevant dashboard section and never cancels or submits an order.

The engine now records operational incidents every 30 seconds even when the browser is closed. The Overview panel shows when each issue first appeared, how often it was observed and when it cleared. This history is local to the active paper/live mode; optional external notices require `ALERT_WEBHOOK_URL`.

Use **`npm run backup`** to create a private, ignored PostgreSQL archive in `backups/` and verify its checksum and archive listing. **`npm run backup:verify`** checks the latest archive again, and **`npm run backup:restore-test`** restores it into a disposable database, checks migration history, then removes only that temporary database. These commands do not stop trading or change the active database. See [backup and recovery](docs/backups.md).

For step-by-step operations, partial fills, cancellations, shutdown, and recovery, see [the runbook](docs/operations.md). Full endpoint details and examples are in [the API guide](docs/api.md), with a basic discovery schema at `/openapi.json`.

## AI chat

Click **Ask AI** in the lower right of the dashboard. The assistant can fetch up to five recent Alpaca headlines or saved news assessments per tool call, read the market clock and active mode, summarize the recorded trade journal, and open a dashboard section. If explicitly asked, it can prepare a paper order draft for an allowed ticker. The draft opens the existing review form with an empty limit price; no order is sent until you choose a price and explicitly submit through the normal risk engine. The assistant cannot submit, cancel, approve, or close orders; change settings; or switch accounts. Chat history stays in the current browser session and is cleared on reload. Messages and any fetched tool data, including journal summaries when requested, are sent to OpenAI through the Responses API with `store: false`. Broker credentials, account balances, and positions are not included in its tools. The model can make mistakes, so inspect the cited source and dashboard before acting.

For API billing, add `OPENAI_API_KEY` to the ignored `.env` file and restart with `npm start`. To use an eligible ChatGPT Plus or Pro plan instead, open the chat's **⚙ AI connection** panel and click **Continue with ChatGPT**. The app opens OpenAI's authorization page, then receives the callback at `http://127.0.0.1:<APP_PORT>/auth/callback`. The approved connection becomes the active chat provider; you can switch back to the API key, add another account, or disconnect in the same panel. The ChatGPT plan path uses streaming responses and your account's available model. It has plan usage limits and does not grant access to ChatGPT conversations. OAuth credentials stay in a protected Docker volume (or `./.local/chatgpt` for host development), never in browser storage, `.env`, or Git. Actual sign-in requires you to authorize the app at OpenAI; automated tests use mocked tokens.

The assistant can also read up to five recent saved backtest summaries, including simulated returns and parameter-search training versus later-period results. It never treats backtests as actual account profits.

The paper order review form has **Preview risk**. It reads current quote, account, positions, open orders, market clock, and local controls, then displays each existing hard risk check. It does not write a signal or submit an order. The preview can become stale; clicking **Submit paper order** reconciles and checks everything again.

## What is implemented

- Fixed paper/live environment selection, separate credentials, strict configuration and test isolation.
- Normalized brokerage contract; account, positions, orders, clock/calendar, prices, historical bars, fills and cancellation.
- Authenticated market and order streams with reconnect, subscription acknowledgement and heartbeat detection.
- Controlled strategy → signal → decision → deterministic risk checks → persisted order intent → submission → reconciliation.
- UUID signal deduplication, broker client IDs, crash recovery, unknown-submission quarantine and one database executor.
- Risk checks for cash/no leverage, long-only positions, position/order/portfolio caps, daily loss and trade count, allowed symbols, market hours, stale inputs, stopped entries and kill switch.
- Persisted signals, decisions, risk evaluations/context, order transitions, fills, account/position snapshots, bars, sessions, controls and execution errors.
- Local management API, Docker Compose, migrations and automated tests.
- Configurable NQ five-minute historical replay with saved parameter sets, dataset identity, metrics, robustness checks and full trade ledgers.

## Repository

```text
src/
  config/      Environment validation and fixed endpoints
  broker/      Brokerage contract and Alpaca REST normalization
  strategy/    Controlled paper-only strategy and signal validation
  engine/      Decisions, risk, submission, reconciliation and controls
  market/      Market-data and trade-update streams
  db/          PostgreSQL persistence and migration runner
  api/         Local HTTP management endpoints
  main.js      Process lifecycle and composition root
migrations/    Versioned SQL
scripts/       Checks and explicit paper-validation commands
test/          Mocked tests plus real PostgreSQL integration tests
docs/          Architecture, operations, API and acceptance status
```

[Architecture and trade-offs](docs/architecture.md) · [Verification and remaining acceptance](docs/acceptance.md)

## Dashboard and one-command startup

From the project folder, run **`npm start`** (or double-click `Start.command` on macOS). This checks Docker Desktop, creates `.env` from the example if missing, builds the SvelteKit/Tailwind dashboard, starts PostgreSQL and the Node engine, waits for container health, and opens [the local dashboard](http://127.0.0.1:3000). Alpaca paper keys already in `.env` are loaded by the engine. The dashboard runs from the same Node process and port as the management API; no extra web server or repo is needed.

`npm stop` stops the containers while preserving PostgreSQL data. `npm run logs` follows engine logs. `npm run status` shows container status. `npm run ui:dev` starts Vite on 127.0.0.1:5173 for UI development after the backend is running; normal use only needs `npm start`. `npm run build` builds the static SvelteKit assets. For a changed `APP_PORT`, use that localhost port in the browser.

The dashboard shows broker connection and market hours, cash/equity, positions, open orders, a recorded account-equity chart, signal/risk audit, an FIFO trade journal, and a Strategy lab. The lab has separate Stocks & ETFs and NQ futures tabs. It runs historical stock and ETF simulations through Alpaca daily bars as well as the local NQ replay, saving every successful test to PostgreSQL. The stock and ETF tab can search up to 500 moving-average combinations and compare its training leaders with later-period results. Its history cards reopen exact parameters, strategy version, dataset SHA-256, metrics, checks, and every modeled fill. The rest of the dashboard refreshes every 15 seconds. The journal pairs fills into long-position cycles, reports realized P&L and win/loss outcomes only after a cycle closes, and separates account-wide, platform, and single-strategy results. Mixed-source cycles are excluded from strategy totals and shown separately. Partial exits show realized P&L while the trade remains open. Unknown cost basis, inventory differences, fees, cash flows, and corporate actions are called out rather than estimated. `Export CSV` downloads the visible scope's complete journal rows. The Market news page now summarizes all saved directional assessment outcomes at one and five trading days, with pending counts and verdict totals; this is separate from realized trade performance. A new buy into a held ticker must match the recorded strategy and version for that position and agree with broker inventory.

Paper controls are explicit: start/stop entries, emergency stop, cancel an open order, close a position, and submit a controlled test signal. Each order action opens a review dialog. A request with an uncertain browser response keeps its signal ID in local browser storage for an idempotent retry. The engine's risk checks and broker reconciliation remain authoritative. The dashboard is bound to localhost and has no authentication; do not expose port 3000 publicly.

**Risk & controls → Position ownership & exposure** shows current broker holdings grouped by the strategy version in recorded fills. It highlights missing fills and quantity mismatches, and shows held market value against the hard portfolio limit. Open buy orders can reserve more exposure; use the order preview for a current pretrade decision.

### Viewing a live Alpaca account

The top bar lets you view **Paper** or **Live** accounts. In the account overview, click **Make live active** or **Make paper active** to change the engine's active account. The app stops entries, reconciles the current account, checks the target account, saves the choice, and restarts. Open or unresolved orders on either side block a switch. Existing positions remain in their original account. The active mode persists in PostgreSQL and appears in the top bar. Live order submission and cancellation remain disabled in this phase; the live account is read-only even when active.

To connect a live Alpaca brokerage account, put its distinct credentials in the ignored `.env` file at the project root:

```dotenv
ALPACA_LIVE_KEY=your_live_key
ALPACA_LIVE_SECRET=your_live_secret
LIVE_TRADING_ENABLED=true
```

Set all six `MAX_*` limits explicitly in `.env` before choosing **Make live active**: `MAX_ORDER_VALUE`, `MAX_POSITION_VALUE`, `MAX_PORTFOLIO_EXPOSURE`, `MAX_DAILY_LOSS`, `MAX_TRADES_PER_DAY`, and `MAX_DATA_AGE_SECONDS`. Restart with `npm start` after editing `.env`. Leave the paper credentials in their separate `ALPACA_PAPER_KEY` and `ALPACA_PAPER_SECRET` entries. Do not paste keys into chat or commit `.env`. The live gate only permits activation of the read-only environment; it does not turn on live orders. The UI's selected account overrides `TRADING_MODE` after the first startup. Paper and live audit data remain separate.

### Editing operating settings

Open **Risk & controls → Edit settings** in the active account to change order, position, exposure, daily-loss, trade-count, and data-age limits. The same form edits allowed symbols, IEX/SIP feed, candle interval, and reconciliation interval. Settings are validated with the startup validator and saved in PostgreSQL for the active environment. Saving stops new entries; run `npm start` to apply them. The risk screen shows pending changes, and paper entries cannot be re-enabled until restart. Saved values override the corresponding `.env` values at startup. `.env` remains the place for Alpaca credentials, database connection, process host/port, and the live-trading gate; those sensitive or process-level settings are intentionally unavailable in the browser. Shorting and leverage are unsupported in this phase.

## Strategy research

See [historical stock and ETF backtesting](docs/equity-backtesting.md) for SPY and ticker simulations, data choices, fill rules, and limitations. See [NQ breakout strategy](docs/nq-breakout-strategy.md) for its separate replay rules, datasets, saved runs, and reproduction commands. Run `npm run test:strategy` for the strategy tests. The Strategy lab also illustrates how a chosen starting balance and fixed risk per trade translate the replay's R totals into dollars; it does not model contract sizing or margin. Local CSV data and JSON research reports are kept in ignored `data/` and `reports/` directories.

The active workspace is `/Users/user/projects/day-trading`. Run all development, tests, and local startup commands from this repository.
