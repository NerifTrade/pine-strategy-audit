# Development Plan

## Current Build

The local prototype now has four parts:

- `packages/audit-core`: Pine v6 strategy trust audit rules.
- `packages/market-data`: BTCUSDT/ETHUSDT Binance bar sync, coverage validation, and 1m-to-higher-timeframe aggregation.
- `apps/web`: Static web UI plus local API server for paste/upload audits.
- `apps/cli`: File-based audit entry point for future GitHub/CI use.

## Sub-Agent Split Used

1. Audit core worker
   - Owned `packages/audit-core/**`.
   - Added strategy timing, order alert message, `alertcondition`, and unsupported construct rules.

2. Market data worker
   - Owned `packages/market-data/**`.
   - Added BTC/ETH sync constraints, continuity validation, and derived bar aggregation.

3. Web UI worker
   - Owned `apps/web/**`.
   - Added paste/upload workflow, verdict guidance, data status placeholders, and product timeline.

## Next Work Packages

1. TradingView export ingestion
   - Add `packages/tradingview-export`.
   - Parse list-of-trades CSV and performance summary text/CSV.
   - Cross-check trades against code verdict.

2. Persistent audit history
   - Add report metadata storage without saving Pine source by default.
   - Store source hash, verdict, score, created time, and selected symbol/timeframe.

3. Production data sync
   - Add scheduled sync command for BTCUSDT/ETHUSDT from 2017 to now.
   - Add checkpoint recovery and daily/monthly Binance public-data import.

4. GitHub integration
   - Add CLI JSON output contract for PR checks.
   - Add Markdown report suitable for PR comments.

5. Stronger Pine analysis
   - Parse multiline variable dependencies.
   - Link alert conditions to strategy order conditions.
   - Add rule confidence levels.
