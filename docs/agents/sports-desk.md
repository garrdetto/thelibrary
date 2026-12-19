# Sports quant desk (admin)

Admin console → Sports Desk → **Quant workstation** (`#admin/sports-desk`, admin only). A trading-terminal page that turns opponent-adjusted last-five form into win probabilities, prices them against Kalshi-style order books and builds multi-leg slips. Keep it current here, not in AGENTS.md.

## What is real and what is simulated

- The board is a deterministic simulation seeded by the UTC day (`createDesk` in `src/lib/sports-desk/market.ts`): six leagues (NBA, NCAAB, NFL, NCAAF, MLB, NHL labels; every team, city and player name is invented in `league.ts`), each with a season of sport-specific box scores, injuries, rest and travel, plus today's slate with matchups already in play. Books re-quote every 1.5 s (`TICK_MS`) around the simulator's fair price plus a slowly mean-reverting market error, so some edges are real and some are the model's own error.
- Kalshi data is real but read-only: `/api/sports-desk?kalshi=<sport>` lists open winner markets for the series in `KALSHI_SERIES` (`sports.ts`) and `?book=<ticker>` returns one order book, both from Kalshi's public `https://external-api.kalshi.com/trade-api/v2` with no key. The scanner's KALSHI LIVE DATA view shows them with depth, VWAP and fees but no model probability (Kalshi has no box scores).
- Every ticket is paper. Nothing in the route, the page or the worker places, changes or cancels an order. The staging tray only renders the request bodies (`orderPayloads` in `orderbook.ts`, both the current `portfolio/events/orders` shape and the older `portfolio/orders` shape) for display. There is no Kalshi API key and none should be added for this page.

## Engine (`src/lib/sports-desk/`, renderer-free, tested by `scripts/sports-desk-tests.ts` in `pnpm test`)

- `sports.ts`: per-sport metric schemas (basketball ORtg/DRtg/eFG%/TOV%/ORB%/FTR/pace; football EPA/play, success rates, explosive rate, red-zone TD%, giveaways; baseball wOBA, xwOBA, SP FIP/xFIP, bullpen pitches last three days; hockey xGF%, CF%, HDCF%, GSAx), margin spread, home edge, clock and book depth.
- `engine.ts`: `indexLeague` scores every team-game once: metric minus what that opponent had allowed before that day (shrunk by three pseudo-games), signed and divided by the metric's spread. `teamForm` takes the last five, EWMA with α = 0.35 (newest weight ÷ oldest ≈ 5.6), volatility, season composite, radar axes and the injury shock in Elo. `trainSportModel` bags 7 gradient-boosted stump models (`boost.ts`, Newton leaves with L2, the XGBoost split gain at depth one) on a three-season archive league, calibrates them with isotonic regression on out-of-bag predictions, Platt-calibrates the Glicko-2 prior (`glicko.ts`, Glickman 2012 including the volatility step), stacks model and prior with a ridge logistic regression, and scores everything out of sample on the current season (Brier, calibration bins). `predict` returns the posterior and a 90% interval from bag spread, rating deviation and L5 volatility. `liveProbability` is the in-play Brownian bridge on margin, time left, possession and pace.
- `orderbook.ts`: YES asks from NO bids, VWAP fill for a dollar stake, Kalshi fee `ceil(0.07·C·P·(1−P))` to the cent, net edge, Kelly sized against its own slippage, and `parseKalshiBook` for `orderbook_fp` (dollar strings) and the older cent format.
- `combos.ts`: eligible legs (one side per matchup), exhaustive search up to 6,000 combinations or weighted sampling above that, objectives Max Sharpe / Max net EV / High-probability anchor, exposure cap per leg, 10,000-trial Monte Carlo per slip (Beta fitted to each leg's interval), swap-weakest-leg. Combo price is the product of leg VWAPs with the fee on that price.
- `desk.worker.ts` + `client.ts`: training (about 2 s for all six sports) and solving run in a Web Worker, with a main-thread fallback.

## Page (`src/components/sports-desk/`, lazy-loaded from `AdminPanel.tsx`, styles in `sports-desk.css` scoped under `.sdk`)

`SportsDesk.tsx` (state, ticking, settlement, keyboard: G generate, 1–3 tabs, R sync, T tray, F full screen, Esc), `DeskHeader.tsx`, `ControlRail.tsx`, `ComboCard.tsx`, `MarketScannerTable.tsx` (sortable, tick flashes, + Add leg to a custom slip), `ForensicL5Drawer.tsx` (L5 tables, Recharts radar, depth step chart with the VWAP line, model diagnostics), `ExecutionBlotter.tsx` (marks at best bid, P&L, calibration chart), `StagingTray.tsx` (stakes, exposure checks, payloads, paper execute). Visible text says matchup, never game.

## Data

D1 `sports_desk_tickets` (migration 0066, also created on first use): one row per paper ticket per admin, `legs_json` with ticker, side, label, model probability, entry price and result. A ticket's id starts with the page session's key; open tickets from an earlier page session are marked `void` on load because the simulated board restarts.
