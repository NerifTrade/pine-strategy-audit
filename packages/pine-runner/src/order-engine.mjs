// Order state model:
// - entries are open trade legs keyed by entry id; their signed sum is strategy.position_size.
// - weighted entry price is strategy.position_avg_price, entries.length is strategy.opentrades.
// - pyramiding limits concurrent same-direction entry legs; strategy.exit from_entry filters legs by id.
export function createOrderEngine(options = {}) {
  return {
    initialCapital: numberOption(options.initialCapital, 10_000),
    cash: numberOption(options.initialCapital, 10_000),
    defaultQuantity: numberOption(options.quantity, 1),
    pyramiding: Math.max(1, Math.trunc(numberOption(options.pyramiding, 1))),
    entries: [],
    trades: [],
    orders: []
  };
}

export function enterPosition(engine, candle, bar, id, direction, requestedQty = undefined) {
  if (direction !== "long" && direction !== "short") return;

  const existingSameId = engine.entries.find((entry) => entry.id === id && entry.side === direction);
  if (existingSameId) return;

  if (engine.entries.length > 0 && engine.entries[0].side !== direction) {
    closeMatchingEntries(engine, candle, bar, { fromEntry: null, reason: "reverse", action: "close" });
  }

  const sameDirectionCount = engine.entries.filter((entry) => entry.side === direction).length;
  if (sameDirectionCount >= engine.pyramiding) return;

  const price = numericCandleValue(candle, "close");
  if (price == null) return;

  const qty = requestedQty === undefined ? finitePositiveOrDefault(engine.defaultQuantity, 1) : finitePositiveOrNull(requestedQty);
  if (qty == null) return;
  engine.entries.push({ id, side: direction, qty, entryPrice: price, entryBar: bar });
  engine.orders.push({ bar, id, action: "entry", side: direction, price, qty });
}

export function closePosition(engine, candle, bar, id, reason = "close") {
  closeMatchingEntries(engine, candle, bar, { fromEntry: id, reason, action: "close" });
}

export function closeAllPositions(engine, candle, bar, reason = "close_all") {
  closeMatchingEntries(engine, candle, bar, { fromEntry: null, reason, action: "close_all" });
}

export function exitPosition(engine, candle, bar, exitOrder) {
  const fromEntry = exitOrder.fromEntry ?? null;
  const matches = matchingEntries(engine, fromEntry);
  if (matches.length === 0) return;

  const fill = selectExitFill(candle, matches[0].side, exitOrder);
  if (!fill) return;

  const qtyPercent = Number.isFinite(exitOrder.qtyPercent) ? Math.min(Math.max(exitOrder.qtyPercent, 0), 100) : 100;
  if (qtyPercent <= 0) return;

  closeMatchingEntries(engine, candle, bar, {
    fromEntry,
    reason: fill.reason,
    action: "exit",
    price: fill.price,
    qtyPercent,
    exitId: exitOrder.id
  });
}

export function getPositionSnapshot(engine, candle) {
  if (engine.entries.length === 0) return null;

  const side = engine.entries[0].side;
  const qty = engine.entries.reduce((sum, entry) => sum + entry.qty, 0);
  const entryPrice = weightedEntryPrice(engine.entries);
  const direction = side === "long" ? 1 : -1;
  const close = numericCandleValue(candle, "close");

  return {
    id: engine.entries.length === 1 ? engine.entries[0].id : null,
    side,
    qty,
    size: side === "long" ? qty : -qty,
    entryBar: Math.min(...engine.entries.map((entry) => entry.entryBar)),
    entryPrice,
    avgPrice: entryPrice,
    opentrades: engine.entries.map((entry) => ({ ...entry })),
    unrealizedPnl: close == null ? 0 : (close - entryPrice) * qty * direction
  };
}

export function getPositionSize(engine) {
  if (engine.entries.length === 0) return 0;
  const qty = engine.entries.reduce((sum, entry) => sum + entry.qty, 0);
  return engine.entries[0].side === "long" ? qty : -qty;
}

