import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fetchKlines } from "./binanceClient.mjs";
import { intervalMs, validateCandleCoverage } from "./sync.mjs";

export const storeSymbols = ["BTCUSDT", "ETHUSDT"];
export const storeIntervals = ["1m", "5m", "15m", "30m", "1h", "2h", "4h", "1d"];

function normalizeInterval(interval, timeframe) {
  const value = interval ?? timeframe;
  if (!storeIntervals.includes(value)) throw new Error(`Unsupported candle interval: ${value}`);
  return value;
}

function assertStoreSymbol(symbol) {
  if (!storeSymbols.includes(symbol)) throw new Error(`Unsupported candle symbol: ${symbol}`);
}

function parseTimeValue(value, field) {
  if (value == null || value === "") return null;
  const numberValue = Number(value);
  if (Number.isFinite(numberValue)) return numberValue;
  const dateValue = Date.parse(value);
  if (Number.isFinite(dateValue)) return dateValue;
  throw new Error(`Invalid ${field}: ${value}`);
}

function normalizeCandle(raw, { symbol, interval }) {
  const openTime = parseTimeValue(raw.openTime ?? raw.time ?? raw.timestamp, "openTime");
  if (openTime == null) throw new Error("Candle is missing openTime");

  const candleSymbol = raw.symbol ?? symbol;
  const candleInterval = raw.interval ?? raw.timeframe ?? interval;
  return {
    symbol: candleSymbol,
    interval: candleInterval,
    openTime,
    open: Number(raw.open),
    high: Number(raw.high),
    low: Number(raw.low),
    close: Number(raw.close),
    volume: Number(raw.volume ?? 0),
    closeTime: parseTimeValue(raw.closeTime, "closeTime") ?? openTime + intervalMs[interval] - 1,
    quoteVolume: Number(raw.quoteVolume ?? 0),
    tradeCount: Number(raw.tradeCount ?? 0)
  };
}

function parseJsonl(content, context) {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => normalizeCandle(JSON.parse(line), context));
}

function parseCsvLine(line) {
  const cells = [];
  let current = "";
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"' && line[index + 1] === '"') {
      current += '"';
      index += 1;
    } else if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === "," && !inQuotes) {
      cells.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells.map((cell) => cell.trim());
}

function parseCsv(content, context) {
  const lines = content.split(/\r?\n/).filter((line) => line.trim());
  if (lines.length === 0) return [];
  const headers = parseCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line);
    const raw = Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]));
    return normalizeCandle(raw, context);
  });
}

function toMissingRanges(gaps, step) {
  if (gaps.length === 0) return [];
  const ranges = [];
  let start = gaps[0];
  let previous = gaps[0];

  for (const gap of gaps.slice(1)) {
    if (gap === previous + step) {
      previous = gap;
      continue;
    }
    ranges.push({ start, end: previous });
    start = gap;
    previous = gap;
  }
  ranges.push({ start, end: previous });
  return ranges;
}

export class JsonMarketStore {
  constructor(rootDir) {
    this.rootDir = rootDir;
  }

  statePath() {
    return path.join(this.rootDir, "sync-state.json");
  }

  candlesPath(symbol, interval) {
    return path.join(this.rootDir, "candles", symbol, `${interval}.jsonl`);
  }

  csvCandlesPath(symbol, interval) {
    return path.join(this.rootDir, "candles", symbol, `${interval}.csv`);
  }

