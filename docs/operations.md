# Paper trading runbook

## Before starting

1. Create/use a dedicated Alpaca paper account; copy paper API credentials into ignored `.env`.
2. Keep `TRADING_MODE=paper` and `LIVE_TRADING_ENABLED=false` for initial paper setup. The UI saves the active environment after startup.
3. Start `docker compose up --build`. Confirm `/status` reports paper and stopped.
4. Run `PAPER_INTEGRATION=true npm run test:paper` for read-only connectivity and data checks.
5. Confirm `/ready`, `/clock`, `/risk/status`, `/positions` and `/broker/orders?status=open`. Review feed entitlement and limits.

The example local PostgreSQL password is for the localhost development stack only. No cloud, remote repository, or public service is involved.

## Controlled round trip

The opt-in `npm run test:paper:orders` command in the README automates a one-share buy/close and refuses a non-empty paper account. For manual inspection, use the steps below. All examples assume `http://127.0.0.1:3000`.

```sh
curl -s http://127.0.0.1:3000/clock
curl -s http://127.0.0.1:3000/market/latest?symbol=QQQ
curl -s -X POST http://127.0.0.1:3000/trading/start \
  -H 'Content-Type: application/json' -H 'X-Local-Action: confirm' -d '{}'
```

Generate a UUID with `node -e 'console.log(crypto.randomUUID())'`. Submit a one-share BUY via `/test/signals`, using the API guide's body with that UUID. Market orders use current price plus a 2% risk valuation buffer; limit orders need a limit you select. Both pass the same checks. A response `accepted` is not a fill.

Inspect `/orders`, `/trades`, `/positions`, `/audit/decisions`, `/audit/risk`, and `/audit/order-events`. Poll `/reconcile` explicitly if desired; the application also polls every 15 seconds and listens for trade updates. Verify an actual filled order, fill activity, and resulting position before proceeding.

Close with a new UUID:

```sh
curl -s -X POST http://127.0.0.1:3000/positions/close \
  -H 'Content-Type: application/json' -H 'X-Local-Action: confirm' \
  -d '{"id":"REPLACE-WITH-NEW-UUID","symbol":"QQQ","orderType":"market","reason":"Close controlled paper test"}'
```

Confirm the exit fills and the broker reports zero position. Stop entries with `/trading/stop`. If the market is closed, no market-hours order will be approved; record simulated tests as passing and actual paper execution as still pending.

## Stop, emergency control and cancellation

- `/trading/stop` disables new entries; risk-checked reductions remain possible.
- `/trading/kill-switch` with `{"enabled":true}` persists the stop across restarts.
- Neither operation cancels an already working order or guarantees that an in-flight submission can be stopped. Inspect broker orders immediately.
- Cancel an open order using `/orders/cancel` with its broker UUID. Cancellation is asynchronous at the broker; wait for reconciliation to show terminal status. Never assume a cancellation request prevented a fill.
- Close positions explicitly through `/positions/close`, or use REDUCE_POSITION for chunks under the configured order-value cap. The broker may fill only part of an order; open orders block conflicting new orders.
- Clearing the switch with `{"enabled":false}` does not start entries. Call `/trading/start` separately after inspecting state.

## Ambiguous submissions and crashes

Order intents are committed before submission. On network timeout, the application queries Alpaca with `sig-<signal UUID>`. If found, it resumes tracking. If absent or lookup fails, it marks the intent unknown and blocks further orders. An application restart reconciles the same intent and does not submit again.

A permanently unknown intent requires operator investigation in the Alpaca dashboard/API. Verify the client ID, account, orders, positions and fill activities; a transient 404 is not sufficient proof of absence. There is intentionally no API that blindly clears or retries an unknown intent. If it is conclusively established that no order exists, a reviewed repair can retire the intent with a documented audit event. Do not delete order rows, change signal IDs or wipe a funded account's history as a recovery shortcut.

A process stops if its dedicated DB connection is lost; the session lock releases at PostgreSQL. Restart it after database recovery. The new process starts stopped and reconciles before new entries can be enabled. A SIGTERM/SIGINT stops streams and accepts no further HTTP work, drains the engine queue, records session end, and closes the connection. A 25-second deadline bounds shutdown; committed intents survive a forced termination.

## Common problems

The Overview page's **Operations attention** panel reads the current reconciliation state, local order intents, broker-position snapshot, clock, stream subscriptions and runner evaluations every 15 seconds. Critical items include stale reconciliation, unknown submissions, position-ownership discrepancies and a runner position held past its forced-exit time. Warning items include aged working orders, stream disconnections during open hours, stale runner bars and recent evaluation errors. It links to the relevant dashboard section; investigate and use the existing explicit controls for any action. A clear panel is a current diagnostic, not a guarantee that the next order will fill or pass risk checks.

