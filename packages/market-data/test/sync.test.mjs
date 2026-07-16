import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  backfillMissingCandles,
  closedCandleEnd,
  deriveAllBarsFrom1m,
  deriveBarsFrom1m,
  JsonMarketStore,
  validateCandleCoverage
} from "../src/index.mjs";

const minute = 60_000;
const start = Date.UTC(2026, 6, 13, 8, 0, 0);

function makeCandle(openTime, index, symbol = "BTCUSDT", interval = "1m") {
  return {
    symbol,
    interval,
    openTime,
    open: 100 + index,
    high: 102 + index,
    low: 99 + index,
    close: 101 + index,
    volume: 10 + index,
    closeTime: openTime + minute - 1,
    quoteVolume: 1000 + index,
    tradeCount: 20 + index
  };
}

function makeMinuteCandles(count, symbol = "BTCUSDT") {
  return Array.from({ length: count }, (_, index) => makeCandle(start + index * minute, index, symbol));
}

export function runMarketDataTests() {
  assert.equal(closedCandleEnd(Date.UTC(2026, 6, 13, 10, 3, 30), "1m"), Date.UTC(2026, 6, 13, 10, 2, 0));
  assert.equal(closedCandleEnd(Date.UTC(2026, 6, 13, 10, 3, 30), "1h"), Date.UTC(2026, 6, 13, 9, 0, 0));

  const continuous = makeMinuteCandles(5, "ETHUSDT");
  assert.deepEqual(validateCandleCoverage(continuous, {
    symbol: "ETHUSDT",
    interval: "1m",
    fromTime: start,
    toTime: start + 4 * minute
  }), {
    ok: true,
    symbol: "ETHUSDT",
    interval: "1m",
    step: minute,
    expectedCount: 5,
    actualCount: 5,
    uniqueCount: 5,
    firstOpenTime: start,
    lastOpenTime: start + 4 * minute,
    gaps: [],
    duplicateOpenTimes: [],
    misalignedOpenTimes: [],
    unexpectedCandles: [],
    outOfOrder: false
  });

  const missingMiddle = [continuous[0], continuous[1], continuous[3], continuous[4]];
  const missingReport = validateCandleCoverage(missingMiddle, {
    symbol: "ETHUSDT",
    interval: "1m",
    fromTime: start,
    toTime: start + 4 * minute
  });
  assert.equal(missingReport.ok, false);
  assert.deepEqual(missingReport.gaps, [start + 2 * minute]);

  const duplicateReport = validateCandleCoverage([...continuous, continuous[2]], {
    symbol: "ETHUSDT",
    interval: "1m",
    fromTime: start,
    toTime: start + 4 * minute
  });
  assert.equal(duplicateReport.ok, false);
  assert.deepEqual(duplicateReport.duplicateOpenTimes, [start + 2 * minute]);

  const derived5m = deriveBarsFrom1m(makeMinuteCandles(15), { symbol: "BTCUSDT", interval: "5m" });
  assert.equal(derived5m.length, 3);
  assert.deepEqual(derived5m[0], {
    symbol: "BTCUSDT",
    interval: "5m",
    openTime: start,
    open: 100,
    high: 106,
    low: 99,
    close: 105,
    volume: 60,
    closeTime: start + 5 * minute - 1,
    quoteVolume: 5010,
    tradeCount: 110
  });

  const partialDerived = deriveBarsFrom1m(makeMinuteCandles(16), { symbol: "BTCUSDT", interval: "15m" });
  assert.equal(partialDerived.length, 1);
  assert.equal(partialDerived[0].openTime, start);

  const fourHours = makeMinuteCandles(240);
  assert.equal(deriveBarsFrom1m(fourHours, { symbol: "BTCUSDT", interval: "5m" }).length, 48);
  assert.equal(deriveBarsFrom1m(fourHours, { symbol: "BTCUSDT", interval: "15m" }).length, 16);
  assert.equal(deriveBarsFrom1m(fourHours, { symbol: "BTCUSDT", interval: "30m" }).length, 8);
  assert.equal(deriveBarsFrom1m(fourHours, { symbol: "BTCUSDT", interval: "1h" }).length, 4);
  assert.equal(deriveBarsFrom1m(fourHours, { symbol: "BTCUSDT", interval: "2h" }).length, 2);
  assert.equal(deriveBarsFrom1m(fourHours, { symbol: "BTCUSDT", interval: "4h" }).length, 1);

  const allDerived = deriveAllBarsFrom1m(fourHours, { symbol: "BTCUSDT" });
  assert.deepEqual(Object.keys(allDerived), ["5m", "15m", "30m", "1h", "2h", "4h"]);
  assert.equal(allDerived["5m"].length, 48);
  assert.equal(allDerived["4h"].length, 1);

  assert.throws(
    () => deriveBarsFrom1m(missingMiddle, { symbol: "ETHUSDT", interval: "5m" }),
    /Cannot derive 5m bars from discontinuous 1m candles/
  );

  return runMarketDataStoreTests();
}

