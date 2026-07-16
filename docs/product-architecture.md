# Pine Strategy Audit Product Architecture

## Purpose

Pine Strategy Audit is a local-first product for reviewing TradingView Pine v6 `strategy()` code before trusting webhook automation or backtest results.

The product answers three questions in order:

1. Is the Pine code structurally safe enough to trust?
2. Can the strategy be executed locally against bar data?
3. Does the local result match TradingView closely enough to use for decisions?

The platform must be honest. If a strategy uses unsupported Pine features, unsafe higher-timeframe access, repaint-prone logic, or webhook payload gaps, it should return a clear verdict instead of producing misleading performance numbers.

## Current Product Shape

```mermaid
flowchart TD
    A["Paste or upload Pine v6 strategy"] --> B["Static Audit"]
    B --> C["Trust Findings"]
    C --> D{"Safe enough to execute?"}
    D -->|"No"| E["Not Reliable Report"]
    D -->|"Yes / Warning"| F["Pine Runner"]
    G["Market Data"] --> F
    F --> H["Trade Ledger"]
    F --> I["Equity Curve"]
    H --> J["Performance Metrics"]
    I --> J
    J --> K["Final Evaluation Report"]
```

## Repository Layout

```text
apps/
  cli/
    audit-file.mjs          Command-line Pine audit entrypoint
  web/
    server.mjs              Local HTTP server and API
    public/
      index.html            Browser UI
      main.js               UI behavior and API calls
      styles.css            UI styling

packages/
  audit-core/
    src/                    Static Pine trust audit engine
  market-data/
    src/                    Binance client, local candle storage, sync helpers
  performance/
    src/                    Backtest metrics and grading
  pine-runner/
    src/
      runner.mjs            Pine subset parser/runtime
      order-engine.mjs      Strategy order simulation
      mtf-context.mjs       Higher-timeframe context and lookahead_off mapping

scripts/
  run-tests.mjs             Test runner
  start-web-server.ps1      Windows helper
  start-web-port.mjs        Port-specific web startup helper

docs/
  product-architecture.md   This architecture document
  backtest-qa-report.md     Backtest QA notes
  development-plan.md       Development plan
  qa-ui-report.md           UI QA notes
```

## Core Modules

### Audit Core

Static audit runs before backtesting.

Responsibilities:

- Detect Pine version and ensure Pine v6 `strategy()` scope.
- Flag future-looking and repaint risks.
- Inspect `request.security()` usage.
- Check strategy order and alert alignment.
- Check whether webhook payloads are structured enough for automation.
- Return `PASS`, `WARNING`, `FAIL`, or `UNVERIFIABLE`.

### Pine Runner

The Pine runner executes a growing Pine v6 subset.

Currently supported areas include:

- Multiline `strategy()` declaration.
- Assignments, typed declarations, `var`, and reassignment.
- `if`, `else if`, `else`, `for`.
- User functions using `name(args) =>`.
- Ternary expressions.
- Tuple literal and destructuring.
- History references such as `close[1]` and `close[len]`.
- Common `math.*`, `ta.*`, `na()`, `nz()`, `int()`, `float()`, `bool()`.
- `request.security()` foundation for `240`, `D`, and `1D` with conservative `lookahead_off`.
- Chart-only calls such as `plot()` and `plotshape()` as no-op.

### MTF Context

`mtf-context.mjs` provides higher-timeframe mapping.

Responsibilities:

- Aggregate lower timeframe candles into higher timeframe candles.
- Map each main timeframe bar to the latest confirmed higher timeframe bar.
- Prevent future data leakage under `barmerge.lookahead_off`.
- Provide the foundation for 2H strategies reading 4H and Daily values.

### Order Engine

The order engine simulates TradingView strategy order behavior.

Currently supported areas include:

- `strategy.entry()`
- `strategy.exit()`
- `strategy.close()`
- `strategy.close_all()`
- Dynamic `qty=`
- `qty_percent`
- `limit` and `stop`
- Entry IDs and `from_entry`
- `strategy.position_size`
- `strategy.position_avg_price`
- `strategy.opentrades`
- `strategy.opentrades.entry_id(i)`
- `strategy.equity`

Known limitation:

- `strategy.exit()` is still not a full TradingView persistent order model. It is reliable only when the script reissues exit rules on each bar.

### Market Data

Market data is local-first.

Responsibilities:

- Support BTCUSDT and ETHUSDT first.
- Support `1m`, `5m`, `15m`, `30m`, `1h`, `2h`, `4h`, and `1d`.
- Read local JSONL and CSV candle files.
- Report missing ranges.
- Provide a backfill interface using an injectable fetcher.
- Use Binance public klines as the default remote source.

### Performance

Performance calculation consumes the trade ledger and equity curve.

Metrics include:

- Trade count
- Net profit
- Gross profit/loss
- Win rate
- Profit factor
- Average trade
- Max drawdown
- Long/short breakdown
- Equity curve
- Final grade

## Runtime Flow

```mermaid
sequenceDiagram
    participant User
    participant WebUI
    participant Server
    participant Audit
    participant Runner
    participant Data
    participant Performance

    User->>WebUI: Paste/upload Pine strategy
    WebUI->>Server: POST /api/audit
    Server->>Audit: auditPineStrategy(source)
    Audit-->>Server: findings + verdict
    Server-->>WebUI: audit report

    User->>WebUI: Run Backtest
    WebUI->>Server: POST /api/backtest
    Server->>Audit: run static audit first
    Server->>Data: load candles
    Server->>Runner: runPineStrategy(source, candles)
    Runner-->>Server: trades + equity + support status
    Server->>Performance: evaluatePerformance()
    Server-->>WebUI: final verdict + metrics
```

## Level 5 Strategy Roadmap

The user-provided NERIF strategy is Level 5 because it combines:

- 2H chart execution.
- 4H and Daily `request.security()`.
- User-defined functions.
- Tuple returns and destructuring.
- Stateful variables.
- Dynamic history offsets.
- Pyramiding.
- Partial exits.
- Dynamic position sizing.
- Multiple entry IDs.
- Higher-timeframe confirmation.

Current Level 5 progress:

- Parser can pass the main NERIF syntax shape.
- Runner can execute the strategy against synthetic 2H candles.
- MTF `lookahead_off` foundation exists.
- Order engine supports the main API surface used by the strategy.

Remaining work before production-grade Level 5:

- Use real BTCUSDT/ETHUSDT 2H, 4H, and 1D data.
- Compare local trades against TradingView exported trade list.
- Implement fuller `strategy.exit()` persistent order behavior.
- Support more exact TradingView session/timezone behavior.
- Support `barmerge.gaps_*` if needed.
- Add commission, slippage, and margin parity checks.

## GitHub Upload Plan

Recommended GitHub structure:

```text
README.md
product-spec.md
docs/product-architecture.md
docs/development-plan.md
docs/backtest-qa-report.md
apps/
packages/
scripts/
package.json
pnpm-lock.yaml
start-web.cmd
```

Do not upload:

```text
node_modules/
.pnpm-store/
temporary logs
private user Pine files
backtest result records unless explicitly intended
```

Recommended `.gitignore`:

```text
node_modules/
.pnpm-store/
*.log
.tmp-*.log
```

## Local Run

Use CMD and keep the window open:

```cmd
cd /d "C:\Users\cjyie\Documents\Github build"
start-web.cmd
```

Then open:

```text
http://127.0.0.1:4177/
```

