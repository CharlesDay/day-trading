# Phase 1 verification status

Current implementation: the paper lifecycle script now records a verified account-specific buy/close round trip through `POST /api/paper/acceptance/record` after confirming both broker fills and a flat position. `GET /api/paper/acceptance` shows the gate. It remains unverified until the script can complete during market hours. The check on December 18, 2026 exited before any order because Alpaca reported the market closed, with next open December 21 at 09:30 ET. Both autonomous paper entry paths require this recorded gate: the parameter runner also needs `PAPER_STRATEGY_ENABLED=true`, and news proposals need `NEWS_PAPER_EXECUTION_ENABLED=true`. Both settings are currently off. Risk-checked closes of already-owned positions remain available if a gate later becomes unavailable. Run `PAPER_ORDER_TEST=true TRADING_MODE=paper npm run test:paper:orders` during regular market hours only with an empty paper account and the parameter runner Off.

Verified December 18, 2026. **Phase 1 is not yet fully accepted:** actual Alpaca paper connectivity, streaming, fills and the buy/close round trip require credentials and open market hours.

## Completed locally

| Area | Evidence |
| --- | --- |
| JavaScript syntax | `npm run check` passed |
| Mocked suite | `npm test`: 95 passed, zero failed/skipped; external networking blocked |
| Real PostgreSQL | `npm run test:db`: nine integration subtests plus parent test passed on PostgreSQL 17 |
| SQL migrations | Applied on real PostgreSQL; repeat application creates no duplicate migration |
| Single executor | A second connection cannot acquire the lock or change the first executor's controls |
| Durable execution | Signals, decisions, risk context, order transitions and fills persisted and queried |
| Recovery | Duplicate UUIDs, committed intents, unknown submission outcomes, restarts and persisted kill switch covered |
| Partial/terminal fills | Mocked broker state progresses through partial fill, full fill, and subsequent close against real database |
| Risk controls | Cash/exposure/order/position limits, trade count, daily loss, stale/future data, market hours, allowed symbol, no shorts and kill switch covered |
| Stream behavior | Authentication/subscription acknowledgements, binary JSON frames, reconnect, malformed messages and reconciliation notifications covered with mocked sockets |
| Local API | HTTP tests verify mode, readiness, browser-origin/Host restrictions, mutation confirmation and controlled signals |
| Containers | Node image builds; PostgreSQL and engine start with healthy liveness checks and localhost mappings |
| Missing credentials | Running container explicitly reports paper/stopped, no streams, readiness 503 |
| Dependencies | Lockfile present; install reported zero known npm vulnerabilities at implementation time |

The PostgreSQL integration suite found and verified a fix for array-to-JSON serialization. The concurrency tests cover emergency stop arriving while an intent commits and while a prior start operation is in progress.

## Pending actual paper acceptance

- During regular market hours, execute the explicit controlled paper-order test; confirm the entry fill, position, closing fill and zero position.
- Restart with broker-backed state and confirm reconciliation against the real paper account without duplicate orders.
- Verify actual Alpaca cancellation, rejection and partial-fill behavior when these states occur; automated tests currently simulate them.

Read-only paper checks completed December 18, 2026: distinct paper credentials were configured in the ignored `.env`; the Alpaca paper account reported `ACTIVE`, a QQQ latest quote and 414 historical bars were returned, local readiness was HTTP 200, and market and order streams both reported `subscribed`. The broker calendar returned the December 21–23 regular sessions and a December 24 early close at 13:00 ET. Trading remained stopped. The broker clock reported the market closed and next open Monday, December 21, 2026 at 09:30 ET. `PAPER_ORDER_TEST=true npm run test:paper:orders` exited at its market-hours precheck without submitting an order. Account and buying-power values were inspected by the read-only smoke check but are omitted from this document. The actual order lifecycle remains to be verified.

No live trading was activated or tested. No real brokerage order was submitted during implementation. Future phases remain unimplemented. The implementation deliberately limits Phase 1 to whole-share long-only unleveraged DAY equity orders; longer-term needs and operational limitations are documented in `architecture.md`.

Dashboard verification: SvelteKit production build and Svelte source check passed; local browser and same-origin API checks are included in the updated verification run. Real market-hours paper order acceptance remains pending.

Read-only live account view: implemented and tested with a mocked live endpoint. Actual live credentials/account were not provided, so no real-account data was accessed. The dashboard explicitly reports that the live account is not connected. Live order submission remains disabled.

Operating settings editor: Svelte form and API verified locally. Automated tests cover allowed/forbidden keys, validation, pending-restart safety, and PostgreSQL persistence. No settings were changed in the user's paper account during UI verification.

Active-account selection: UI, API, database persistence and restart path implemented. Unit tests cover missing live credentials, configuration gates, and read-only live snapshots; the SvelteKit check and production build pass. The running local app reports paper active and connected. A real live-account switch has not been exercised because live credentials and a live account were not supplied. Live order submission remains disabled.

Strategy migration verified December 18, 2026 in `/Users/user/projects/day-trading`: strategy engine, replay CLI, data downloader, Strategy lab, saved-run API and migration, documentation, local dataset, and research reports are present. All 94 automated tests and 10 PostgreSQL integration checks pass, along with JavaScript syntax checks, Svelte diagnostics (zero errors or warnings), and the production build. The public-data replay matches the saved report exactly apart from execution time, including all robustness checks. All 41 existing dashboard HelpTip placements and their components are preserved. The rebuilt Docker application uses this repository's data directory, has applied all four migrations, and serves the Strategy lab with its dataset and defaults. No brokerage orders were submitted during verification. CSV data and JSON research reports remain local, ignored artifacts.