export async function runMarketDataStoreTests() {
  const root = mkdtempSync(path.join(tmpdir(), "market-data-store-"));
  try {
    const store = new JsonMarketStore(root);
    const twoHours = 2 * 60 * minute;
    const twoHourStart = Date.UTC(2026, 6, 13, 0, 0, 0);
    const candle0 = {
      symbol: "BTCUSDT",
      interval: "2h",
      openTime: twoHourStart,
      open: 100,
      high: 110,
      low: 95,
      close: 105,
      volume: 10,
      closeTime: twoHourStart + twoHours - 1,
      quoteVolume: 1000,
      tradeCount: 20
    };
    const candle2 = {
      ...candle0,
      openTime: twoHourStart + 2 * twoHours,
      open: 120,
      high: 130,
      low: 115,
      close: 125,
      volume: 12,
      closeTime: twoHourStart + 3 * twoHours - 1
    };
    await store.upsertCandles("BTCUSDT", "2h", [candle0, candle2]);

    const missingMiddle = await store.readCandles({
      symbol: "BTCUSDT",
      timeframe: "2h",
      start: twoHourStart,
      end: twoHourStart + 2 * twoHours
    });
    assert.equal(missingMiddle.candles.length, 2);
    assert.deepEqual(missingMiddle.missingRanges, [{ start: twoHourStart + twoHours, end: twoHourStart + twoHours }]);
    assert.equal(missingMiddle.coverage.expectedCount, 3);

    const csvPath = store.csvCandlesPath("ETHUSDT", "2h");
    mkdirSync(path.dirname(csvPath), { recursive: true });
    writeFileSync(
      csvPath,
      [
        "openTime,open,high,low,close,volume",
        `${twoHourStart},200,210,190,205,15`,
        `${twoHourStart + twoHours},205,215,195,210,16`
      ].join("\n")
    );
    const csvResult = await store.readCandles({
      symbol: "ETHUSDT",
      interval: "2h",
      start: twoHourStart,
      end: twoHourStart + twoHours
    });
    assert.equal(csvResult.candles.length, 2);
    assert.deepEqual(csvResult.missingRanges, []);
    assert.equal(csvResult.candles[1].close, 210);

    const missingAll = await store.readCandles({
      symbol: "ETHUSDT",
      interval: "4h",
      start: twoHourStart,
      end: twoHourStart + 2 * twoHours
    });
    assert.deepEqual(missingAll.missingRanges, [{ start: twoHourStart, end: twoHourStart + 2 * twoHours }]);

    const filled = await backfillMissingCandles({
      store,
      symbol: "BTCUSDT",
      interval: "2h",
      start: twoHourStart,
      end: twoHourStart + 2 * twoHours,
      fetchKlinesImpl: async ({ startTime, endTime }) => [
        {
          ...candle0,
          openTime: startTime,
          open: 110,
          high: 120,
          low: 105,
          close: 115,
          closeTime: startTime + twoHours - 1
        }
      ]
    });
    assert.equal(filled.backfilled, 1);
    assert.equal(filled.candles.length, 3);
    assert.deepEqual(filled.missingRanges, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
