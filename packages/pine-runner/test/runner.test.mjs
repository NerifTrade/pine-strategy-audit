import assert from "node:assert/strict";
import {
  aggregateCandles,
  createMtfContext,
  securitySeriesIndex,
  runPineStrategy
} from "../src/index.mjs";

function candles(closes) {
  return closes.map((close, index) => ({
    openTime: index,
    open: close - 0.5,
    high: close + 1,
    low: close - 1,
    close,
    volume: 100 + index
  }));
}

function ohlc(rows) {
  return rows.map((row, index) => ({
    openTime: index,
    volume: 100 + index,
    ...row
  }));
}

const twoHours = 2 * 60 * 60_000;
const dayStart = Date.UTC(2026, 0, 1, 0, 0, 0);

function timed2hCandles(closes, start = dayStart) {
  return closes.map((close, index) => ({
    symbol: "BTCUSDT",
    interval: "2h",
    openTime: start + index * twoHours,
    time: start + index * twoHours,
    open: close - 1,
    high: close + 2,
    low: close - 2,
    close,
    volume: 100 + index
  }));
}

export function runPineRunnerTests() {
  const crossover = `//@version=6
strategy("Sma Cross")
fast = ta.sma(close, 2)
slow = ta.sma(close, 3)
if ta.crossover(fast, slow)
    strategy.entry("L", strategy.long)
if close < slow
    strategy.close("L")
`;

  const result = runPineStrategy(crossover, candles([5, 4, 3, 2, 5, 6, 3, 2]), { initialCapital: 1000, quantity: 2 });
  assert.equal(result.supported, true);
  assert.equal(result.orders.length, 2);
  assert.equal(result.trades.length, 1);
  assert.equal(result.trades[0].id, "L");
  assert.equal(result.trades[0].entryBar, 4);
  assert.equal(result.trades[0].exitBar, 6);
  assert.equal(result.trades[0].pnl, -4);
  assert.equal(result.equity.length, 8);
  assert.equal(result.finalEquity, 996);

  const shortUnder = `//@version=6
strategy("Short Cross")
avg = ta.ema(close, 2)
if ta.crossunder(close, avg) and not close[1] < avg[1]
    strategy.entry("S", strategy.short)
if close > avg
    strategy.close("S")
`;
  const shortResult = runPineStrategy(shortUnder, candles([5, 6, 4, 3, 5]), { initialCapital: 500, quantity: 1 });
  assert.equal(shortResult.supported, true);
  assert.equal(shortResult.trades.length, 1);
  assert.equal(shortResult.trades[0].side, "short");
  assert.ok(shortResult.trades[0].pnl < 0);

  const chartOnly = runPineStrategy(`//@version=6
strategy("Chart Only")
plot(close)
`, candles([1, 2, 3]));
  assert.equal(chartOnly.supported, true);

  const badVersion = runPineStrategy(`//@version=5
strategy("Bad")
if close > open
    strategy.entry("L", strategy.long)
`, candles([1, 2, 3]));
  assert.equal(badVersion.supported, false);
  assert.ok(badVersion.reasons.some((reason) => reason.includes("version=6")));

  const webhookStrategy = `//@version=6
strategy("Webhook", overlay=true)
fast = ta.sma(close, 2)
slow = ta.sma(close, 3)
if ta.crossover(fast, slow)
    strategy.entry("L", strategy.long, alert_message='{"action":"buy"}')
    alert('{"action":"buy"}')
if ta.crossunder(fast, slow)
    strategy.close("L")
`;
  const webhookResult = runPineStrategy(webhookStrategy, candles([5, 4, 3, 2, 5, 6, 3, 2]), { initialCapital: 1000 });
  assert.equal(webhookResult.supported, true);
  assert.equal(webhookResult.trades.length, 1);

  const multilineDeclaration = `//@version=6
// Ordinary comments before the declaration are not executable statements.
// The first executable statement starts below and spans multiple lines.
strategy(
    "Multiline",
    overlay=true,
    process_orders_on_close=true
)
if close > open
    strategy.entry("L", strategy.long)
if close < open
    strategy.close("L")
`;
  const multilineResult = runPineStrategy(multilineDeclaration, candles([1, 3, 2, 4, 1]), { initialCapital: 1000 });
  assert.equal(multilineResult.supported, true);

  const inputsAndTypedAssignments = `//@version=6
strategy(
    title="Inputs",
    overlay=true,
    process_orders_on_close=true
)
enabled = input.bool(true, "Enabled", group="Main")
len = input.int(2, "Length", minval=1)
risk = input.float(1.5, "Risk", step=0.1)
start = input.time(timestamp("1970-01-01 00:00"), "Start")
var int hits = na
float trigger = math.max(ta.highest(high, len), close + risk)
hits := na
if enabled and time >= start and close < trigger
    hits := 1
    strategy.entry("L", strategy.long)
if ta.cross(close, ta.sma(close, len))
    strategy.close("L")
`;
  const typedResult = runPineStrategy(inputsAndTypedAssignments, candles([1, 2, 3, 2, 1]), { initialCapital: 1000 });
  assert.equal(typedResult.supported, true);
  assert.ok(typedResult.orders.length >= 1);

  const partialLimit = `//@version=6
strategy("Partial Limit")
if close == 10
    strategy.entry("L", strategy.long)
if close[1] == 10
    strategy.exit("LX", "L", limit=12, qty_percent=50)
if close[1] == 11
    strategy.close("L")
`;
  const partialLimitResult = runPineStrategy(partialLimit, ohlc([
    { open: 10, high: 10.5, low: 9.5, close: 10 },
    { open: 11, high: 12.5, low: 10.5, close: 11 },
    { open: 13, high: 13.5, low: 12.5, close: 13 }
  ]), { initialCapital: 1000, quantity: 2 });
  assert.equal(partialLimitResult.supported, true);
  assert.equal(partialLimitResult.trades.length, 2);
  assert.equal(partialLimitResult.trades[0].exitId, "LX");
  assert.equal(partialLimitResult.trades[0].reason, "limit");
  assert.equal(partialLimitResult.trades[0].qty, 1);
  assert.equal(partialLimitResult.trades[0].exitPrice, 12);
  assert.equal(partialLimitResult.trades[0].pnl, 2);
  assert.equal(partialLimitResult.trades[1].reason, "close");
  assert.equal(partialLimitResult.trades[1].qty, 1);
  assert.equal(partialLimitResult.finalEquity, 1005);

  const stopExit = `//@version=6
strategy("Stop Exit")
if close == 10
    strategy.entry("L", strategy.long)
if strategy.position_size > 0
    strategy.exit("SL", from_entry="L", stop=9)
`;
  const stopResult = runPineStrategy(stopExit, ohlc([
    { open: 10, high: 10.5, low: 9.5, close: 10 },
    { open: 10, high: 10.2, low: 8.8, close: 9.5 }
  ]), { initialCapital: 1000, quantity: 1 });
  assert.equal(stopResult.supported, true);
  assert.equal(stopResult.trades.length, 1);
  assert.equal(stopResult.trades[0].reason, "stop");
  assert.equal(stopResult.trades[0].exitPrice, 9);
  assert.equal(stopResult.finalEquity, 999);

  const strategyRuntimeAdditions = `//@version=6
strategy("Runtime Additions", pyramiding=2)
qty = close - 9
if close == 10
    strategy.entry("L1", strategy.long, qty=qty, comment="ignored")
if close == 11
    strategy.entry("L2", strategy.long, qty=qty, comment="ignored")
firstId = strategy.opentrades.entry_id(0)
if firstId == "L1" and strategy.equity > 1000
    strategy.close_all(comment="flatten")
`;
  const additionsResult = runPineStrategy(strategyRuntimeAdditions, candles([10, 11, 12]), { initialCapital: 1000, quantity: 99 });
  assert.equal(additionsResult.supported, true);
  assert.equal(additionsResult.trades.length, 2);
  assert.equal(additionsResult.trades[0].id, "L1");
  assert.equal(additionsResult.trades[0].qty, 1);
  assert.equal(additionsResult.trades[0].reason, "close_all");
  assert.equal(additionsResult.trades[1].id, "L2");
  assert.equal(additionsResult.trades[1].qty, 2);
  assert.equal(additionsResult.trades[1].reason, "close_all");
  assert.equal(additionsResult.finalEquity, 1001);
  assert.equal(additionsResult.openPosition, null);

  const nonPersistentExit = `//@version=6
strategy("Non Persistent Exit")
if close == 10
    strategy.entry("L", strategy.long)
if close == 10
    strategy.exit("SL", "L", stop=9, comment_loss="ignored", comment_profit="ignored", comment="ignored")
`;
  const nonPersistentResult = runPineStrategy(nonPersistentExit, ohlc([
    { open: 10, high: 10.5, low: 9.5, close: 10 },
    { open: 9.5, high: 9.6, low: 8.8, close: 9 }
  ]), { initialCapital: 1000, quantity: 1 });
  assert.equal(nonPersistentResult.supported, true);
  assert.equal(nonPersistentResult.trades.length, 0);
  assert.equal(nonPersistentResult.openPosition.id, "L");
  assert.equal(nonPersistentResult.finalEquity, 999);

  const ambiguousBracket = `//@version=6
strategy("Ambiguous Bracket")
if close == 10
    strategy.entry("L", strategy.long)
if close[1] == 10
    strategy.exit("BR", "L", stop=9, limit=12)
`;
  const ambiguousResult = runPineStrategy(ambiguousBracket, ohlc([
    { open: 10, high: 10.5, low: 9.5, close: 10 },
    { open: 11, high: 12.5, low: 8.5, close: 11 }
  ]), { initialCapital: 1000, quantity: 1 });
  assert.equal(ambiguousResult.supported, true);
  assert.equal(ambiguousResult.trades.length, 1);
  assert.equal(ambiguousResult.trades[0].reason, "stop");
  assert.equal(ambiguousResult.trades[0].exitPrice, 9);

  const main2h = timed2hCandles([10, 20, 30, 40, 50, 60]);
  const mtf4h = createMtfContext(main2h, { timeframe: "2h", symbol: "BTCUSDT" });
  const fourHourCandles = mtf4h.getHigherCandles("240");
  assert.equal(fourHourCandles.length, 3);
  assert.equal(fourHourCandles[0].close, 20);
  assert.equal(securitySeriesIndex(mtf4h, 0, "240"), -1);
  assert.equal(fourHourCandles[securitySeriesIndex(mtf4h, 1, "240")].close, 20);
  assert.equal(fourHourCandles[securitySeriesIndex(mtf4h, 2, "240")].close, 20);
  assert.equal(fourHourCandles[securitySeriesIndex(mtf4h, 3, "240")].close, 40);

  const twoDays = timed2hCandles(Array.from({ length: 24 }, (_, index) => index + 1));
  const mtfDaily = createMtfContext(twoDays, { timeframe: "2h", symbol: "BTCUSDT" });
  const dailyCandles = mtfDaily.getHigherCandles("D");
  assert.equal(dailyCandles.length, 2);
  assert.equal(dailyCandles[0].close, 12);
  assert.equal(securitySeriesIndex(mtfDaily, 10, "1D"), -1);
  assert.equal(dailyCandles[securitySeriesIndex(mtfDaily, 11, "D")].close, 12);
  assert.equal(dailyCandles[securitySeriesIndex(mtfDaily, 12, "1D")].close, 12);
  assert.equal(dailyCandles[securitySeriesIndex(mtfDaily, 23, "D")].close, 24);

  const incompleteDaily = timed2hCandles(Array.from({ length: 18 }, (_, index) => index + 1));
  const incompleteDailyBars = aggregateCandles(incompleteDaily, {
    sourceStep: twoHours,
    targetTimeframe: "D",
    symbol: "BTCUSDT"
  });
  const incompleteDailyContext = createMtfContext(incompleteDaily, { timeframe: "2h", symbol: "BTCUSDT" });
  assert.equal(incompleteDailyBars.length, 1);
  assert.equal(incompleteDailyBars[0].close, 12);
  assert.equal(incompleteDailyContext.getHigherCandles("D").length, 1);
  assert.equal(incompleteDailyContext.getHigherCandles("D")[securitySeriesIndex(incompleteDailyContext, 17, "D")].close, 12);

  const securityResult = runPineStrategy(`//@version=6
strategy("MTF")
h4Close = request.security(syminfo.tickerid, "240", close, lookahead=barmerge.lookahead_off)
if h4Close == 20
    strategy.entry("L", strategy.long)
`, main2h, { timeframe: "2h", initialCapital: 1000, quantity: 1 });
  assert.equal(securityResult.supported, true);
  assert.equal(securityResult.orders.length, 1);
  assert.equal(securityResult.orders[0].bar, 1);

  const booleanFunction = runPineStrategy(`//@version=6
strategy("Boolean Function")
isBull(src) =>
    src > open
if isBull(close)
    strategy.entry("L", strategy.long)
if not isBull(close)
    strategy.close("L")
`, ohlc([
    { open: 2, high: 3.5, low: 1.5, close: 3 },
    { open: 3, high: 3.5, low: 1.5, close: 2 }
  ]));
  assert.equal(booleanFunction.supported, true);
  assert.equal(booleanFunction.trades.length, 1);

  const functionIfElse = runPineStrategy(`//@version=6
strategy("Function If Else")
direction(src) =>
    result = false
    if src > open
        result := true
    else
        result := false
    result
if direction(close)
    strategy.entry("L", strategy.long)
else if close < open
    strategy.close("L")
`, ohlc([
    { open: 2, high: 3.5, low: 1.5, close: 3 },
    { open: 3, high: 3.5, low: 1.5, close: 2 }
  ]));
  assert.equal(functionIfElse.supported, true);
  assert.equal(functionIfElse.orders.length, 2);

  const ternaryStrategy = runPineStrategy(`//@version=6
strategy("Ternary")
signal = close > open ? true : close < open ? false : na
if signal
    strategy.entry("L", strategy.long)
if not signal
    strategy.close("L")
`, ohlc([
    { open: 2, high: 3.5, low: 1.5, close: 3 },
    { open: 3, high: 3.5, low: 1.5, close: 2 }
  ]));
  assert.equal(ternaryStrategy.supported, true);
  assert.equal(ternaryStrategy.trades.length, 1);

  const tupleFunction = runPineStrategy(`//@version=6
strategy("Tuple Function")
pair() =>
    [close, close[1]]
[nowClose, prevClose] = pair()
if nowClose > prevClose
    strategy.entry("L", strategy.long)
`, candles([1, 2, 3]));
  assert.equal(tupleFunction.supported, true);
  assert.equal(tupleFunction.orders.length, 1);

  const securityTuple = runPineStrategy(`//@version=6
strategy("Security Tuple")
[h4Close, h4Time] = request.security(syminfo.tickerid, "240", [close, time], lookahead=barmerge.lookahead_off)
if h4Close == 20
    strategy.entry("L", strategy.long)
`, main2h, { timeframe: "2h", initialCapital: 1000, quantity: 1 });
  assert.equal(securityTuple.supported, true);
  assert.equal(securityTuple.orders.length, 1);

  const dynamicHistory = runPineStrategy(`//@version=6
strategy("Dynamic History")
len = input.int(2, "Length")
if close > close[len]
    strategy.entry("L", strategy.long)
`, candles([1, 2, 4]));
  assert.equal(dynamicHistory.supported, true);
  assert.equal(dynamicHistory.orders.length, 1);

  const naFunction = runPineStrategy(`//@version=6
strategy("Na Function")
value = na
if na(value) and nz(value) == 0
    strategy.entry("L", strategy.long)
`, candles([1, 2, 3]));
  assert.equal(naFunction.supported, true);
  assert.equal(naFunction.orders.length, 1);

  const compoundAssignment = runPineStrategy(`//@version=6
strategy("Compound Assignment")
count = 0
count += 1
if count == 1
    strategy.entry("L", strategy.long)
`, candles([1, 2, 3]));
  assert.equal(compoundAssignment.supported, true);
  assert.equal(compoundAssignment.orders.length, 1);

  const runtimeBuiltins = runPineStrategy(`//@version=6
strategy("Runtime Builtins")
tr = ta.tr(true)
converted = int(1.8)
plot(close, color=color.orange)
plotshape(barstate.isconfirmed)
if barstate.isconfirmed and tr > 0 and converted == 1
    strategy.entry("L", strategy.long)
`, ohlc([{ open: 1, high: 3, low: 0.5, close: 2 }]));
  assert.equal(runtimeBuiltins.supported, true);
  assert.equal(runtimeBuiltins.orders.length, 1);

  const nerifLine99Shape = runPineStrategy(`//@version=6
strategy("NERIF Line 99 Shape")
entryId = "L"
hasOpenEntry(entryId) =>
    found = false
    if strategy.opentrades > 0
        for i = 0 to strategy.opentrades - 1
            if strategy.opentrades.entry_id(i) == entryId
                found := true
    found
if hasOpenEntry(entryId)
    strategy.close("L")
`, candles([1, 2, 3]));
  assert.equal(nerifLine99Shape.supported, true);
  assert.ok(!nerifLine99Shape.reasons.some((reason) => reason.includes("user-defined function declaration")));
}