export function getPositionAvgPrice(engine) {
  return engine.entries.length === 0 ? null : weightedEntryPrice(engine.entries);
}

export function getOpenTradesCount(engine) {
  return engine.entries.length;
}

export function getOpenTradeEntryId(engine, index) {
  const numericIndex = Number(index);
  if (!Number.isInteger(numericIndex) || numericIndex < 0) return null;
  return engine.entries[numericIndex]?.id ?? null;
}

export function equityPoint(engine, candle, bar) {
  const position = getPositionSnapshot(engine, candle);
  return {
    bar,
    time: candle?.time ?? candle?.openTime ?? bar,
    equity: engine.cash + (position?.unrealizedPnl ?? 0),
    cash: engine.cash,
    position
  };
}

function closeMatchingEntries(engine, candle, bar, closeOrder) {
  const price = closeOrder.price ?? numericCandleValue(candle, "close");
  if (price == null) return;

  const matches = matchingEntries(engine, closeOrder.fromEntry);
  if (matches.length === 0) return;

  const qtyPercent = Number.isFinite(closeOrder.qtyPercent) ? closeOrder.qtyPercent : 100;
  for (const entry of [...matches]) {
    const closeQty = Math.min(entry.qty, entry.qty * (qtyPercent / 100));
    if (closeQty <= 0) continue;

    const direction = entry.side === "long" ? 1 : -1;
    const pnl = (price - entry.entryPrice) * closeQty * direction;
    engine.cash += pnl;
    engine.trades.push({
      id: entry.id,
      exitId: closeOrder.exitId,
      side: entry.side,
      qty: closeQty,
      entryBar: entry.entryBar,
      entryPrice: entry.entryPrice,
      exitBar: bar,
      exitPrice: price,
      pnl,
      reason: closeOrder.reason
    });
    engine.orders.push({
      bar,
      id: closeOrder.exitId ?? entry.id,
      fromEntry: entry.id,
      action: closeOrder.action,
      side: entry.side,
      price,
      qty: closeQty,
      pnl,
      reason: closeOrder.reason
    });

    entry.qty -= closeQty;
    if (entry.qty <= 1e-12) {
      engine.entries.splice(engine.entries.indexOf(entry), 1);
    }
  }
}

function matchingEntries(engine, fromEntry) {
  return fromEntry == null
    ? engine.entries
    : engine.entries.filter((entry) => entry.id === fromEntry);
}

function selectExitFill(candle, side, exitOrder) {
  const high = numericCandleValue(candle, "high");
  const low = numericCandleValue(candle, "low");
  const stop = finiteOrNull(exitOrder.stop);
  const limit = finiteOrNull(exitOrder.limit);

  const stopHit = stop != null && (side === "long" ? low != null && low <= stop : high != null && high >= stop);
  const limitHit = limit != null && (side === "long" ? high != null && high >= limit : low != null && low <= limit);

  // Conservative same-bar ambiguity: if stop and limit are both inside the OHLC range,
  // fill the worse outcome for the open position because intrabar order is unknown.
  if (stopHit) return { price: stop, reason: "stop" };
  if (limitHit) return { price: limit, reason: "limit" };
  return null;
}

function weightedEntryPrice(entries) {
  const qty = entries.reduce((sum, entry) => sum + entry.qty, 0);
  if (qty <= 0) return null;
  return entries.reduce((sum, entry) => sum + entry.entryPrice * entry.qty, 0) / qty;
}

export function numericCandleValue(candle, name) {
  if (!candle || candle[name] == null) return null;
  const value = Number(candle[name]);
  return Number.isFinite(value) ? value : null;
}

function finiteOrNull(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function finitePositiveOrDefault(value, fallback) {
  const number = finiteOrNull(value);
  return number != null && number > 0 ? number : fallback;
}

function finitePositiveOrNull(value) {
  const number = finiteOrNull(value);
  return number != null && number > 0 ? number : null;
}

function numberOption(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}
