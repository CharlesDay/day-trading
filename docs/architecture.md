# Phase 1 architecture

## Scope and milestones

The current instruction to proceed supersedes the brief's approval checkpoint. JavaScript/Node replaces Python/FastAPI/SQLAlchemy/Pydantic. Phase 1's explicit “no frontend” boundary is retained; a later SvelteKit frontend can call this API from the same repository. No future phase is implemented.

1. Foundation: environment isolation, PostgreSQL migrations, normalized broker contract and local Compose.
2. Execution: controlled signals, decision/risk checks, durable intent, order lifecycle and restart recovery.
3. Operations: streams, reconciliation, local API, emergency controls and audit queries.
4. Verification: mocked failure scenarios, real PostgreSQL integration, Docker startup and documented paper acceptance.
5. Pending external acceptance: credentials, actual streamed data and a paper round trip during market hours.

## Dependency choices

Node.js 24 provides HTTP, fetch, UUIDs, test runner, environment-file loading and watch mode. Only `pg`, `ws` and `decimal.js` are runtime dependencies. Lockfile versions are committed. Avoiding a web framework keeps this operational API small; it is not a substitute for SvelteKit when a real UI is authorized. SQL migrations and parameterized queries make state transitions explicit. Decimal strings cross the broker boundary and Decimal arithmetic is used for risk and monetary calculations.

Alpaca lists an official Node SDK, but this implementation uses documented REST/WebSocket protocols behind a narrow adapter. This avoids SDK-specific objects in the engine and makes retry policy explicit. The trade-off is responsibility for protocol compatibility and normalization; fake transport tests cover request paths, feeds, payload normalization, retry behavior and isolation. Real brokerage compatibility remains pending credential-backed validation.

Documentation checked on December 18, 2026:

