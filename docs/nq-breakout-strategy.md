# NQ five-minute breakout strategy

This implementation consumes completed one-minute bars and aggregates them into five-minute candles in New York time. SMA, breakout, efficiency, and ATR history continues through the overnight futures session. Entries and the noise band use the regular session. It is a research component. It is not connected to broker order submission.

## Rules implemented

- One position at a time with no pyramiding
- Long when the close is above a rising SMA(16), above every high in the prior eight completed candles, above a 20-candle efficiency ratio of 0.40, and above the noise band
- Short with every entry condition mirrored
- Signals use the five-minute close. Fills use the next minute open with adverse slippage
- Entries fill from 09:40 through 15:00 New York time, inclusive
- Initial stop at 2 ATR(14)
- Trailing stop at 3.5 ATR(14) from the best high or low since entry, updated after each completed five-minute candle
- Forced exit at the 15:55 minute open

The SMA is rising when its current value exceeds its prior-candle value. This is equivalent to comparing the current close with the close falling out of the SMA window.

The noise band follows Zarattini, Aziz, and Barbon. For each five-minute slot, `sigma` is the mean of `abs(close / session_open - 1)` over the prior 14 complete sessions. The upper boundary uses `max(session_open, prior_session_close) * (1 + sigma)`. The lower boundary uses `min(session_open, prior_session_close) * (1 - sigma)`.

ATR uses five-minute candles and Wilder smoothing. Stops are rounded away from the entry to the next NQ tick. A stop crossed by a gap fills at the minute open, then adverse slippage is added. When both a stop and another intraminute price path are possible, the stop is treated as hit. This avoids making up an advantageous OHLC path.

## Run it

The dashboard's **Strategy lab** runs the same engine. Its form starts with the settings above and allows every signal, execution, cost, and date parameter to be changed. Every successful UI run is written to PostgreSQL with a UUID, creation time, exact validated inputs, strategy version, source-file SHA-256, all results, and the complete trade ledger. Click a card under **Saved test runs** to reopen the full record and inspect its fills.

When using Docker Compose, keep the CSV files in the repository's `data/` directory. Compose mounts that directory read-only at `/app/data`; market data is not baked into the application image.

The local public CSV and generated JSON reports are ignored by Git and are not included in a GitHub clone. The Strategy lab needs `data/nq-public-2024-2026.csv` in this repository to run its default replay. The separate downloader below can fetch licensed CME data for command-line research after you supply your own vendor key. Keep dataset provenance and usage rights in mind before distributing market data.

The CSV header may use `timestamp`, `ts_event`, or `datetime`, followed by `open`, `high`, `low`, and `close`. Timestamps must be ordered and include an offset or UTC marker.

```bash
npm run test:strategy
node scripts/nq-backtest.js data/nq.csv --fee 2.50 --skip --checks
```

`--fee` is the commission and exchange fee in US dollars per side for one NQ contract. The default slippage is one tick per fill. `--skip` discards incomplete regular sessions. Add `--ledger reports/trades.json` to save every modeled fill into a new file.

## Public-data check completed December 18, 2026

The immediately available public series covers June 21, 2024 through October 8, 2026. It is an unadjusted front-month series assembled from TradingView, Alford Labs, IBKR, and Yahoo data. It is useful as an independent check, but it is not the licensed CME history used for the published 2020 through 2026 result.

The first 14 complete sessions warm the noise band. The evaluated period therefore begins July 15, 2024. There are 557 evaluated full sessions and 315 trades. These figures assume one NQ contract, one tick of adverse slippage per fill, and $2.50 commission and exchange fees per side.

| Metric                               | Public-data result |
| ------------------------------------ | -----------------: |
| Total                                |            +89.61R |
| Net modeled P&L                      |            $79,195 |
| Win rate                             |             39.37% |
| Average winning R / average losing R |               2.43 |
| Average winning $ / average losing $ |               2.02 |
| Profit factor in R                   |               1.59 |
| Profit factor in dollars             |               1.32 |
| Expectancy                           |  +0.284R per trade |
| Median trade                         |            -0.422R |
| Maximum drawdown                     |             10.35R |
| Longest losing streak                |                 10 |
| Result excluding best 5%             |             -1.98R |

All three partial calendar years were positive. The totals were +42.28R in 2024, +20.37R in 2025, and +26.96R through October 8, 2026.

The same 80-combination robustness grid was profitable in every combination on this partial series. The worst result was +60.01R. In 100 seeded random-direction controls using the same entry timestamps, the median was +23.63R and the best was +79.79R. The strategy result exceeded all 100 random-direction runs on this shorter sample.

Using one full point of slippage per fill produced +83.27R. Removing the trailing stop and retaining the initial stop plus the 15:55 exit produced +90.74R.

Commission sensitivity was small for one NQ contract over this sample.

| Fee per side | Total R | Profit factor in R |
| -----------: | ------: | -----------------: |
|        $0.00 |   90.86 |               1.60 |
|        $1.50 |   90.11 |               1.59 |
|        $2.50 |   89.61 |               1.59 |
|        $4.00 |   88.86 |               1.58 |

## Fidelity limits

- The complete January 2020 through November 27, 2026 CME minute history requires a licensed source. A public download with matching coverage and provenance was not found.
- The published commission amount is unspecified. The report uses $2.50 per side and includes a fee sensitivity table.
- Contract-roll construction can materially change breakout, ATR, and noise-band values around roll dates.
- One-minute OHLC cannot reveal the order of prices inside a minute. The engine uses conservative gap and stop handling, but tick data would resolve this ambiguity.
- The public dataset omits incomplete sessions and contains mixed source provenance. Twenty-two incomplete or holiday sessions were excluded.

The most direct full-reproduction input is licensed CME GLBX.MDP3 `ohlcv-1m` data, such as Databento, with an explicit continuous-contract roll rule. The engine can ingest that export without changing the strategy logic.

With `DATABENTO_API_KEY` stored in `.env`, check the exact charge before downloading.

```bash
npm run data:cost:nq
npm run data:download:nq -- --max-cost 125
node scripts/nq-backtest.js data/nq-databento-2020-2026.csv --fee 2.50 --skip --checks
```

The downloader fixes the request to `GLBX.MDP3`, `NQ.v.0`, `ohlcv-1m`, and the published date range. It refuses to download when the vendor's estimate exceeds `--max-cost`, never prints the API key, and refuses to overwrite an existing data file.
