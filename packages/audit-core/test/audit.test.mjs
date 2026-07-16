import assert from "node:assert/strict";
import { auditPineStrategy } from "../src/index.mjs";

const safeish = `//@version=6
strategy("Demo", overlay=true, process_orders_on_close=true)
longSignal = ta.crossover(close, ta.sma(close, 20))
if longSignal and barstate.isconfirmed
    strategy.entry("L", strategy.long, alert_message='{"action":"buy","symbol":"BTCUSDT","signal_id":"L-{{time}}","timestamp":"{{time}}"}')
    alert('{"action":"buy","symbol":"BTCUSDT","signal_id":"L-{{time}}","timestamp":"{{time}}"}')
`;

const unsafe = `//@version=6
strategy("Bad", overlay=true)
htf = request.security(syminfo.tickerid, "60", close, lookahead=barmerge.lookahead_on)
if htf > close
    strategy.entry("L", strategy.long)
    alert("buy")
`;

const tickDriven = `//@version=6
strategy(
    "Tick Driven",
    overlay=true,
    calc_on_every_tick=true,
    process_orders_on_close=false,
    calc_on_order_fills=true
)
if barstate.isconfirmed
    strategy.entry("L", strategy.long, alert_message='{"action":"buy","symbol":"BTCUSDT","signal_id":"L-{{time}}","timestamp":"{{time}}"}')
`;

const missingOrderAlertMessage = `//@version=6
strategy("Orders Only", overlay=true, process_orders_on_close=true)
if ta.crossover(close, ta.sma(close, 20)) and barstate.isconfirmed
    strategy.entry("L", strategy.long)
`;

const unalignedAlertCondition = `//@version=6
strategy("Alertcondition", overlay=true, process_orders_on_close=true)
longSignal = ta.crossover(close, ta.sma(close, 20))
if longSignal and barstate.isconfirmed
    strategy.entry("L", strategy.long)
alertcondition(longSignal, "Long", "buy")
`;

const alertConditionOnly = `//@version=6
strategy("Alert Only", overlay=true, process_orders_on_close=true)
longSignal = ta.crossover(close, ta.sma(close, 20))
alertcondition(longSignal, "Long", "buy")
`;

const unsupportedRealtime = `//@version=6
strategy("Unsupported", overlay=true, process_orders_on_close=true)
varip int ticks = 0
ticks += timenow > 0 ? 1 : 0
ltf = request.security_lower_tf(syminfo.tickerid, "1", close)
`;

export function runAuditTests() {
  const safeReport = auditPineStrategy(safeish);
  assert.notEqual(safeReport.verdict, "FAIL");
  assert.ok(!safeReport.findings.some((finding) => finding.id === "strategy-order-missing-alert-message"));
  assert.ok(!safeReport.findings.some((finding) => finding.id === "unguarded-alerts"));

  const unsafeReport = auditPineStrategy(unsafe);
  assert.equal(unsafeReport.verdict, "FAIL");
  assert.ok(unsafeReport.findings.some((finding) => finding.id === "lookahead-on"));

  const tickDrivenReport = auditPineStrategy(tickDriven);
  assert.equal(tickDrivenReport.verdict, "WARNING");
  assert.ok(tickDrivenReport.findings.some((finding) => finding.id === "strategy-calc-on-every-tick"));
  assert.ok(tickDrivenReport.findings.some((finding) => finding.id === "strategy-process-orders-next-bar"));
  assert.ok(tickDrivenReport.findings.some((finding) => finding.id === "strategy-calc-on-order-fills"));

  const missingOrderAlertMessageReport = auditPineStrategy(missingOrderAlertMessage);
  assert.equal(missingOrderAlertMessageReport.verdict, "WARNING");
  assert.ok(missingOrderAlertMessageReport.findings.some((finding) => finding.id === "no-order-alert-message"));
  assert.ok(missingOrderAlertMessageReport.findings.some((finding) => finding.id === "strategy-order-missing-alert-message"));

  const unalignedAlertConditionReport = auditPineStrategy(unalignedAlertCondition);
  assert.equal(unalignedAlertConditionReport.verdict, "WARNING");
  assert.ok(unalignedAlertConditionReport.findings.some((finding) => finding.id === "alertcondition-not-order-fill-aligned"));

  const alertConditionOnlyReport = auditPineStrategy(alertConditionOnly);
  assert.equal(alertConditionOnlyReport.verdict, "WARNING");
  assert.ok(alertConditionOnlyReport.findings.some((finding) => finding.id === "alertcondition-without-strategy-orders"));

  const unsupportedRealtimeReport = auditPineStrategy(unsupportedRealtime);
  assert.equal(unsupportedRealtimeReport.verdict, "UNVERIFIABLE");
  assert.ok(unsupportedRealtimeReport.unsupported.some((item) => item.reason.includes("security_lower_tf")));
  assert.ok(unsupportedRealtimeReport.unsupported.some((item) => item.reason.includes("varip")));
  assert.ok(unsupportedRealtimeReport.unsupported.some((item) => item.reason.includes("timenow")));

  const emptyReport = auditPineStrategy("");
  assert.equal(emptyReport.verdict, "FAIL");
  assert.equal(emptyReport.findings.length, 1);
  assert.equal(emptyReport.findings[0].id, "empty-source");
}