- [Official SDKs](https://docs.alpaca.markets/us/docs/sdks-and-tools)
- [Client order ID lookup](https://docs.alpaca.markets/us/reference/getorderbyclientorderid)
- [Trading WebSocket](https://docs.alpaca.markets/us/docs/websocket-streaming)
- [Market WebSocket](https://docs.alpaca.markets/us/docs/streaming-market-data)
- [Historical bars](https://docs.alpaca.markets/us/reference/stockbars)
- [Fill activities and pagination](https://docs.alpaca.markets/us/reference/getaccountactivities-2)
- [Market data feed differences](https://docs.alpaca.markets/us/docs/market-data-faq)

## Execution and ownership

```mermaid
flowchart TD
  M[Normalized market price + portfolio] --> S[Controlled strategy]
  S --> D[Signal validation + decision]
  D --> R[Deterministic risk checks]
  R --> I[Commit order intent in PostgreSQL]
  I --> B[Alpaca submission: exactly one attempt]
  B --> C[REST reconciliation + stream notifications]
  C --> A[Order history, fills, snapshots and audit]
```

A dedicated PostgreSQL connection holds a session advisory lock for the lifetime of the process. A serialized engine queue owns this connection: signals, controls, reconciliation and API audit reads cannot interleave transactions. Losing the connection marks the store unusable and shuts down the process. This is a local single-executor guard, not distributed consensus across different databases. Use one dedicated Alpaca account and one database; another application or a different database can still trade on that account.

Each caller supplies a UUID signal ID. Repeating an identical signal returns the saved record; reusing it for a different trade fails. The broker client ID is deterministically `sig-<UUID>`. The intent commits before submission. HTTP writes are never automatically retried. If the response is ambiguous, the engine checks the broker by that ID. A missing result remains `unknown`, including a crash before an actual send. The system deliberately sacrifices availability rather than assuming the order did not exist. All unknown intents block further orders, including closes that might conflict with an unseen order.

Reconciliation imports open orders and the current exchange day's order history, refreshes local orders, upserts fill activities, and saves account/position snapshots. A full 500-row daily history or open-order response fails closed instead of undercounting. Recent terminal orders are checked for 24 hours. Fill pagination has a persistent checkpoint and a 24-hour overlap; fill IDs are unique. Broker stream events are retained and trigger authoritative REST refresh, so an out-of-order stream message does not regress order state. An unchanged broker order does not create duplicate transition records.

Trading always restarts stopped. The kill switch persists. Account IDs are bound to their environment's persisted state; silently swapping account histories is rejected.

## Risk and control semantics

- Only whole-share, long-only, unleveraged equity orders are enabled. Configuration requesting shorts or leverage fails, rather than pretending they are supported.
- An open order on the same symbol blocks another order, including a close. Cancel/reconcile first. Outstanding buys on other symbols reserve cash/exposure; an unpriceable external market order blocks evaluation.
- Position and portfolio limits use existing account holdings, including non-QQQ holdings. Order prices use the larger of current/limit price, or a 2% valuation buffer for market orders. These are pretrade estimates; market gaps and slippage can exceed them. A limit order is needed for an actual execution-price bound.
- Daily loss uses account equity versus previous-close equity. It includes unrealized changes and is affected by cash flows; it is not realized strategy P&L. Trade count conservatively counts submitted intents and imported orders, including rejected/canceled attempts, using the New York exchange day.
- Stop and kill switch disable new exposure. Risk-reducing sells may continue through hard validation, market-hours, freshness, quantity, order-value and conflicting-order checks. A large close may require explicit reduce-position chunks within the order-value cap.
- A stop/kill request also sets an immediate in-process entry gate checked just before the submit call. It cannot undo an order already sent to Alpaca. Canceling orders and closing positions remain distinct explicit operations.
- Live configuration validates explicit limits and separate credentials and selects the same adapter endpoints. Phase 1 API entry/start/test controls remain unavailable in live mode. Future activation requires a reviewed production signal source; toggling configuration does not expose the paper test generator to real money.

## Data and time

UTC timestamps are persisted. Status reporting formats America/Chicago; risk day boundaries follow America/New_York and are tested across DST changes. Market data and signals are rejected if too old or more than five seconds in the future. The market clock must be open and recent, using Alpaca's holidays/early-close knowledge.

IEX is a single exchange; SIP consolidates US exchanges and requires appropriate entitlement for real-time access. IEX activity, prices and volume need not match the consolidated market or paper fill simulation. Free-feed observations cannot be assumed to represent NBBO or full Nasdaq activity. The adapter never silently changes feeds. Entitlement errors fail explicitly. Historical intervals are configured with `BAR_TIMEFRAME`; the stock stream emits one-minute bars. Larger streaming candle aggregation is deferred until a real strategy needs it. Latest trades are maintained in memory, bars are persisted, and decision prices are always persisted; this is not a tick archive.

## Boundaries and known limitations

No distributed executor, authentication, remote hosting, automated strategy loop, AI or backtesting. Management is localhost-only by default. Docker binds inside its container to all interfaces with host ports explicitly mapped to localhost. Browser-origin requests and unexpected Host headers are denied; mutation requests require a custom confirmation header. This is accidental-request protection, not authentication. Any local process with access can operate the API.

An operational backlog remains for historical correction windows beyond 24 hours, retention/partitioning of growing snapshots/bars, stronger hardening before remote use, production-grade metrics, and broker-backed load/latency validation. The small API serializes broker reads with order work, prioritizing correctness over throughput. API descriptions are a basic OpenAPI discovery document; the full request contract is documented in the API guide.

## Dashboard and trade journal

The SvelteKit/Tailwind UI lives in `ui/` and compiles to static assets served by the existing Node process. This preserves one repository, one application container, and one localhost origin for browser requests. It introduces no UI database connection or Alpaca credential exposure. The dashboard reads aggregated endpoints through the engine's serialized persistence path and uses current broker snapshots, with a 60-second clock/quote cache. It refreshes on a 15-second interval.

The journal derives long-position cycles from persisted fill activities using FIFO matching. A cycle ends only when recorded quantity returns to zero. Partial exits realize P&L but are not wins or losses until the cycle closes. Source labels are platform, external or mixed; mixed and external trades are excluded from platform-only metrics. Sells without matching recorded buys are explicitly unmatched, and disagreements with broker inventory are shown. Realized P&L is gross of fees and not tax accounting. The source of truth remains Alpaca's orders, activities, and positions. A full historical activity import and corporate-action accounting would be needed before treating the journal as a tax or performance report.

## Live account viewing

A later user request authorized a one-button Paper/Live account view. `ALPACA_LIVE_KEY` and `ALPACA_LIVE_SECRET` are optional and distinct from paper credentials. The live view has a narrow `snapshot()` capability that issues only GET account, position, and open-order requests to `api.alpaca.markets`; it has no submit or cancel method. It does not persist live snapshots in the paper journal or change `TRADING_MODE`. The switch in the dashboard changes the viewed account, while execution remains paper. Actual live execution would require a separate acceptance milestone, reviewed limits, account-specific persistence, and explicit enablement. No real-money orders were placed by this implementation.

Alpaca was selected for this path because it documents matching paper/live Trading APIs with separate credentials and endpoints. Robinhood's official stock-trading MCP uses a dedicated Agentic account, while its support policy restricts connecting trading APIs to an existing account without written authorization. This is not a drop-in replacement for the current Node broker adapter.

## Editable settings lifecycle

Non-secret paper operating settings are persisted as allowlisted overrides in PostgreSQL's paper runtime state. They override corresponding `.env` defaults only after process restart, when the normal configuration validator rechecks the merged settings before any broker connection. Saving settings stops new entries immediately; the engine refuses to start entries while a restart is pending. This keeps a single effective risk configuration for every order in a process and avoids hot-swapping feeds, symbols, streams, or limits mid-signal. The UI never reads or writes credentials, process binding, database connection, or the live-trading gate. `.env` remains the source for those sensitive/bootstrap values.