  async readState() {
    try {
      return JSON.parse(await readFile(this.statePath(), "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return {};
      throw error;
    }
  }

  async writeState(state) {
    await mkdir(this.rootDir, { recursive: true });
    await writeFile(this.statePath(), `${JSON.stringify(state, null, 2)}\n`);
  }

  async upsertCandles(symbol, interval, candles) {
    const file = this.candlesPath(symbol, interval);
    await mkdir(path.dirname(file), { recursive: true });

    let existing = [];
    try {
      const content = await readFile(file, "utf8");
      existing = content.trim() ? content.trim().split("\n").map((line) => JSON.parse(line)) : [];
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }

    const byOpenTime = new Map(existing.map((candle) => [candle.openTime, candle]));
    for (const candle of candles) byOpenTime.set(candle.openTime, candle);
    const sorted = [...byOpenTime.values()].sort((a, b) => a.openTime - b.openTime);
    await writeFile(file, `${sorted.map((candle) => JSON.stringify(candle)).join("\n")}\n`);
    return sorted.at(-1) ?? null;
  }

  async readCandles({ symbol, interval, timeframe, start, end }) {
    assertStoreSymbol(symbol);
    const normalizedInterval = normalizeInterval(interval, timeframe);
    const step = intervalMs[normalizedInterval];
    const fromTime = parseTimeValue(start, "start");
    const toTime = parseTimeValue(end, "end");
    if (fromTime == null || toTime == null) throw new Error("readCandles requires start and end");
    if (fromTime > toTime) throw new Error("readCandles start must be before or equal to end");

    const files = [
      { path: this.candlesPath(symbol, normalizedInterval), format: "jsonl" },
      { path: this.csvCandlesPath(symbol, normalizedInterval), format: "csv" }
    ];
    const loaded = [];
    const missingFiles = [];

    for (const file of files) {
      try {
        const content = await readFile(file.path, "utf8");
        const parsed =
          file.format === "jsonl"
            ? parseJsonl(content, { symbol, interval: normalizedInterval })
            : parseCsv(content, { symbol, interval: normalizedInterval });
        loaded.push(...parsed);
      } catch (error) {
        if (error.code === "ENOENT") {
          missingFiles.push(file.path);
          continue;
        }
        throw error;
      }
    }

    const byOpenTime = new Map();
    for (const candle of loaded) {
      if (candle.symbol === symbol && candle.interval === normalizedInterval) byOpenTime.set(candle.openTime, candle);
    }

    const candles = [...byOpenTime.values()]
      .filter((candle) => candle.openTime >= fromTime && candle.openTime <= toTime)
      .sort((a, b) => a.openTime - b.openTime);
    const coverage = validateCandleCoverage(candles, {
      symbol,
      interval: normalizedInterval,
      fromTime,
      toTime
    });

    return {
      symbol,
      interval: normalizedInterval,
      start: fromTime,
      end: toTime,
      candles,
      missingRanges: toMissingRanges(coverage.gaps, step),
      coverage,
      sources: files.filter((file) => !missingFiles.includes(file.path)).map((file) => file.path)
    };
  }

  async ensureCandles({ symbol, interval, timeframe, start, end, fetchMissing }) {
    const normalizedInterval = normalizeInterval(interval, timeframe);
    const initial = await this.readCandles({ symbol, interval: normalizedInterval, start, end });
    if (initial.missingRanges.length === 0 || !fetchMissing) return { ...initial, backfilled: 0 };

    let backfilled = 0;
    for (const range of initial.missingRanges) {
      const candles = await fetchMissing({ symbol, interval: normalizedInterval, start: range.start, end: range.end });
      if (candles?.length) {
        await this.upsertCandles(symbol, normalizedInterval, candles);
        backfilled += candles.length;
      }
    }

    const result = await this.readCandles({ symbol, interval: normalizedInterval, start, end });
    return { ...result, backfilled };
  }
}

export async function backfillMissingCandles({
  store,
  symbol,
  interval,
  timeframe,
  start,
  end,
  fetchKlinesImpl = fetchKlines,
  limit = 1000
}) {
  const normalizedInterval = normalizeInterval(interval, timeframe);
  return store.ensureCandles({
    symbol,
    interval: normalizedInterval,
    start,
    end,
    fetchMissing: async (range) =>
      fetchKlinesImpl({
        symbol,
        interval: normalizedInterval,
        startTime: range.start,
        endTime: range.end,
        limit
      })
  });
}
