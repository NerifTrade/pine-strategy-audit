# TradingView Pine v6 Strategy Audit Platform

## Product Positioning

Build a SaaS and local-first audit platform that answers one primary question:

> Can this Pine v6 strategy be trusted for webhook-driven automated trading?

The platform audits strategy code before interpreting backtest performance. If the strategy has future-looking logic, repaint risk, unsafe higher-timeframe access, or webhook/strategy mismatch, the report must say that the backtest and webhook behavior are not reliable.

## Product Boundary

In scope:

- Pine v6 `strategy` scripts only.
- Pasted Pine code and uploaded `.pine` files.
- BTCUSDT and ETHUSDT first.
- Bar-based data only, no tick simulation.
- Timeframes: `1m`, `5m`, `15m`, `30m`, `1h`, `2h`, `4h`, `1d`.
- Free historical data target: 2017 to now.
- Static code audit for future functions, repaint risk, `request.security`, webhook payload, and strategy/alert alignment.
- Optional TradingView exported strategy results for stronger verification.
- Web report, JSON report, and Markdown report.

Out of scope for the first product:

- Indicator scripts.
- Pine v4/v5 compatibility.
- Full exchange execution state machine.
- Tick-level replay.
- Profit optimization or strategy discovery.

## Verdict Model

- `PASS`: No critical trust issue found.
- `WARNING`: Strategy is usable only after reviewing listed risks.
- `FAIL`: Strategy is not suitable for webhook automation until fixed.
- `UNVERIFIABLE`: Code uses constructs the current engine cannot confidently audit.

## Architecture

```mermaid
flowchart TD
    A["Paste/upload Pine v6 strategy"] --> B["Audit Core"]
    B --> C["Future-function and repaint checks"]
    B --> D["Webhook and strategy alignment checks"]
    B --> E["Payload schema checks"]
    C --> F["Trust verdict"]
    D --> F
    E --> F
    F --> G{"Trusted enough?"}
    G -->|"No"| H["Report code is not reliable"]
    G -->|"Yes/partial"| I["Optional TradingView export review"]
    I --> J["Market data coverage check"]
    J --> K["Final report"]
```

## Data Strategy

- Use Binance public market data as the default source.
- Store 1m bars as the canonical intraday base.
- Derive `5m`, `15m`, `30m`, `1h`, `2h`, and `4h` from 1m when possible.
- Store or fetch 1d separately for daily strategies.
- Maintain `sync_state` per `symbol + interval`.
- On startup or request, fetch only missing closed candles.

## MVP Milestones

1. Static Pine v6 strategy audit engine.
2. Binance bar sync module with local JSONL storage.
3. Static web UI for paste/upload audit.
4. JSON and Markdown report generation.
5. Optional TradingView trade-list CSV parser.
6. GitHub/CI integration after core report is stable.

## Backtest Execution Extension

The product should evolve from code trust audit into a limited Pine strategy execution platform. The first executable version must be honest about supported Pine scope.

Execution MVP scope:

- Execute Pine v6 strategy subset only.
- Support common bar-close strategies using `ta.sma`, `ta.ema`, `ta.crossover`, `ta.crossunder`, `strategy.entry`, and `strategy.close`.
- Use bar data supplied to the backtest API first; then connect the market-data cache and Binance sync.
- Return `supported: false` with reasons for unsupported constructs instead of producing misleading results.
- Combine code audit, backtest metrics, equity curve, trade ledger, and webhook readiness into one final evaluation.

Do not claim full TradingView parity until a broader Pine runtime and order engine are implemented.
