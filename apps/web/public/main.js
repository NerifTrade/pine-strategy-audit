const source = document.querySelector("#source");
const fileInput = document.querySelector("#fileInput");
const runAudit = document.querySelector("#runAudit");
const verdict = document.querySelector("#verdict");
const score = document.querySelector("#score");
const findings = document.querySelector("#findings");
const markdown = document.querySelector("#markdown");
const reportPane = document.querySelector("#reportPane");
const fileStatus = document.querySelector("#fileStatus");
const auditStatus = document.querySelector("#auditStatus");
const verdictTitle = document.querySelector("#verdictTitle");
const verdictCopy = document.querySelector("#verdictCopy");
const modeCards = document.querySelectorAll("[data-mode]");
const verdictPanel = document.querySelector(".verdict-panel");
const scoreFill = document.querySelector("#scoreFill");
const findingCount = document.querySelector("#findingCount");
const severitySummary = document.querySelector("#severitySummary");
const sourceStatus = document.querySelector("#sourceStatus");
const sourceSummary = document.querySelector("#sourceSummary");
const lineCount = document.querySelector("#lineCount");
const charCount = document.querySelector("#charCount");
const inputModeLabel = document.querySelector("#inputModeLabel");
const lastRun = document.querySelector("#lastRun");
const timelineItems = document.querySelectorAll(".timeline-item");
const copyReport = document.querySelector("#copyReport");
const downloadReport = document.querySelector("#downloadReport");
const reportActionStatus = document.querySelector("#reportActionStatus");
const kpiFindings = document.querySelector("#kpiFindings");
const kpiSeverity = document.querySelector("#kpiSeverity");
const kpiRunState = document.querySelector("#kpiRunState");
const mobileVerdict = document.querySelector("#mobileVerdict");
const mobileVerdictState = document.querySelector("#mobileVerdictState");
const mobileVerdictScore = document.querySelector("#mobileVerdictScore");
const mobileReportJump = document.querySelector("#mobileReportJump");
const backtestSymbol = document.querySelector("#backtestSymbol");
const backtestTimeframe = document.querySelector("#backtestTimeframe");
const backtestStart = document.querySelector("#backtestStart");
const backtestEnd = document.querySelector("#backtestEnd");
const backtestCapital = document.querySelector("#backtestCapital");
const runBacktest = document.querySelector("#runBacktest");
const backtestStatus = document.querySelector("#backtestStatus");
const backtestMessage = document.querySelector("#backtestMessage");
const backtestVerdict = document.querySelector("#backtestVerdict");
const backtestSummary = document.querySelector("#backtestSummary");
const backtestMetrics = document.querySelector("#backtestMetrics");
const equityCaption = document.querySelector("#equityCaption");
const equityCurve = document.querySelector("#equityCurve");
const equityLine = document.querySelector("#equityLine");
const equityPlaceholder = document.querySelector("#equityPlaceholder");
const tradeCaption = document.querySelector("#tradeCaption");
const tradeSummary = document.querySelector("#tradeSummary");

let inputMode = "paste";
let latestMarkdown = "";

const verdictMessages = {
  PASS: {
    title: "Trusted by current static rules",
    copy: "No critical trust issue was detected. Review any remaining notes before using webhook automation."
  },
  WARNING: {
    title: "Usable only after risk review",
    copy: "The strategy may be usable, but listed risks should be reviewed before trusting alerts or backtest results."
  },
  FAIL: {
    title: "Not suitable for webhook automation",
    copy: "Critical issues mean the strategy should be fixed before webhook behavior or backtest output is trusted."
  },
  UNVERIFIABLE: {
    title: "Manual review required",
    copy: "The current engine found constructs it cannot confidently audit. Treat automation and backtests as unverified."
  },
  READY: {
    title: "Awaiting audit",
    copy: "Run the static audit to classify the script as PASS, WARNING, FAIL, or UNVERIFIABLE for webhook-driven automation."
  }
};

source.addEventListener("input", () => {
  updateSourceStats();
  if (inputMode !== "paste") setInputMode("paste");
});

for (const card of modeCards) {
  card.addEventListener("click", () => setInputMode(card.dataset.mode));
}

fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  try {
    source.value = await file.text();
    fileStatus.textContent = file.name;
    setInputMode("upload");
  } catch (error) {
    fileStatus.textContent = "File could not be read";
  }
});

runAudit.addEventListener("click", async () => {
  if (!source.value.trim()) {
    auditStatus.textContent = "Input required";
    kpiRunState.textContent = "Blocked";
    findings.innerHTML = `<div class="empty">Paste Pine v6 strategy code or upload a readable text file before running the audit.</div>`;
    return;
  }
  runAudit.disabled = true;
  runAudit.textContent = "Auditing";
  auditStatus.textContent = "Running";
  kpiRunState.textContent = "Running";
  setTimelineState("running");
  try {
    const response = await fetch("/api/audit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: source.value, inputMode })
    });
    if (!response.ok) {
      throw new Error("Audit request failed");
    }
    const report = await response.json();
    renderReport(report);
    auditStatus.textContent = "Complete";
    kpiRunState.textContent = "Complete";
    setTimelineState("complete");
  } catch (error) {
    auditStatus.textContent = "Error";
    kpiRunState.textContent = "Error";
    setTimelineState("error");
    findings.innerHTML = `<div class="empty">The audit could not run. Check the local server and try again.</div>`;
  } finally {
    runAudit.disabled = false;
    runAudit.textContent = "Run Audit";
  }
});

copyReport.addEventListener("click", async () => {
  if (!latestMarkdown) return;
  try {
    await navigator.clipboard.writeText(latestMarkdown);
    reportActionStatus.textContent = "Markdown copied";
  } catch (error) {
    reportActionStatus.textContent = "Copy unavailable in this browser";
  }
});

downloadReport.addEventListener("click", () => {
  if (!latestMarkdown) return;
  const blob = new Blob([latestMarkdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `pine-strategy-audit-${new Date().toISOString().slice(0, 10)}.md`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  reportActionStatus.textContent = "Markdown downloaded";
});

mobileReportJump.addEventListener("click", () => {
  reportPane.scrollIntoView({ behavior: "smooth", block: "start" });
});

runBacktest.addEventListener("click", async () => {
  if (!source.value.trim()) {
    setBacktestMessage("Paste Pine v6 strategy code or upload a readable text file before running a backtest.", "error");
    backtestStatus.textContent = "Input required";
    return;
  }

  const options = getBacktestOptions();
  runBacktest.disabled = true;
  runBacktest.textContent = "Running";
  backtestStatus.textContent = "Running";
  setBacktestMessage("Requesting a backtest with the current source and selected options.", "info");

  try {
    const response = await fetch("/api/backtest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: source.value, options })
    });

    if (response.status === 404) {
      throw new Error("BACKTEST_API_MISSING");
    }

    const result = await response.json();
    renderBacktest(result, options);
    backtestStatus.textContent = response.ok ? "Complete" : "Stopped";
    setBacktestMessage(
      response.ok ? "Backtest response rendered from `/api/backtest`." : "Backtest stopped with a structured report.",
      response.ok ? "success" : "error"
    );
  } catch (error) {
    backtestStatus.textContent = "Unavailable";
    const missingApi = error.message === "BACKTEST_API_MISSING" || error instanceof TypeError;
    const message = missingApi
      ? "Backtest API is not available yet. The UI is ready and will render results once `/api/backtest` returns JSON."
      : "The backtest request failed. Check the local server response and try again.";
    setBacktestMessage(message, "error");
  } finally {
    runBacktest.disabled = false;
    runBacktest.textContent = "Run Backtest";
  }
});

function setInputMode(mode) {
  inputMode = mode === "upload" ? "upload" : "paste";
  for (const card of modeCards) {
    const active = card.dataset.mode === inputMode;
    card.classList.toggle("active", active);
    card.setAttribute("aria-pressed", String(active));
  }
  inputModeLabel.textContent = inputMode === "upload" ? "Upload mode" : "Paste mode";
  updateSourceStats();
}

function renderReport(report) {
  verdict.textContent = report.verdict;
  verdict.dataset.verdict = report.verdict;
  verdictPanel.dataset.state = report.verdict;
  score.textContent = `${report.score}/100`;
  mobileVerdict.hidden = false;
  mobileVerdict.dataset.state = report.verdict;
  mobileVerdictState.textContent = report.verdict;
  mobileVerdictScore.textContent = `${report.score}/100`;
  scoreFill.style.width = `${Math.max(0, Math.min(100, Number(report.score) || 0))}%`;
  latestMarkdown = report.markdown;
  markdown.textContent = report.markdown;
  copyReport.disabled = false;
  downloadReport.disabled = false;
  reportActionStatus.textContent = "Ready to copy or download";
  const message = verdictMessages[report.verdict] ?? verdictMessages.READY;
  verdictTitle.textContent = message.title;
  verdictCopy.textContent = message.copy;
  lastRun.textContent = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  }).format(new Date());
  renderFindingSummary(report.findings);
  if (window.matchMedia("(max-width: 720px)").matches) {
    reportPane.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  findings.innerHTML = "";
  if (report.findings.length === 0) {
    findings.innerHTML = `<div class="empty">No findings detected by the current rules.</div>`;
    return;
  }

  for (const item of report.findings) {
    const el = document.createElement("article");
    el.className = `finding ${item.severity}`;
    el.innerHTML = `
      <div class="finding-header">
        <div class="finding-title">
          <span>${item.severity}</span>
          <strong>${item.title}</strong>
        </div>
        <small>Line ${item.line ?? "n/a"}</small>
      </div>
      <p>${item.message}</p>
      <p class="recommendation">${item.recommendation}</p>
    `;
    findings.appendChild(el);
  }
}