The engine also records alert incidents every 30 seconds without the browser. An incident stays active while the same check keeps failing; it receives a last-seen time and observation count. When the check clears, the engine records a resolution time. A recurrence creates a new row. `GET /operations/incidents` and the Overview history show the most recent records for the active account mode. If the engine or its database is down, it cannot record observations during that outage; check process logs and the gap between timestamps. The monitor never submits, cancels or closes an order.

The Orders page has a read-only execution report for platform orders. It joins the locally saved decision trade price to deduplicated broker fills, highlights partial and unfilled requests, and calculates fill VWAP and decision-to-fill price movement. Positive movement is adverse for a buy above or a sell below the decision price. It is not a market-wide execution benchmark: the configured feed may be IEX while paper fills use Alpaca's simulated matching. Missing decision prices are excluded from the aggregate movement, and the summary is limited to the current page of orders. Use the signal audit to inspect a questionable order before acting.

To receive critical incident and recovery notices, set `ALERT_WEBHOOK_URL` to a private HTTPS endpoint that accepts JSON in the ignored `.env` file and run `npm start`. The app retries unsent critical incident notices from PostgreSQL every 30 seconds. The payload contains only `source`, `event`, `id`, `code`, `severity` and `occurredAt`; it does not include account figures, positions, credentials or incident detail. The optional watchdog container polls the engine's local `/health` every 30 seconds and notifies after three failed checks, then on recovery. `npm stop` stops the watchdog too. Configure the receiving endpoint to notify you; the app cannot create that external destination. If Docker or the host is shut down, the local watchdog cannot run, so use an independent uptime monitor if that risk matters.

| Symptom | Action |
| --- | --- |
| `/health` 200, `/ready` 503, `credentials_missing` | Populate paper credentials and recreate the engine container |
| Broker 401/403 | Confirm paper keys/account, endpoint mode and market-data entitlement; do not paste secrets into logs |
| `fresh_market_data` fails | Check trade timestamp, local clock, exchange hours and feed activity; do not increase limits simply to force an order |
| `market_hours` fails | Inspect `/clock` and `/calendar`; wait for regular market hours |
| Stream disconnected | Check logs and entitlement/connection limits; automatic reconnect uses bounded backoff; REST reconciliation continues |
| `no_conflicting_open_order` fails | Inspect/cancel/reconcile the existing order before another signal |
| Daily loss limit unexpectedly reached | Compare equity and previous-close equity, including account cash flows |
| Another executor owns the database | Stop the other engine using that database; do not disable locking |
| Account changed | Use an isolated new database for the new paper account; preserve prior audit data |
| Order value cap blocks close | Submit explicit smaller REDUCE_POSITION signals as fills reconcile |

`docker compose logs -f trading-engine` emits JSON logs with mode and UTC timestamps. `/status` adds a Chicago-formatted time. API responses never include broker credentials. Retention is manual in Phase 1; do not remove audit records needed to explain unresolved orders.

## Database tests and backups

```sh
docker compose up -d postgres
docker compose exec postgres createdb -U trading trading_test
TEST_DATABASE_URL=postgres://trading:local_only@127.0.0.1:5432/trading_test npm run test:db
```

Create the test database once. Tests refuse a non-local database or a name without `_test`, create a unique temporary schema, and clean only that schema. They use a mocked broker and cannot access external network endpoints.

To back up the development database, run `npm run backup`. Check it later with `npm run backup:verify` or perform a disposable restore with `npm run backup:restore-test`. The archive and SHA-256 sidecar remain in the ignored `backups/` directory with private filesystem permissions. The restore test does not modify the active database. See [backup and recovery](backups.md). `docker compose down` preserves the volume; `down -v` deletes it and is not a normal recovery step.

## Switching the active account

Put separate `ALPACA_LIVE_KEY` and `ALPACA_LIVE_SECRET` in the ignored `.env` file. Set `LIVE_TRADING_ENABLED=true` and all six `MAX_*` limits explicitly, then restart with `npm start`. In the dashboard, select **Live** to inspect that account and click **Make live active**. The engine stops entries, verifies the current and target accounts, and restarts in live mode. Use **Paper → Make paper active** to return. Open or unresolved orders block the switch. Existing positions stay in their original accounts. Live order controls remain disabled.
