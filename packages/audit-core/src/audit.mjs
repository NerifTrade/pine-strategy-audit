import { extractStringLiterals, parsePineHeader, toLines } from "./parser.mjs";
import { computeScore, computeVerdict } from "./report.mjs";

function finding({ id, severity, title, line, message, recommendation }) {
  return { id, severity, title, line, message, recommendation };
}

function countUnquotedParens(text) {
  let delta = 0;
  let quote = null;
  let escaped = false;
  for (const char of text) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === "\"" || char === "'") {
      quote = char;
      continue;
    }
    if (char === "(") delta += 1;
    if (char === ")") delta -= 1;
  }
  return delta;
}

function collectCalls(lines, callPattern) {
  const calls = [];
  let current = null;

  for (const line of lines) {
    if (!current && !callPattern.test(line.code)) continue;
    if (!current) {
      current = {
        line: line.number,
        parts: [],
        balance: 0
      };
    }

    current.parts.push(line.code);
    current.balance += countUnquotedParens(line.code);

    if (current.balance <= 0) {
      calls.push({
        line: current.line,
        code: current.parts.join(" ")
      });
      current = null;
    }
  }

  if (current) {
    calls.push({
      line: current.line,
      code: current.parts.join(" ")
    });
  }

  return calls;
}

function getNamedArgument(code, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = code.match(new RegExp(`\\b${escaped}\\s*=\\s*([^,)]+)`, "i"));
  return match?.[1]?.trim() ?? null;
}

function hasNamedArgument(code, name) {
  return getNamedArgument(code, name) !== null;
}

function isTrueLiteral(value) {
  return /^true\b/i.test(value ?? "");
}

function isFalseLiteral(value) {
  return /^false\b/i.test(value ?? "");
}

function hasConfirmationGuard(code) {
  return /\bbarstate\.isconfirmed\b/.test(code) || /\bconfirmed\b/i.test(code);
}

function hasNearbyConfirmationGuard(lines, callLineNumber) {
  const callIndex = lines.findIndex((line) => line.number === callLineNumber);
  if (callIndex < 0) return false;

  for (let index = callIndex; index >= 0 && index >= callIndex - 4; index -= 1) {
    const line = lines[index];
    if (!line.code) continue;
    if (hasConfirmationGuard(line.code)) return true;
  }

  return false;
}

function detectWeakPayload(call, idPrefix) {
  const findings = [];
  const literals = extractStringLiterals(call.code);
  const payload = literals.find((value) => value.includes("{") && value.includes("}")) ?? "";
  if (!payload) {
    findings.push(finding({
      id: `${idPrefix}-non-json-payload`,
      severity: "medium",
      title: "Alert payload is not clearly structured JSON",
      line: call.line ?? call.number,
      message: "Webhook automation needs a stable machine-readable payload. This alert does not expose an obvious JSON object.",
      recommendation: "Use explicit JSON with action, symbol, timeframe, signal_id, timestamp, and position intent."
    }));
    return findings;
  }

  const requiredHints = ["action", "side", "symbol", "signal", "time", "timestamp"];
  const present = requiredHints.filter((hint) => payload.toLowerCase().includes(hint));
  if (present.length < 3) {
    findings.push(finding({
      id: `${idPrefix}-payload-missing-fields`,
      severity: "medium",
      title: "Webhook payload may be too weak for automation",
      line: call.line ?? call.number,
      message: "The JSON payload does not appear to include enough stable routing and idempotency fields.",
      recommendation: "Include action/side, symbol, timeframe, signal_id or idempotency key, timestamp, and reduce-only/close intent when relevant."
    }));
  }
  return findings;
}