function getBacktestOptions() {
  return {
    symbol: backtestSymbol.value,
    timeframe: backtestTimeframe.value,
    startDate: backtestStart.value,
    endDate: backtestEnd.value,
    initialCapital: Number(backtestCapital.value) || 0
  };
}

function renderBacktest(result, options) {
  const verdictText = result.verdict ?? result.finalVerdict ?? result.status ?? "Result received";
  backtestVerdict.textContent = String(verdictText);
  backtestSummary.textContent = result.summary
    ?? `${options.symbol} ${options.timeframe}, ${options.startDate || "open"} to ${options.endDate || "open"}`;

  const metrics = result.metrics ?? result.stats ?? result.performance ?? {};
  const trades = Array.isArray(result.trades)
    ? result.trades
    : Array.isArray(result.tradeSummary)
      ? result.tradeSummary
      : [];
  renderBacktestMetrics(metrics, trades, result);
  renderEquityCurve(result.equityCurve ?? result.equity_curve ?? result.equity ?? []);
  renderTradeSummary(trades, result.tradeSummary);
}

function renderBacktestMetrics(metrics, trades, result) {
  const metricEntries = [
    ["Net P/L", metrics.netProfit ?? metrics.netPnl ?? metrics.pnl ?? result.netProfit],
    ["Win rate", metrics.winRate ?? metrics.win_rate ?? result.winRate],
    ["Max drawdown", metrics.maxDrawdown ?? metrics.max_drawdown ?? result.maxDrawdown],
    ["Trades", metrics.trades ?? metrics.totalTrades ?? result.totalTrades ?? trades.length]
  ];

  backtestMetrics.innerHTML = "";
  for (const [label, value] of metricEntries) {
    const item = document.createElement("div");
    item.innerHTML = `<span>${escapeHtml(label)}</span><strong>${escapeHtml(formatMetricValue(value))}</strong>`;
    backtestMetrics.appendChild(item);
  }
}

function renderEquityCurve(points) {
  const values = points
    .map((point) => typeof point === "number" ? point : point?.equity ?? point?.value ?? point?.balance)
    .map(Number)
    .filter(Number.isFinite);

  if (values.length < 2) {
    equityLine.setAttribute("d", "");
    equityPlaceholder.hidden = false;
    equityCaption.textContent = "Waiting for data";
    return;
  }

  const width = 472;
  const height = 124;
  const left = 24;
  const top = 28;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const spread = max - min || 1;
  const step = width / (values.length - 1);
  const path = values.map((value, index) => {
    const x = left + step * index;
    const y = top + height - ((value - min) / spread) * height;
    return `${index === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`;
  }).join(" ");

  equityLine.setAttribute("d", path);
  equityPlaceholder.hidden = true;
  equityCaption.textContent = `${values.length} points`;
}

