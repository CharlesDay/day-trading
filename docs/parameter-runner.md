# Five-minute parameter strategy runner

Open **Strategy runner** in the local dashboard. This is an independent SPY stock/ETF strategy. Its settings and evaluation history are stored in PostgreSQL, separately from historical backtest runs and the news feed.

## Rules and settings

- Consume Alpaca one-minute bars from the configured IEX or SIP market stream. Form a five-minute candle only when all five one-minute bars are present. Moving-average decisions require consecutive five-minute candles from the current feed. A partial, stale, or gap-spanning candle sequence cannot trigger an order.
- Warm up the short and long simple moving averages using completed candles from the **same New York regular session**. The defaults are 6 and 18 five-minute closes. A cross above proposes a buy when flat; a cross below proposes a close of a runner-owned position.
- New buys are allowed from 09:45 through 15:00 ET by default. The runner tries to close its remaining position at 15:55 ET. An unexpected overnight runner position is proposed for close at the next regular open. Broker or network failures can prevent a timely exit and require operator review.
- A forced close retries on the next poll if a quote lookup failed before any signal was submitted. Once a signal exists, the runner does not automatically submit another close for that deadline; review its outcome and any broker order before intervening.
- `maxNotionalUsd` is an order budget, not a loss amount. Whole-share quantity is the floor of this budget divided by the latest price plus a 2% valuation buffer. If it cannot buy one share, the evaluation is held. The existing platform risk checks can still reject an order.

**Off** does nothing. **Observe** records each evaluated bar and its proposed action without submitting an order. **Paper** sends eligible signals through the existing signal, risk, durable order intent, broker and reconciliation path. The runner never uses the news feed and has no live-order path. The paper mode is locked until the separate paper lifecycle acceptance is recorded for the active account and `PAPER_STRATEGY_ENABLED=true` is set in the ignored `.env` file followed by `npm start`. The runner checks this recorded acceptance again before every buy. The platform's paper entry control must also be enabled for new buys. A runner-owned position can still be proposed for risk-checked close if the acceptance or setting later becomes unavailable.

The selected ticker must be in **Risk & controls → Allowed symbols**. New local setups include `QQQ,SPY`; existing `.env` or saved operating settings may still allow only QQQ. Save the operating setting and restart before turning on SPY observation.

## Auditing and limits

`GET /api/strategy/runner` returns the saved config, run state, and 30 recent evaluations. `POST /api/strategy/runner` saves `{ "state": "off|observe|paper", "values": { ... } }` with the usual local confirmation header. Every config update increments a version and starts with the next completed bar. Evaluations, reasons and outcomes are persisted. Paper signals carry deterministic IDs and a settings snapshot for retry safety. The runner refuses to manage a broker position whose quantity differs from its own recorded fills.

## Historical runner replay

On **Strategy runner**, choose a date range of 5–31 calendar days ending before today, starting cash, adverse slippage in basis points, and a fee per order. The replay uses the current saved runner settings and paginated Alpaca raw one-minute bars from the configured market-data feed. It constructs the same complete five-minute candles and calls the same crossover/time-window evaluator as the paper runner. A proposed trade is filled at the following minute's open, with whole shares sized to the runner's saved maximum order budget. Forced exits and missed exits are shown in the result.

Each completed replay is saved with the exact settings version, data range and SHA-256, trade ledger, equity curve and summary. The dashboard lists past runs; the API exposes `/strategy/runner/replay/config`, `POST /strategy/runner/replay`, `/strategy/runner/replays`, and `/strategy/runner/replays/:id`. This is research only: spread, partial fills, market impact, dividends, corporate actions, and live risk/ownership checks are not modeled. The historical feed and broker fills can differ from paper execution.

Each new replay, search and walk-forward report now saves a calendar-aware minute-bar coverage report beside the bar and calendar SHA-256 hashes. For every Alpaca trading session, it shows regular-session minutes observed versus expected, the longest gap, complete five-minute candles and early-close hours. Good coverage requires at least 98% of expected minutes in each session and no gap longer than five minutes; 95% with gaps no longer than 15 minutes is marked for review; worse coverage is marked sparse. These are diagnostic labels, not proof that each bar represents the full market. IEX can have a minute without a trade. The simulations still run so that sparse-data results can be inspected, but the UI warns against relying on their rankings or returns.

## Bounded parameter search

The **Runner parameter search** panel compares 49 short/long average pairs (`3,4,5,6,8,10,12` short; `15,18,21,25,30,36,45` long) over 14–31 calendar days with at least ten regular sessions. It fetches the Alpaca minute dataset once, uses the same fill and cost model as the runner replay, and splits sessions chronologically: the earlier 70% rank candidates, and the later sessions measure the top ten qualifying training results. Qualification requires three completed training trades. The current saved runner settings are scored on both periods as a baseline, even if outside the grid.

Training return alone determines rank; later results do not change it. Each period begins with the same starting cash, so these are separate simulations rather than one continuous account. A leader is never applied to the runner automatically. Repeatedly adjusting the search after viewing the holdout can still overfit. Saved results include the exact dataset hash, split, grid, candidate metrics and the leading holdout trade ledger. The API exposes `/strategy/runner/sweep/config`, `POST /strategy/runner/sweep`, `/strategy/runner/sweeps`, and `/strategy/runner/sweeps/:id`.

## Walk-forward validation

The **Runner walk-forward validation** panel requires 25–31 calendar days and at least 19 sessions with regular-session minute bars. It repeats the fixed 49-pair search across three expanding training windows. Each fold selects a qualifying leader using its earlier data only, then evaluates that leader and the unchanged saved settings on the next distinct holdout. An earlier holdout can become training data for a later fold, as it would in a chronological research process; future bars never influence their own fold's selection.

The report shows each fold's dates, leader settings, training/holdout trade counts and returns, saved-settings holdout results, and selected holdout trades. Pooled modeled P&L sums only folds with an eligible leader for both choices and does not represent one continuous account. Seeing three later periods helps expose instability but does not make a strategy profitable or remove overfitting if the user repeatedly changes dates and settings. Results are immutable saved research. The API exposes `/strategy/runner/walk-forward/config`, `POST /strategy/runner/walk-forward`, `/strategy/runner/walk-forwards`, and `/strategy/runner/walk-forwards/:id`.

This is an intraday strategy implementation, **not** the daily moving-average simulator and not a historical performance claim. Before paper orders are enabled, test the exact five-minute rules on historical SPY data, compare bar coverage across IEX and SIP, and complete the one-share paper order round trip. Alpaca paper fills simulate rather than guarantee live fills; see [paper trading limitations](https://docs.alpaca.markets/us/docs/paper-trading).
