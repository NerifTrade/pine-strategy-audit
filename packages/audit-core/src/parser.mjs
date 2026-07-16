export function normalizeLineEndings(source) {
  return String(source ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

export function stripLineComment(line) {
  const index = line.indexOf("//");
  return index === -1 ? line : line.slice(0, index);
}

export function toLines(source) {
  return normalizeLineEndings(source).split("\n").map((raw, index) => ({
    number: index + 1,
    raw,
    code: stripLineComment(raw).trim()
  }));
}

export function parsePineHeader(source) {
  const lines = toLines(source);
  const versionLine = lines.find((line) => /^\/\/\s*@version\s*=/.test(line.raw.trim()));
  const version = versionLine?.raw.match(/@version\s*=\s*(\d+)/)?.[1] ?? null;
  const strategyLine = lines.find((line) => /^strategy\s*\(/.test(line.code));
  const indicatorLine = lines.find((line) => /^(indicator|study)\s*\(/.test(line.code));

  return {
    version,
    hasStrategy: Boolean(strategyLine),
    hasIndicator: Boolean(indicatorLine),
    strategyLine: strategyLine?.number ?? null,
    indicatorLine: indicatorLine?.number ?? null
  };
}

export function extractCalls(lines, callName) {
  const escaped = callName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`\\b${escaped}\\s*\\(`);
  return lines.filter((line) => re.test(line.code));
}

export function extractStringLiterals(text) {
  const values = [];
  const re = /(["'])(?:(?=(\\?))\2.)*?\1/g;
  let match;
  while ((match = re.exec(text))) {
    values.push(match[0].slice(1, -1));
  }
  return values;
}
