import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { auditPineStrategy, toMarkdown } from "../../packages/audit-core/src/index.mjs";
import { fetchKlines } from "../../packages/market-data/src/index.mjs";
import { evaluatePerformance, gradePerformance } from "../../packages/performance/src/index.mjs";
import { runPineStrategy } from "../../packages/pine-runner/src/index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "public");

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body, null, 2));
}

async function readRequestBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

const timeframeMs = {
  "1m": 60_000,
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "30m": 30 * 60_000,
  "1h": 60 * 60_000,
  "2h": 2 * 60 * 60_000,
  "4h": 4 * 60 * 60_000,
  "1d": 24 * 60 * 60_000
};

function parseDateMs(value, fallback) {
  if (!value) return fallback;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : fallback;
}

function normalizeBacktestOptions(raw = {}) {
  const symbol = raw.symbol === "ETHUSDT" ? "ETHUSDT" : "BTCUSDT";
  const timeframe = timeframeMs[raw.timeframe] ? raw.timeframe : "1h";
  const initialCapital = Number.isFinite(Number(raw.initialCapital)) ? Number(raw.initialCapital) : 10_000;
  const quantity = Number.isFinite(Number(raw.quantity)) ? Number(raw.quantity) : 1;
  const endTime = parseDateMs(raw.endDate, Date.now());
  const startTime = parseDateMs(raw.startDate, endTime - timeframeMs[timeframe] * 500);
  return { symbol, timeframe, initialCapital, quantity, startTime, endTime };
}

async function loadBacktestCandles(body, options) {
  if (Array.isArray(body.candles) && body.candles.length > 0) {
    return {
      candles: body.candles.map((candle, index) => ({
        ...candle,
        openTime: Number(candle.openTime ?? candle.time ?? index),
        time: candle.time ?? candle.openTime ?? index,
        open: Number(candle.open),
        high: Number(candle.high),
        low: Number(candle.low),
        close: Number(candle.close),
        volume: Number(candle.volume ?? 0)
      })),
      dataSource: "request-candles",
      truncated: false
    };
  }

  const maxBars = 5000;
  const candles = [];
  let cursor = options.startTime;
  while (cursor <= options.endTime && candles.length < maxBars) {
    const batch = await fetchKlines({
      symbol: options.symbol,
      interval: options.timeframe,
      startTime: cursor,
      endTime: options.endTime,
      limit: Math.min(1000, maxBars - candles.length)
    });
    if (batch.length === 0) break;
    candles.push(...batch);
    cursor = batch.at(-1).openTime + timeframeMs[options.timeframe];
  }

  return {
    candles,
    dataSource: "binance-klines",
    truncated: candles.length >= maxBars
  };
}

function finalBacktestVerdict(auditReport, runnerResult, metrics) {
  if (auditReport.verdict === "FAIL" || auditReport.verdict === "UNVERIFIABLE") return "NOT RELIABLE";
  if (!runnerResult.supported) return "NOT EXECUTABLE";
  const grade = gradePerformance(metrics);
  if (auditReport.verdict === "PASS" && grade === "GOOD") return "DEPLOYABLE CANDIDATE";
  if (grade === "BAD") return "NOT PROFITABLE";
  return "NEEDS REVIEW";
}

function backtestSummary({ options, loadResult, runnerResult, metrics, auditReport }) {
  if (!runnerResult.supported) {
    return `The Pine subset runner could not execute this strategy: ${runnerResult.reasons.join("; ")}`;
  }
  return [
    `${options.symbol} ${options.timeframe} executed on ${loadResult.candles.length} bars from ${loadResult.dataSource}.`,
    `Code trust: ${auditReport.verdict}.`,
    `Performance grade: ${gradePerformance(metrics)}.`,
    loadResult.truncated ? "Dataset was truncated at the API safety limit." : "Dataset was not truncated."
  ].join(" ");
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method === "POST" && url.pathname === "/api/audit") {
      const body = JSON.parse(await readRequestBody(req));
      const report = auditPineStrategy(body.source ?? "", { inputMode: body.inputMode ?? "paste" });
      sendJson(res, 200, { ...report, markdown: toMarkdown(report) });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/backtest") {
      const body = JSON.parse(await readRequestBody(req));
      const options = normalizeBacktestOptions(body.options ?? {});
      const auditReport = auditPineStrategy(body.source ?? "", { inputMode: body.inputMode ?? "backtest" });
      if (auditReport.verdict === "FAIL" || auditReport.verdict === "UNVERIFIABLE") {
        sendJson(res, 422, {
          verdict: "NOT RELIABLE",
          summary: "Code trust audit failed, so the backtest was not executed. Fix the Pine source before trusting performance output.",
          audit: auditReport,
          options,
          metrics: {},
          trades: [],
          tradeSummary: [],
          equityCurve: []
        });
        return;
      }

      let loadResult;
      try {
        loadResult = await loadBacktestCandles(body, options);
      } catch (error) {
        sendJson(res, 422, {
          verdict: "DATA UNAVAILABLE",
          summary: `Could not load market data for ${options.symbol} ${options.timeframe}: ${error.message}`,
          audit: auditReport,
          options,
          metrics: {},
          trades: [],
          tradeSummary: [],
          equityCurve: []
        });
        return;
      }
      if (loadResult.candles.length < 2) {
        sendJson(res, 422, {
          verdict: "DATA UNAVAILABLE",
          summary: "Backtest needs at least two OHLCV candles. Provide `candles` in the request or use a reachable Binance data range.",
          audit: auditReport,
          options,
          dataSource: loadResult.dataSource
        });
        return;
      }

      const runnerResult = runPineStrategy(body.source ?? "", loadResult.candles, {
        initialCapital: options.initialCapital,
        quantity: options.quantity
      });
      const metrics = evaluatePerformance(runnerResult.trades, {
        initialCapital: options.initialCapital,
        equityPoints: runnerResult.equity
      });
      const verdict = finalBacktestVerdict(auditReport, runnerResult, metrics);
      sendJson(res, 200, {
        verdict,
        summary: backtestSummary({ options, loadResult, runnerResult, metrics, auditReport }),
        options,
        dataSource: loadResult.dataSource,
        truncated: loadResult.truncated,
        supported: runnerResult.supported,
        unsupportedReasons: runnerResult.reasons,
        audit: auditReport,
        performanceGrade: gradePerformance(metrics),
        metrics,
        trades: runnerResult.trades,
        tradeSummary: runnerResult.trades,
        equityCurve: metrics.equityCurve,
        openPosition: runnerResult.openPosition
      });
      return;
    }

    const filePath = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const fullPath = path.join(publicDir, filePath);
    if (!fullPath.startsWith(publicDir)) {
      sendJson(res, 400, { error: "bad path" });
      return;
    }

    const content = await readFile(fullPath);
    const ext = path.extname(fullPath);
    const contentType = ext === ".js" ? "text/javascript" : ext === ".css" ? "text/css" : "text/html";
    res.writeHead(200, { "content-type": `${contentType}; charset=utf-8` });
    res.end(content);
  } catch (error) {
    if (error.code === "ENOENT") {
      sendJson(res, 404, { error: "not found" });
      return;
    }
    sendJson(res, 500, { error: error.message });
  }
});

const port = Number(process.env.PORT ?? 4177);
server.listen(port, "127.0.0.1", () => {
  console.log(`Pine Strategy Audit running at http://127.0.0.1:${port}`);
});
