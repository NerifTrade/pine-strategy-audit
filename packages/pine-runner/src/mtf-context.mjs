const TIMEFRAME_MS = {
  "1": 60_000,
  "1m": 60_000,
  "5": 5 * 60_000,
  "5m": 5 * 60_000,
  "15": 15 * 60_000,
  "15m": 15 * 60_000,
  "30": 30 * 60_000,
  "30m": 30 * 60_000,
  "60": 60 * 60_000,
  "1h": 60 * 60_000,
  "120": 2 * 60 * 60_000,
  "2h": 2 * 60 * 60_000,
  "240": 4 * 60 * 60_000,
  "4h": 4 * 60 * 60_000,
  "D": 24 * 60 * 60_000,
  "1D": 24 * 60 * 60_000,
  "1d": 24 * 60 * 60_000
};

export function normalizeTimeframe(timeframe) {
  if (typeof timeframe !== "string" && typeof timeframe !== "number") return null;
  const raw = String(timeframe).trim();
  if (TIMEFRAME_MS[raw]) return canonicalTimeframe(TIMEFRAME_MS[raw]);
  const upper = raw.toUpperCase();
  if (TIMEFRAME_MS[upper]) return canonicalTimeframe(TIMEFRAME_MS[upper]);
  const lower = raw.toLowerCase();
  if (TIMEFRAME_MS[lower]) return canonicalTimeframe(TIMEFRAME_MS[lower]);
  return null;
}

export function timeframeMs(timeframe) {
  const normalized = normalizeTimeframe(timeframe);
  return normalized ? TIMEFRAME_MS[normalized] : null;
}

export function createMtfContext(mainCandles, options = {}) {
  const mainTimeframe = normalizeTimeframe(options.timeframe ?? options.mainTimeframe) ?? inferTimeframe(mainCandles);
  const mainStep = timeframeMs(mainTimeframe) ?? inferStep(mainCandles);
  const higherTimeframes = new Map();

  const configured = options.higherTimeframes ?? options.securityCandles ?? {};
  for (const [timeframe, candles] of Object.entries(configured)) {
    const normalized = normalizeTimeframe(timeframe);
    if (!normalized || !Array.isArray(candles)) continue;
    higherTimeframes.set(normalized, sortCandles(candles));
  }

  return {
    mainCandles,
    mainTimeframe,
    mainStep,
    higherTimeframes,
    getHigherCandles(timeframe) {
      const normalized = normalizeTimeframe(timeframe);
      if (!normalized) return [];
      if (!higherTimeframes.has(normalized)) {
        const aggregated = aggregateCandles(mainCandles, {
          sourceStep: mainStep,
          targetTimeframe: normalized,
          symbol: options.symbol
        });
        higherTimeframes.set(normalized, aggregated);
      }
      return higherTimeframes.get(normalized);
    }
  };
}

export function aggregateCandles(candles, { sourceStep, targetTimeframe, symbol } = {}) {
  const targetStep = timeframeMs(targetTimeframe);
  if (!targetStep || !sourceStep || targetStep < sourceStep || targetStep % sourceStep !== 0) return [];

  const groups = new Map();
  for (const candle of candles) {
    const openTime = candleTime(candle);
    if (!Number.isFinite(openTime)) continue;
    const bucketOpenTime = Math.floor(openTime / targetStep) * targetStep;
    const group = groups.get(bucketOpenTime) ?? [];
    group.push(candle);
    groups.set(bucketOpenTime, group);
  }

  const sourcePerTarget = targetStep / sourceStep;
  const bars = [];
  for (const [openTime, group] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
    const sorted = sortCandles(group);
    if (sorted.length !== sourcePerTarget) continue;
    if (candleTime(sorted[0]) !== openTime) continue;
    if (candleTime(sorted.at(-1)) !== openTime + targetStep - sourceStep) continue;
    bars.push({
      symbol: sorted[0].symbol ?? symbol,
      interval: normalizedIntervalLabel(targetTimeframe),
      openTime,
      time: openTime,
      open: Number(sorted[0].open),
      high: Math.max(...sorted.map((candle) => Number(candle.high))),
      low: Math.min(...sorted.map((candle) => Number(candle.low))),
      close: Number(sorted.at(-1).close),
      volume: sorted.reduce((sum, candle) => sum + Number(candle.volume ?? 0), 0),
      closeTime: openTime + targetStep - 1
    });
  }
  return bars;
}

export function confirmedHigherIndex({ mainCandles, mainIndex, mainStep, higherCandles, higherTimeframe }) {
  const targetStep = timeframeMs(higherTimeframe);
  const mainOpen = candleTime(mainCandles[mainIndex]);
  if (!Number.isFinite(mainOpen) || !mainStep || !targetStep) return -1;
  const mainCloseBoundary = mainOpen + mainStep;

  let confirmed = -1;
  for (let index = 0; index < higherCandles.length; index += 1) {
    const htfOpen = candleTime(higherCandles[index]);
    if (!Number.isFinite(htfOpen)) continue;
    if (htfOpen + targetStep <= mainCloseBoundary) confirmed = index;
    if (htfOpen + targetStep > mainCloseBoundary) break;
  }
  return confirmed;
}

export function securitySeriesIndex(mtfContext, mainIndex, timeframe, lookahead = "barmerge.lookahead_off") {
  if (lookahead !== "barmerge.lookahead_off") {
    throw new Error(`Unsupported request.security lookahead: ${lookahead}`);
  }
  const normalized = normalizeTimeframe(timeframe);
  const higherCandles = mtfContext.getHigherCandles(normalized);
  return confirmedHigherIndex({
    mainCandles: mtfContext.mainCandles,
    mainIndex,
    mainStep: mtfContext.mainStep,
    higherCandles,
    higherTimeframe: normalized
  });
}

function inferTimeframe(candles) {
  const step = inferStep(candles);
  const entry = Object.entries(TIMEFRAME_MS).find(([, value]) => value === step);
  return entry?.[0] ?? null;
}

function inferStep(candles) {
  if (!Array.isArray(candles) || candles.length < 2) return null;
  const first = candleTime(candles[0]);
  const second = candleTime(candles[1]);
  const step = second - first;
  return Number.isFinite(step) && step > 0 ? step : null;
}

function candleTime(candle) {
  const value = candle?.openTime ?? candle?.time;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

function sortCandles(candles) {
  return [...candles].sort((left, right) => candleTime(left) - candleTime(right));
}

function normalizedIntervalLabel(timeframe) {
  const ms = timeframeMs(timeframe);
  if (ms === TIMEFRAME_MS["240"]) return "4h";
  if (ms === TIMEFRAME_MS["120"]) return "2h";
  if (ms === TIMEFRAME_MS["D"]) return "1d";
  if (ms === TIMEFRAME_MS["60"]) return "1h";
  return normalizeTimeframe(timeframe);
}

function canonicalTimeframe(ms) {
  if (ms === TIMEFRAME_MS["1"]) return "1m";
  if (ms === TIMEFRAME_MS["5"]) return "5m";
  if (ms === TIMEFRAME_MS["15"]) return "15m";
  if (ms === TIMEFRAME_MS["30"]) return "30m";
  if (ms === TIMEFRAME_MS["60"]) return "60";
  if (ms === TIMEFRAME_MS["120"]) return "120";
  if (ms === TIMEFRAME_MS["240"]) return "240";
  if (ms === TIMEFRAME_MS["D"]) return "D";
  return null;
}
