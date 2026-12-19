# Historical stock and ETF backtesting

Open **Strategy lab → Stock & ETF backtesting** after `npm start`. This section runs independently of the NQ dataset and never submits orders to either Alpaca account. Paper or live Alpaca market-data credentials must be configured for historical bars. Results are stored in the app's PostgreSQL database and can be reopened from **Saved stock & ETF runs**.

## What the paper strategy currently does

The paper execution path has a **Controlled test** strategy. It accepts a manually reviewed test signal from the dashboard, normalizes it, runs the engine's risk checks, submits an order when allowed, and records the decision and fills. It does **not** discover signals on its own or implement an investment rule. Starting paper entries merely permits those explicit signals. The historical strategies below are research runs; they are not connected to paper execution.

## Built-in historical strategies

- **Moving-average crossover:** compare simple moving averages of completed daily closes. A move from short average at or below the long average to above it queues a buy. The reverse queues a full sell. Defaults: 20 and 50 trading days.
- **Buy and hold:** queue a buy after the first completed daily bar. This also runs as the benchmark for every crossover test, with the same cash, allocation, slippage, and fee settings.

A queued signal fills at the **next available daily open**. The model uses whole shares, available cash, long positions only, no leverage, and no partial fills. Buys receive adverse price slippage; sells receive adverse price slippage in the opposite direction. A fixed fee applies on each fill. Open shares are valued at the final close but are **not** counted as a completed trade or win/loss. A signal on the last bar is reported as unfilled. The simulator reports starting and ending equity, total and annualized return, maximum drawdown, completed trades, wins/losses, win rate, realized P&L, fees, an equity curve, and a trade ledger. Annualization uses 252 trading days; it is a comparison estimate, not a forecast.

## Data and scope

Choose one U.S. stock or ETF ticker and 60 days to five years of completed history. **SPY is a tradable ETF proxy for the S&P 500**, not a backtest across all 500 constituent stocks. QQQ and specific tickers such as AAPL also work. The run requests Alpaca daily bars, including all pagination pages, and saves the feed, price adjustment, covered dates, bar count, and SHA-256 hash of the returned bars. The user-facing through date is inclusive. The default feed is IEX, which represents one exchange. SIP is selectable if the Alpaca account has access to consolidated historical data. Split-adjusted bars are the default; **all** also adjusts for dividends and spin-offs, while raw uses unadjusted prices.

This is a single-symbol daily-bar simulator. It does not model bid/ask spreads, intraday stop orders, market impact, halts, taxes, borrow costs, changing index membership, delisted stocks, or survivorship bias. Its next-open fill is an assumption; the actual opening auction may differ. For a genuine S&P 500 constituent strategy test, the next expansion is a point-in-time symbol universe with historical membership and corporate-action data, followed by portfolio-level cash allocation and rebalancing. Keep out-of-sample dates separate when tuning parameters.

## API

- `GET /api/strategy/equity/config` — defaults and strategy list.
- `POST /api/strategy/equity/backtest` — run and save, with `Content-Type: application/json`, `X-Local-Action: confirm`, and a JSON body matching the UI settings.
- `GET /api/strategy/equity/backtests` — saved summaries.
- `GET /api/strategy/equity/backtests/{id}` — full equity curve and trade ledger.

The historical endpoint only reads Alpaca bars and writes a local research result. It does not change the paper or live trading controls.

## Parameter explorer

The **Search moving-average combinations** panel uses the ticker, dates, feed, starting cash, allocation, slippage, and fee from the single-run form. Enter inclusive minimum and maximum values plus a step for each average. For example, short 15–25 by 1 and long 26–50 by 1 includes 20/31. The app tests only pairs where short is below long and caps each search at 500 combinations. It fetches the daily bars once and saves the result, grid, dates, and dataset fingerprint.

By default, the earlier 70% of bars ranks combinations by total modeled return. The later 30% is shown for the ten training leaders, continuing any position held at the split. The later period is not used to choose those leaders. You can set a minimum number of completed earlier-period trades to exclude results based only on open positions. The table also shows drawdown and a buy-and-hold comparison. **Use** copies the ticker, dates, costs, and selected pair into the single-run form for full trade inspection; it never places an order.

A high return found by trying many combinations is especially prone to overfitting. Repeatedly changing the ranges after viewing the later results also uses up the value of that holdout. Treat this as an idea finder and follow it with fresh dates and paper observation. [Bailey and coauthors' backtest-overfitting research](https://escholarship.org/uc/item/4w1110bb) explains why the best historical parameter set can fail later.

The parameter search API is `GET /api/strategy/equity/sweep/config`, `POST /api/strategy/equity/sweep`, `GET /api/strategy/equity/sweeps`, and `GET /api/strategy/equity/sweeps/{id}`. The POST body is `{ "values": { ...single-run settings }, "grid": { ...search ranges } }` and uses the same local confirmation header as the single-run endpoint.