function renderTradeSummary(trades, aggregate) {
  if (trades.length > 0) {
    tradeCaption.textContent = `${trades.length} ${trades.length === 1 ? "trade" : "trades"}`;
    const rows = trades.slice(0, 6).map((trade, index) => {
      const side = trade.side ?? trade.direction ?? trade.action ?? `Trade ${index + 1}`;
      const entry = trade.entry ?? trade.entryPrice ?? trade.price ?? "--";
      const exit = trade.exit ?? trade.exitPrice ?? "--";
      const pnl = trade.pnl ?? trade.profit ?? trade.netProfit ?? "--";
      return `<tr><td>${escapeHtml(side)}</td><td>${escapeHtml(formatMetricValue(entry))}</td><td>${escapeHtml(formatMetricValue(exit))}</td><td>${escapeHtml(formatMetricValue(pnl))}</td></tr>`;
    }).join("");
    tradeSummary.className = "trade-table-wrap";
    tradeSummary.innerHTML = `
      <table class="trade-table">
        <thead><tr><th>Side</th><th>Entry</th><th>Exit</th><th>P/L</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    `;
    return;
  }

  if (aggregate && typeof aggregate === "object" && !Array.isArray(aggregate)) {
    tradeCaption.textContent = "Aggregate";
    tradeSummary.className = "trade-summary-list";
    tradeSummary.innerHTML = Object.entries(aggregate)
      .map(([key, value]) => `<div><span>${escapeHtml(formatLabel(key))}</span><strong>${escapeHtml(formatMetricValue(value))}</strong></div>`)
      .join("");
    return;
  }

  tradeCaption.textContent = "No trades returned";
  tradeSummary.className = "empty";
  tradeSummary.textContent = "The API returned no trade list or aggregate trade summary.";
}

function setBacktestMessage(message, state) {
  backtestMessage.textContent = message;
  backtestMessage.dataset.state = state;
}

function formatMetricValue(value) {
  if (value === undefined || value === null || value === "") return "--";
  if (typeof value === "number") {
    return Number.isInteger(value) ? String(value) : value.toFixed(2);
  }
  return String(value);
}

function formatLabel(value) {
  return value
    .replace(/[_-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}

function renderFindingSummary(items) {
  const counts = items.reduce((acc, item) => {
    acc[item.severity] = (acc[item.severity] ?? 0) + 1;
    return acc;
  }, {});
  const total = items.length;
  findingCount.textContent = `${total} ${total === 1 ? "finding" : "findings"}`;
  kpiFindings.textContent = String(total);
  const ordered = ["critical", "high", "medium", "low"]
    .filter((severity) => counts[severity])
    .map((severity) => `${counts[severity]} ${severity}`);
  severitySummary.textContent = ordered.length ? ordered.join(" / ") : "No findings detected";
  kpiSeverity.textContent = ordered.length ? ordered[0].replace(/^\d+\s+/, "") : "None";
}

function updateSourceStats() {
  const value = source.value;
  const lines = value.length ? value.split(/\r\n|\r|\n/).length : 0;
  lineCount.textContent = `${lines} ${lines === 1 ? "line" : "lines"}`;
  charCount.textContent = `${value.length} ${value.length === 1 ? "character" : "characters"}`;
  sourceStatus.textContent = value.trim() ? "Source ready" : "No source";
  sourceSummary.textContent = value.trim()
    ? `${lines} ${lines === 1 ? "line" : "lines"} ready for static checks`
    : "Paste code or upload a file";
}

function setTimelineState(state) {
  for (const item of timelineItems) {
    item.classList.remove("active", "done", "error", "muted");
    const stage = item.dataset.stage;
    if (stage === "input") {
      item.classList.add(state === "ready" ? "active" : "done");
    } else if (stage === "audit") {
      if (state === "ready") {
        item.classList.add("muted");
      } else {
        item.classList.add(state === "error" ? "error" : state === "complete" ? "done" : "active");
      }
    } else {
      item.classList.add("muted");
    }
  }
}

updateSourceStats();
setTimelineState("ready");
