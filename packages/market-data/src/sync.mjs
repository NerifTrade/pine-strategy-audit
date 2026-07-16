import { fetchKlines } from "./binanceClient.mjs";

export const intervalMs = {
  "1m": 60_000,
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "30m": 30 * 60_000,
  "1h": 60 * 60_000,
  "2h": 2 * 60 * 60_000,
  "4h": 4 * 60 * 60_000,
  "1d": 24 * 60 * 60_000
};

export const syncSymbols = ["BTCUSDT", "ETHUSDT"];
export const derivedIntervals = ["5m", "15m", "30m", "1h", "2h", "4h"];

function assertSupportedInterval(interval) {
  if (!intervalMs[interval]) throw new Error(`Unsupported interval: ${interval}`);
}

function assertSyncSymbol(symbol) {
  if (!syncSymbols.includes(symbol)) {
    throw new Error(`Unsupported sync symbol: ${symbol}`);
  }
}

export function closedCandleEnd(nowMs, interval) {
  const step = intervalMs[interval];
  if (!step) throw new Error(`Unsupported interval: ${interval}`);
  return Math.floor(nowMs / step) * step - step;
}

export function validateCandleCoverage(candles, { symbol, interval, fromTime, toTime } = {}) {
  assertSupportedInterval(interval);

  const step = intervalMs[interval];
  const duplicateOpenTimes = [];
  const misalignedOpenTimes = [];
  const unexpectedCandles = [];
  const gaps = [];
  let outOfOrder = false;
  let previousOpenTime = null;
  const byOpenTime = new Map();

  for (const candle of candles) {
    if (symbol && candle.symbol !== symbol) unexpectedCandles.push(candle.openTime);
    if (candle.interval !== interval) unexpectedCandles.push(candle.openTime);
    if (candle.openTime % step !== 0) misalignedOpenTimes.push(candle.openTime);
    if (previousOpenTime != null && candle.openTime < previousOpenTime) outOfOrder = true;
    if (byOpenTime.has(candle.openTime)) duplicateOpenTimes.push(candle.openTime);
    byOpenTime.set(candle.openTime, candle);
    previousOpenTime = candle.openTime;
  }

  const openTimes = [...byOpenTime.keys()].sort((a, b) => a - b);
  const firstOpenTime = openTimes.at(0) ?? null;
  const lastOpenTime = openTimes.at(-1) ?? null;
  const coverageStart = fromTime ?? firstOpenTime;
  const coverageEnd = toTime ?? lastOpenTime;

  if (coverageStart != null && coverageEnd != null && coverageStart <= coverageEnd) {
    for (let expected = coverageStart; expected <= coverageEnd; expected += step) {
      if (!byOpenTime.has(expected)) gaps.push(expected);
    }

    for (const openTime of openTimes) {
      if (openTime < coverageStart || openTime > coverageEnd) unexpectedCandles.push(openTime);
    }
  }

  const expectedCount =
    coverageStart != null && coverageEnd != null && coverageStart <= coverageEnd
      ? Math.floor((coverageEnd - coverageStart) / step) + 1
      : 0;

  return {
    ok:
      gaps.length === 0 &&
      duplicateOpenTimes.length === 0 &&
      misalignedOpenTimes.length === 0 &&
      unexpectedCandles.length === 0 &&
      !outOfOrder,
    symbol: symbol ?? null,
    interval,
    step,
    expectedCount,
    actualCount: candles.length,
    uniqueCount: byOpenTime.size,
    firstOpenTime,
    lastOpenTime,
    gaps,
    duplicateOpenTimes,
    misalignedOpenTimes,
    unexpectedCandles,
    outOfOrder
  };
}

export function deriveBarsFrom1m(candles, { symbol, interval }) {
  assertSupportedInterval(interval);
  if (!derivedIntervals.includes(interval)) {
    throw new Error(`Unsupported derived interval: ${interval}`);
  }

  const sourceReport = validateCandleCoverage(candles, { symbol, interval: "1m" });
  if (!sourceReport.ok) {
    throw new Error(`Cannot derive ${interval} bars from discontinuous 1m candles`);
  }

  const targetStep = intervalMs[interval];
  const sourcePerTarget = targetStep / intervalMs["1m"];
  const groups = new Map();

  for (const candle of candles) {
    const bucketOpenTime = Math.floor(candle.openTime / targetStep) * targetStep;
    const group = groups.get(bucketOpenTime) ?? [];
    group.push(candle);
    groups.set(bucketOpenTime, group);
  }

  const bars = [];
  for (const [openTime, group] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
    const sorted = group.sort((a, b) => a.openTime - b.openTime);
    if (sorted.length !== sourcePerTarget) continue;
    if (sorted[0].openTime !== openTime) continue;
    if (sorted.at(-1).openTime !== openTime + targetStep - intervalMs["1m"]) continue;

    bars.push({
      symbol,
      interval,
      openTime,
      open: sorted[0].open,
      high: Math.max(...sorted.map((candle) => candle.high)),
      low: Math.min(...sorted.map((candle) => candle.low)),
      close: sorted.at(-1).close,
      volume: sorted.reduce((sum, candle) => sum + candle.volume, 0),
      closeTime: sorted.at(-1).closeTime,
      quoteVolume: sorted.reduce((sum, candle) => sum + (candle.quoteVolume ?? 0), 0),
      tradeCount: sorted.reduce((sum, candle) => sum + (candle.tradeCount ?? 0), 0)
    });
  }

  return bars;
}

export function deriveAllBarsFrom1m(candles, { symbol, intervals = derivedIntervals }) {
  return Object.fromEntries(
    intervals.map((interval) => [interval, deriveBarsFrom1m(candles, { symbol, interval })])
  );
}

export async function syncMissingCandles({ store, symbol, interval, fromTime, nowMs = Date.now(), fetchImpl }) {
  assertSyncSymbol(symbol);
  assertSupportedInterval(interval);

  const state = await store.readState();
  const key = `${symbol}:${interval}`;
  const latest = state[key]?.latestOpenTime ?? fromTime - intervalMs[interval];
  let cursor = latest + intervalMs[interval];
  const end = closedCandleEnd(nowMs, interval);
  let total = 0;

  while (cursor <= end) {
    const candles = await fetchKlines({
      symbol,
      interval,
      startTime: cursor,
      endTime: end,
      limit: 1000,
      fetchImpl
    });
    if (candles.length === 0) break;

    const batchEnd = candles.at(-1).openTime;
    const coverage = validateCandleCoverage(candles, { symbol, interval, fromTime: cursor, toTime: batchEnd });
    if (!coverage.ok) {
      throw new Error(`Fetched ${symbol}:${interval} candles failed coverage validation`);
    }

    const last = await store.upsertCandles(symbol, interval, candles);
    state[key] = {
      symbol,
      interval,
      latestOpenTime: last.openTime,
      updatedAt: new Date(nowMs).toISOString()
    };
    await store.writeState(state);
    total += candles.length;
    cursor = last.openTime + intervalMs[interval];
  }

  return { symbol, interval, synced: total, latestOpenTime: state[key]?.latestOpenTime ?? null };
}
