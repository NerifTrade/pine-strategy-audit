# Backtest MVP QA Report

Date: 2026-07-13

## Acceptance Summary

Backtest MVP acceptance verdict: **PASS WITH SCOPED LIMITATIONS**

The system now supports direct Pine v6 strategy upload followed by executable backtest for the supported Pine subset. It can produce a trade ledger, equity curve, performance metrics, performance grade, and final evaluation verdict.

This is not full TradingView parity. It is a scoped MVP runner for common bar-close strategies.

## Verified Capabilities

- `/api/backtest` route exists and returns structured JSON.
- Code trust audit runs before backtest execution.
- `FAIL` / `UNVERIFIABLE` code trust blocks execution with a structured `NOT RELIABLE` report.
- Pine subset runner executes supported strategy code.
- Webhook-related `alert()` and `alert_message` syntax no longer blocks runner execution.
- Performance module calculates metrics and equity curve.
- Web UI contains Backtest MVP controls and result regions.
- Binance market data path works when network access is available.

## Test Results

Automated test suite:

```text
All tests passed.
```

Syntax checks:

```text
server.mjs passed
main.js passed
pine-runner passed
performance passed
```

Request-provided candles smoke test:

```text
verdict: NOT PROFITABLE
performanceGrade: BAD
supported: true
dataSource: request-candles
trades: 2
equityPoints: 12
netProfit: -10
```

Real Binance data smoke test:

```text
verdict: NOT PROFITABLE
performanceGrade: BAD
supported: true
dataSource: binance-klines
trades: 9
equityPoints: 49
summary: BTCUSDT 1h executed on 49 bars from binance-klines. Code trust: WARNING. Performance grade: BAD. Dataset was not truncated.
```

## Supported Pine Subset

- `//@version=6`
- `strategy(...)`
- simple variable assignments
- indentation-based `if` blocks
- `open`, `high`, `low`, `close`, `volume`
- history references such as `close[1]`
- arithmetic and comparison expressions
- `and`, `or`, `not`
- `ta.sma`
- `ta.ema`
- `ta.crossover`
- `ta.crossunder`
- `strategy.entry`
- `strategy.close`
- `alert()` ignored for execution
- `alert_message` ignored for execution

## Current Limitations

- No full TradingView runtime parity.
- No `strategy.exit` stop/limit execution yet.
- No `request.security` execution.
- No arrays, maps, matrices, custom functions, loops, or ternaries.
- No pyramiding, partial exits, commission, slippage, or tick replay yet.
- Network-restricted environments may return `DATA UNAVAILABLE` for Binance unless network access is allowed.

## Final Recommendation

The feature is acceptable as a **Backtest MVP**. The next development step should be `strategy.exit` support with stop/limit handling, followed by commission/slippage and cached market-data integration.
