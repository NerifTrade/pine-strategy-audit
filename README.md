# Pine Strategy Audit

Local-first prototype for auditing TradingView Pine v6 strategy scripts before trusting webhook automation or backtest results.

## Run Locally

This repository is intentionally dependency-light. It uses plain ES modules and can run with Node 18+.

```powershell
$node = "C:\Users\cjyie\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
& $node scripts/run-tests.mjs
& $node apps/web/server.mjs
```

Then open `http://127.0.0.1:4177`.

On Windows you can also run:

```powershell
powershell.exe -ExecutionPolicy Bypass -File scripts\start-web-server.ps1
```

Audit a local Pine file from the command line:

```powershell
& $node apps/cli/audit-file.mjs .\strategy.pine --json report.json --md report.md
```

## Current Scope

- Pine v6 `strategy` code only.
- Static audit for future-looking/repaint risk, `request.security`, strategy/alert alignment, and webhook payload shape.
- Binance BTCUSDT/ETHUSDT bar sync module scaffold.
- JSON and Markdown reports.
- Backtest MVP for a limited Pine subset: `ta.sma`, `ta.ema`, `ta.crossover`, `ta.crossunder`, `strategy.entry`, and `strategy.close`.
- Performance metrics: equity curve, trade count, net profit, drawdown, win rate, profit factor, and final evaluation verdict.

The backtest runner is intentionally not full TradingView parity yet. Unsupported Pine constructs return a structured `NOT EXECUTABLE` style result instead of pretending to run correctly.

See [product-spec.md](product-spec.md) for the product decisions.

See [docs/product-architecture.md](docs/product-architecture.md) for the current system architecture, module boundaries, Level 5 strategy roadmap, and GitHub upload plan.
