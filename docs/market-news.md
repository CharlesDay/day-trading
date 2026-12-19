# Market news page

Open `http://127.0.0.1:3000/#news` after `npm start`.

The page combines three read-only Alpaca Market Data feeds:

- A real-time WebSocket news subscription. The app keeps the latest 200 received articles in memory and merges them with REST results by article ID.
- Recent or historical news from `GET /v1beta1/news`, filtered by an optional ticker. The app refreshes every minute and the backend caches each query for 30 seconds. The REST feed may be 15 minutes delayed according to account entitlement. The UI shows the source and article publication time.
- Daily top gainers and losers from the stock screener, plus latest-trade movement versus previous daily close for a fixed SPY and large-stock watchlist. The watchlist uses the configured IEX or SIP feed; IEX is one exchange and can differ from consolidated market prices. The screener may include low-priced securities and warrants.

The local read API exposes `GET /news?symbol=SPY&limit=30`, `GET /news/movers?top=8`, and `GET /news/watchlist`. These routes return provider data and timestamps without submitting orders. The WebSocket cache resets on restart; REST backfills available articles. An eventual AI analysis or trading workflow should consume these documented data routes and keep the existing risk engine as the only order path.

Barchart OnDemand provides official quote and leaderboard APIs, but requires a separate API key and data agreement. This first version uses the existing Alpaca credentials. See the [Barchart API catalog](https://www.barchart.com/ondemand/api) and [Alpaca news](https://docs.alpaca.markets/us/v1.1/reference/news-3), [movers](https://docs.alpaca.markets/us/v1.4.2/reference/movers-1), and [stock snapshots](https://docs.alpaca.markets/us/reference/stocksnapshots-1) references.
