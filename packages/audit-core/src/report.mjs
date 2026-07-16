import { severityWeight } from "./rules.mjs";

export function computeScore(findings) {
  const penalty = findings.reduce((sum, finding) => {
    return sum + (severityWeight[finding.severity] ?? 0);
  }, 0);
  return Math.max(0, 100 - penalty);
}

export function computeVerdict(findings, unsupportedCount = 0) {
  if (unsupportedCount > 0) return "UNVERIFIABLE";
  if (findings.some((finding) => finding.severity === "critical")) return "FAIL";
  if (findings.some((finding) => finding.severity === "high" || finding.severity === "medium")) {
    return "WARNING";
  }
  return "PASS";
}

export function toMarkdown(report) {
  const lines = [
    `# Pine Strategy Audit Report`,
    ``,
    `Verdict: **${report.verdict}**`,
    `Score: **${report.score}/100**`,
    ``,
    `## Findings`
  ];

  if (report.findings.length === 0) {
    lines.push("", "No findings detected by the current audit rules.");
  } else {
    for (const finding of report.findings) {
      lines.push(
        "",
        `### ${finding.severity.toUpperCase()}: ${finding.title}`,
        `Line: ${finding.line ?? "n/a"}`,
        "",
        finding.message,
        "",
        `Recommendation: ${finding.recommendation}`
      );
    }
  }

  if (report.unsupported.length > 0) {
    lines.push("", "## Unsupported Constructs");
    for (const item of report.unsupported) {
      lines.push("", `- Line ${item.line}: ${item.reason}`);
    }
  }

  return `${lines.join("\n")}\n`;
}
