#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { auditPineStrategy, toMarkdown } from "../../packages/audit-core/src/index.mjs";

function usage() {
  return [
    "Usage:",
    "  node apps/cli/audit-file.mjs <strategy.pine> [--json out.json] [--md out.md]",
    "",
    "Audits a Pine v6 strategy and exits with:",
    "  0 PASS/WARNING",
    "  1 FAIL/UNVERIFIABLE"
  ].join("\n");
}

function parseArgs(argv) {
  const args = { input: null, json: null, md: null };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i];
    if (value === "--help" || value === "-h") args.help = true;
    else if (value === "--json") args.json = argv[++i];
    else if (value === "--md") args.md = argv[++i];
    else if (!args.input) args.input = value;
    else throw new Error(`Unexpected argument: ${value}`);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (args.help || !args.input) {
  console.log(usage());
  process.exit(args.help ? 0 : 1);
}

const source = await readFile(args.input, "utf8");
const report = auditPineStrategy(source, { inputMode: "file" });
const markdown = toMarkdown(report);
const output = { ...report, markdown };

if (args.json) {
  await writeFile(args.json, `${JSON.stringify(output, null, 2)}\n`);
}

if (args.md) {
  await writeFile(args.md, markdown);
}

if (!args.json && !args.md) {
  console.log(markdown);
}

process.exit(report.verdict === "FAIL" || report.verdict === "UNVERIFIABLE" ? 1 : 0);
