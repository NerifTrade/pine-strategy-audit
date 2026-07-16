import assert from "node:assert/strict";
import { evaluatePerformance, gradePerformance } from "../src/index.mjs";

export function runPerformanceTests() {
  const trades = [
    { id: "L1", side: "long", pnl: 120 },
    { id: "L2", side: "long", pnl: -40 },
    { id: "S1", side: "short", pnl: 80 },
    { id: "S2", side: "short", pnl: -20 },
    { id: "L3", side: "long", pnl: 60 }
  ];

  const metrics = evaluatePerformance(trades, { startingEquity: 1000 });
  assert.equal(metrics.netProfit, 200);
  assert.equal(metrics.netProfitPct, 20);
  assert.equal(metrics.grossProfit, 260);
  assert.equal(metrics.grossLoss, -60);
  assert.equal(metrics.winRate, 60);
  assert.equal(metrics.profitFactor, 4.3333333333);
  assert.equal(metrics.averageTrade, 40);
  assert.equal(metrics.averageWin, 86.6666666667);
  assert.equal(metrics.averageLoss, -30);
  assert.equal(metrics.tradeCount, 5);
  assert.equal(metrics.maxDrawdown, 40);
  assert.equal(metrics.maxDrawdownPct, 3.5714285714);
  assert.equal(metrics.maxConsecutiveWins, 1);
  assert.equal(metrics.maxConsecutiveLosses, 1);
  assert.deepEqual(metrics.equityCurve.map((point) => point.equity), [1120, 1080, 1160, 1140, 1200]);

  assert.deepEqual(metrics.long, {
    tradeCount: 3,
    netProfit: 140,
    grossProfit: 180,
    grossLoss: -40,
    winRate: 66.6666666667,
    profitFactor: 4.5,
    averageTrade: 46.6666666667,
    averageWin: 90,
    averageLoss: -40
  });
  assert.deepEqual(metrics.short, {
    tradeCount: 2,
    netProfit: 60,
    grossProfit: 80,
    grossLoss: -20,
    winRate: 50,
    profitFactor: 4,
    averageTrade: 30,
    averageWin: 80,
    averageLoss: -20
  });

  const pricedMetrics = evaluatePerformance([
    { direction: "long", entryPrice: 100, exitPrice: 110, quantity: 2, fees: 1 },
    { direction: "short", entryPrice: 100, exitPrice: 95, quantity: 3, commission: 2 },
    { direction: "short", entryPrice: 100, exitPrice: 105, quantity: 1 }
  ], {
    startingEquity: 500,
    equityPoints: [
      { time: 1, equity: 500 },
      { time: 2, equity: 540 },
      { time: 3, equity: 510 },
      { time: 4, equity: 560 }
    ]
  });

  assert.equal(pricedMetrics.netProfit, 27);
  assert.equal(pricedMetrics.maxDrawdown, 30);
  assert.equal(pricedMetrics.maxDrawdownPct, 5.5555555556);
  assert.deepEqual(pricedMetrics.equityCurve.map((point) => point.equity), [500, 540, 510, 560]);
  assert.equal(pricedMetrics.long.netProfit, 19);
  assert.equal(pricedMetrics.short.netProfit, 8);

  assert.equal(gradePerformance(metrics), "GOOD");
  assert.equal(gradePerformance(evaluatePerformance([{ side: "long", pnl: 10 }], { startingEquity: 100 })), "GOOD");
  assert.equal(gradePerformance({ ...metrics, profitFactor: 1.2 }), "WEAK");
  assert.equal(gradePerformance({ ...metrics, netProfit: -1 }), "BAD");
  assert.equal(gradePerformance(evaluatePerformance([])), "BAD");
}
