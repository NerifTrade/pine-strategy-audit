const LONG_DIRECTIONS = new Set(["long", "buy"]);
const SHORT_DIRECTIONS = new Set(["short", "sell"]);
const DEFAULT_STARTING_EQUITY = 0;

function toFiniteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function nullableFiniteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function readProfit(trade) {
  const direct = nullableFiniteNumber(trade.pnl ?? trade.profit ?? trade.netProfit ?? trade.pl ?? trade.result);
  if (direct !== null) {
    return direct;
  }

  const quantity = nullableFiniteNumber(trade.quantity ?? trade.qty ?? trade.size ?? trade.contracts ?? trade.units);
  const entry = nullableFiniteNumber(trade.entryPrice ?? trade.entry ?? trade.openPrice);
  const exit = nullableFiniteNumber(trade.exitPrice ?? trade.exit ?? trade.closePrice);
  if (quantity === null || entry === null || exit === null) {
    return 0;
  }

  const direction = normalizeDirection(trade);
  const multiplier = direction === "short" ? -1 : 1;
  const fees = toFiniteNumber(trade.fees ?? trade.commission ?? trade.costs, 0);
  return (exit - entry) * quantity * multiplier - fees;
}

function readEquity(point) {
  if (typeof point === "number") {
    return point;
  }

  return toFiniteNumber(point.equity ?? point.balance ?? point.value ?? point.close);
}

function normalizeDirection(trade) {
  const raw = String(trade.side ?? trade.direction ?? trade.positionSide ?? trade.type ?? "").trim().toLowerCase();
  if (LONG_DIRECTIONS.has(raw)) {
    return "long";
  }
  if (SHORT_DIRECTIONS.has(raw)) {
    return "short";
  }
  return "unknown";
}

function percentChange(value, base) {
  return base > 0 ? (value / base) * 100 : 0;
}

function roundMetric(value) {
  if (!Number.isFinite(value)) {
    return value;
  }

  return Number(value.toFixed(10));
}

function summarizeTrades(trades, direction = null) {
  const filtered = direction ? trades.filter((trade) => normalizeDirection(trade) === direction) : trades;
  const profits = filtered.map(readProfit);
  const winners = profits.filter((profit) => profit > 0);
  const losers = profits.filter((profit) => profit < 0);
  const grossProfit = winners.reduce((sum, profit) => sum + profit, 0);
  const grossLoss = losers.reduce((sum, profit) => sum + profit, 0);
  const netProfit = profits.reduce((sum, profit) => sum + profit, 0);
  const tradeCount = profits.length;

  return {
    tradeCount,
    netProfit: roundMetric(netProfit),
    grossProfit: roundMetric(grossProfit),
    grossLoss: roundMetric(grossLoss),
    winRate: tradeCount > 0 ? roundMetric((winners.length / tradeCount) * 100) : 0,
    profitFactor: grossLoss < 0 ? roundMetric(grossProfit / Math.abs(grossLoss)) : (grossProfit > 0 ? Infinity : 0),
    averageTrade: tradeCount > 0 ? roundMetric(netProfit / tradeCount) : 0,
    averageWin: winners.length > 0 ? roundMetric(grossProfit / winners.length) : 0,
    averageLoss: losers.length > 0 ? roundMetric(grossLoss / losers.length) : 0
  };
}

function buildEquityCurve(trades, equityPoints, startingEquity) {
  if (Array.isArray(equityPoints) && equityPoints.length > 0) {
    return equityPoints.map((point, index) => {
      if (typeof point === "number") {
        return { index, equity: roundMetric(point) };
      }

      return {
        ...point,
        index: point.index ?? index,
        equity: roundMetric(readEquity(point))
      };
    });
  }

  let equity = startingEquity;
  return trades.map((trade, index) => {
    equity += readProfit(trade);
    return {
      index,
      trade,
      equity: roundMetric(equity)
    };
  });
}

function calculateDrawdown(equityCurve, startingEquity) {
  if (equityCurve.length === 0) {
    return { maxDrawdown: 0, maxDrawdownPct: 0 };
  }

  let peak = Math.max(startingEquity, readEquity(equityCurve[0]));
  let maxDrawdown = 0;
  let maxDrawdownPct = 0;

  for (const point of equityCurve) {
    const equity = readEquity(point);
    if (equity > peak) {
      peak = equity;
    }

    const drawdown = peak - equity;
    if (drawdown > maxDrawdown) {
      maxDrawdown = drawdown;
      maxDrawdownPct = peak > 0 ? (drawdown / peak) * 100 : 0;
    }
  }

  return {
    maxDrawdown: roundMetric(maxDrawdown),
    maxDrawdownPct: roundMetric(maxDrawdownPct)
  };
}

function calculateStreaks(trades) {
  let currentWins = 0;
  let currentLosses = 0;
  let maxConsecutiveWins = 0;
  let maxConsecutiveLosses = 0;

  for (const trade of trades) {
    const profit = readProfit(trade);
    if (profit > 0) {
      currentWins += 1;
      currentLosses = 0;
    } else if (profit < 0) {
      currentLosses += 1;
      currentWins = 0;
    } else {
      currentWins = 0;
      currentLosses = 0;
    }

    maxConsecutiveWins = Math.max(maxConsecutiveWins, currentWins);
    maxConsecutiveLosses = Math.max(maxConsecutiveLosses, currentLosses);
  }

  return { maxConsecutiveWins, maxConsecutiveLosses };
}

export function evaluatePerformance(tradeLedger = [], options = {}) {
  if (!Array.isArray(tradeLedger)) {
    throw new TypeError("tradeLedger must be an array");
  }

  const startingEquity = toFiniteNumber(options.startingEquity ?? options.initialCapital, DEFAULT_STARTING_EQUITY);
  const summary = summarizeTrades(tradeLedger);
  const equityCurve = buildEquityCurve(tradeLedger, options.equityPoints ?? options.equityCurve, startingEquity);
  const drawdown = calculateDrawdown(equityCurve, startingEquity);
  const streaks = calculateStreaks(tradeLedger);

  return {
    ...summary,
    netProfitPct: roundMetric(percentChange(summary.netProfit, startingEquity)),
    ...drawdown,
    ...streaks,
    long: summarizeTrades(tradeLedger, "long"),
    short: summarizeTrades(tradeLedger, "short"),
    equityCurve
  };
}

export function gradePerformance(metrics) {
  const rawProfitFactor = Number(metrics?.profitFactor);
  const profitFactor = Number.isNaN(rawProfitFactor) ? 0 : rawProfitFactor;
  const netProfit = toFiniteNumber(metrics?.netProfit);
  const winRate = toFiniteNumber(metrics?.winRate);
  const maxDrawdownPct = toFiniteNumber(metrics?.maxDrawdownPct);
  const tradeCount = toFiniteNumber(metrics?.tradeCount);

  if (tradeCount === 0 || netProfit <= 0 || profitFactor < 1 || maxDrawdownPct >= 35) {
    return "BAD";
  }

  if (profitFactor >= 1.5 && winRate >= 50 && maxDrawdownPct <= 20) {
    return "GOOD";
  }

  return "WEAK";
}

export const performanceGrade = gradePerformance;
