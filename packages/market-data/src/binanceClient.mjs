const baseUrl = "https://api.binance.com";

export function toBinanceInterval(interval) {
  const map = {
    "1m": "1m",
    "5m": "5m",
    "15m": "15m",
    "30m": "30m",
    "1h": "1h",
    "2h": "2h",
    "4h": "4h",
    "1d": "1d"
  };
  if (!map[interval]) throw new Error(`Unsupported interval: ${interval}`);
  return map[interval];
}

export function normalizeKline(row, symbol, interval) {
  return {
    symbol,
    interval,
    openTime: Number(row[0]),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
    closeTime: Number(row[6]),
    quoteVolume: Number(row[7]),
    tradeCount: Number(row[8])
  };
}

export async function fetchKlines({ symbol, interval, startTime, endTime, limit = 1000, fetchImpl = fetch }) {
  const url = new URL("/api/v3/klines", baseUrl);
  url.searchParams.set("symbol", symbol);
  url.searchParams.set("interval", toBinanceInterval(interval));
  if (startTime != null) url.searchParams.set("startTime", String(startTime));
  if (endTime != null) url.searchParams.set("endTime", String(endTime));
  url.searchParams.set("limit", String(limit));

  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(`Binance klines request failed: ${response.status} ${response.statusText}`);
  }
  const rows = await response.json();
  return rows.map((row) => normalizeKline(row, symbol, interval));
}