export function auditPineStrategy(source, options = {}) {
  const lines = toLines(source);
  const header = parsePineHeader(source);
  const findings = [];
  const unsupported = [];
  const strategyDeclarations = collectCalls(lines, /^strategy\s*\(/);
  const alertCalls = collectCalls(lines, /\balert\s*\(/);
  const alertConditionCalls = collectCalls(lines, /\balertcondition\s*\(/);
  const strategyOrderCalls = collectCalls(lines, /\bstrategy\.(entry|exit|close|order)\s*\(/);

  if (!String(source ?? "").trim()) {
    const emptyFinding = finding({
      id: "empty-source",
      severity: "critical",
      title: "No Pine source provided",
      line: null,
      message: "The audit cannot run because no Pine strategy source was provided.",
      recommendation: "Paste Pine v6 strategy code or upload a `.pine` file before running the audit."
    });
    return {
      meta: {
        auditedAt: new Date().toISOString(),
        pineVersion: null,
        inputMode: options.inputMode ?? "unknown"
      },
      verdict: "FAIL",
      score: computeScore([emptyFinding]),
      findings: [emptyFinding],
      unsupported: []
    };
  }

  if (header.version !== "6") {
    findings.push(finding({
      id: "unsupported-pine-version",
      severity: "critical",
      title: "Only Pine v6 is supported",
      line: 1,
      message: `The script declares Pine version ${header.version ?? "unknown"}. The product scope is Pine v6 strategy scripts only.`,
      recommendation: "Upgrade the script to Pine v6 before relying on this audit."
    }));
  }

  if (!header.hasStrategy) {
    findings.push(finding({
      id: "not-a-strategy",
      severity: "critical",
      title: "Script is not a strategy",
      line: header.indicatorLine ?? 1,
      message: "The audit platform is scoped to TradingView strategy scripts because webhook behavior must be compared with strategy orders.",
      recommendation: "Convert the script to `strategy()` or submit a Pine v6 strategy file."
    }));
  }

  for (const declaration of strategyDeclarations) {
    const calcOnEveryTick = getNamedArgument(declaration.code, "calc_on_every_tick");
    if (isTrueLiteral(calcOnEveryTick)) {
      findings.push(finding({
        id: "strategy-calc-on-every-tick",
        severity: "high",
        title: "Strategy recalculates on realtime ticks",
        line: declaration.line,
        message: "`calc_on_every_tick=true` can make realtime webhook decisions use intrabar states that the bar-based backtest cannot replay.",
        recommendation: "Keep `calc_on_every_tick=false` for bar-close automation, or treat the strategy as requiring separate realtime tick validation."
      }));
    }

    const processOrdersOnClose = getNamedArgument(declaration.code, "process_orders_on_close");
    if (processOrdersOnClose === null) {
      findings.push(finding({
        id: "strategy-process-orders-on-close-implicit",
        severity: "medium",
        title: "Strategy order timing is implicit",
        line: declaration.line,
        message: "`process_orders_on_close` is not declared, so order fill timing depends on TradingView defaults and alert configuration.",
        recommendation: "Declare `process_orders_on_close` explicitly and document whether webhook execution is intended at bar close or next bar."
      }));
    } else if (isFalseLiteral(processOrdersOnClose)) {
      findings.push(finding({
        id: "strategy-process-orders-next-bar",
        severity: "medium",
        title: "Backtest fills can lag webhook execution",
        line: declaration.line,
        message: "`process_orders_on_close=false` means strategy market orders are normally processed after the signal bar, while webhook market execution may happen as soon as the alert fires.",
        recommendation: "Align the TradingView alert mode and broker execution assumptions with the strategy fill model, or use bar-close order processing when that matches automation."
      }));
    }

    const calcOnOrderFills = getNamedArgument(declaration.code, "calc_on_order_fills");
    if (isTrueLiteral(calcOnOrderFills)) {
      findings.push(finding({
        id: "strategy-calc-on-order-fills",
        severity: "medium",
        title: "Strategy recalculates after order fills",
        line: declaration.line,
        message: "`calc_on_order_fills=true` can introduce extra evaluation passes that must be mirrored by webhook execution rules.",
        recommendation: "Disable fill-triggered recalculation unless the automation layer explicitly accounts for it."
      }));
    }
  }

  for (const line of lines) {
    if (/\blookahead\s*=\s*barmerge\.lookahead_on\b/.test(line.code)) {
      findings.push(finding({
        id: "lookahead-on",
        severity: "critical",
        title: "Future-looking request.security configuration",
        line: line.number,
        message: "`barmerge.lookahead_on` can leak future higher-timeframe values into historical bars.",
        recommendation: "Use `barmerge.lookahead_off` and reference confirmed higher-timeframe values explicitly."
      }));
    }

    if (/\brequest\.security\s*\(/.test(line.code) && !hasConfirmationGuard(line.code)) {
      findings.push(finding({
        id: "unconfirmed-security",
        severity: "high",
        title: "Higher-timeframe data may be unconfirmed",
        line: line.number,
        message: "`request.security()` is used without an obvious confirmation guard on the same line. This can create repaint or historical/realtime mismatch risk.",
        recommendation: "Use confirmed higher-timeframe values, commonly previous completed HTF bars, and gate alerts with confirmed bar logic."
      }));
    }

    if (/\bbarstate\.isrealtime\b/.test(line.code)) {
      findings.push(finding({
        id: "realtime-branch",
        severity: "high",
        title: "Realtime-only branch can diverge from backtest",
        line: line.number,
        message: "Logic that branches on realtime state can make webhook behavior differ from historical strategy results.",
        recommendation: "Keep strategy and webhook signal paths identical, or document and test the realtime branch separately."
      }));
    }

    if (/\b(close|high|low|open)\s*\[\s*-\d+\s*\]/.test(line.code)) {
      findings.push(finding({
        id: "negative-history-reference",
        severity: "critical",
        title: "Negative history reference suggests future data access",
        line: line.number,
        message: "Negative indexing is a future-looking pattern and invalid or unsafe for trustworthy backtests.",
        recommendation: "Remove future references and base signals only on current or past bars."
      }));
    }

    if (/\b(import|request\.seed|request\.financial|request\.economic|request\.dividends|request\.earnings|request\.splits|request\.currency_rate|request\.quandl)\b/.test(line.code)) {
      unsupported.push({
        line: line.number,
        construct: line.code,
        reason: "External data or library construct is outside the current static audit model."
      });
    }

    if (/\brequest\.security_lower_tf\s*\(/.test(line.code)) {
      unsupported.push({
        line: line.number,
        construct: line.code,
        reason: "`request.security_lower_tf()` depends on intrabar arrays; the product currently audits bar-based strategy behavior only."
      });
    }

    if (/\bvarip\b/.test(line.code)) {
      unsupported.push({
        line: line.number,
        construct: line.code,
        reason: "`varip` preserves intrabar realtime state that historical bars cannot reproduce."
      });
    }

    if (/\btimenow\b/.test(line.code)) {
      unsupported.push({
        line: line.number,
        construct: line.code,
        reason: "`timenow` depends on realtime clock state and cannot be verified against historical bar data by this engine."
      });
    }
  }

  const alertLines = [...alertCalls, ...alertConditionCalls];
  const orderCallsWithAlertMessage = strategyOrderCalls.filter((call) => hasNamedArgument(call.code, "alert_message"));
  const orderCallsWithoutAlertMessage = strategyOrderCalls.filter((call) => !hasNamedArgument(call.code, "alert_message"));

  if (strategyOrderCalls.length > 0 && alertLines.length === 0 && orderCallsWithAlertMessage.length === 0) {
    findings.push(finding({
      id: "no-order-alert-message",
      severity: "high",
      title: "Strategy orders have no webhook alert message",
      line: null,
      message: "The script places strategy orders, but no `alert()`, `alertcondition()`, or strategy order `alert_message` was detected.",
      recommendation: "Add structured `alert_message` values to strategy orders or add explicitly aligned webhook alert calls."
    }));
  }

  for (const call of orderCallsWithoutAlertMessage) {
    findings.push(finding({
      id: "strategy-order-missing-alert-message",
      severity: "medium",
      title: "Strategy order lacks alert_message",
      line: call.line,
      message: "This strategy order does not include an `alert_message`, so TradingView order-fill alerts may not carry a stable webhook payload for this fill.",
      recommendation: "Add a structured JSON `alert_message` to every strategy order that can create, close, or modify an automated position."
    }));
  }

  for (const call of orderCallsWithAlertMessage) {
    findings.push(...detectWeakPayload(call, "strategy-order-alert-message"));
  }

  if (strategyOrderCalls.length > 0 && alertLines.length > 0) {
    const guardedAlerts = alertLines.filter((line) => {
      return hasConfirmationGuard(line.code) || hasNearbyConfirmationGuard(lines, line.line);
    });
    if (guardedAlerts.length === 0) {
      findings.push(finding({
        id: "unguarded-alerts",
        severity: "high",
        title: "Webhook alerts are not visibly gated by confirmed bars",
        line: alertLines[0].line,
        message: "Alerts can fire before the bar is confirmed unless TradingView alert settings or code explicitly enforce bar-close behavior.",
        recommendation: "Gate webhook alerts with `barstate.isconfirmed` or require once-per-bar-close alert configuration."
      }));
    }
  }

  if (alertConditionCalls.length > 0 && strategyOrderCalls.length === 0) {
    findings.push(finding({
      id: "alertcondition-without-strategy-orders",
      severity: "high",
      title: "Alertcondition has no strategy order alignment",
      line: alertConditionCalls[0].line,
      message: "`alertcondition()` can fire webhook signals, but no strategy order calls were detected for comparison against backtest behavior.",
      recommendation: "Use a Pine v6 `strategy()` with matching `strategy.entry`, `strategy.exit`, `strategy.order`, or `strategy.close` calls for every automated alert condition."
    }));
  } else if (alertConditionCalls.length > 0 && strategyOrderCalls.length > 0 && orderCallsWithAlertMessage.length === 0) {
    findings.push(finding({
      id: "alertcondition-not-order-fill-aligned",
      severity: "high",
      title: "Alertcondition is not tied to order-fill messages",
      line: alertConditionCalls[0].line,
      message: "`alertcondition()` alerts can diverge from actual strategy fills because no strategy order `alert_message` was detected.",
      recommendation: "Prefer strategy order-fill alerts with per-order `alert_message`, or prove that each alertcondition uses the same confirmed condition and timing as the corresponding order."
    }));
  }

  for (const call of alertCalls) {
    findings.push(...detectWeakPayload(call, "alert"));
  }

  const score = computeScore(findings);
  const verdict = computeVerdict(findings, unsupported.length);

  return {
    meta: {
      auditedAt: new Date().toISOString(),
      pineVersion: header.version,
      inputMode: options.inputMode ?? "unknown"
    },
    verdict,
    score,
    findings,
    unsupported
  };
}
