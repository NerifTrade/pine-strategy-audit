import {
  closeAllPositions,
  closePosition,
  createOrderEngine,
  enterPosition,
  equityPoint as orderEquityPoint,
  exitPosition,
  getOpenTradeEntryId,
  getOpenTradesCount,
  getPositionAvgPrice,
  getPositionSize,
  getPositionSnapshot,
  numericCandleValue
} from "./order-engine.mjs";
import { createMtfContext, securitySeriesIndex } from "./mtf-context.mjs";

const BUILTIN_SERIES = new Set(["open", "high", "low", "close", "volume", "time"]);
const STRATEGY_IDENTIFIERS = new Set([
  "strategy.long",
  "strategy.short",
  "strategy.equity",
  "strategy.position_size",
  "strategy.position_avg_price",
  "strategy.opentrades"
]);
const STATEMENT_CALLS = new Set(["strategy", "strategy.entry", "strategy.exit", "strategy.close", "strategy.close_all", "alert", "alertcondition"]);
const CHART_CALLS = new Set(["plot", "plotshape", "plotchar", "label.new", "line.new", "table.new"]);
const EXPR_CALLS = new Set([
  "int",
  "float",
  "bool",
  "input.bool",
  "input.int",
  "input.float",
  "input.time",
  "math.abs",
  "math.ceil",
  "math.floor",
  "math.max",
  "math.min",
  "math.pow",
  "math.round",
  "math.sqrt",
  "na",
  "nz",
  "ta.atr",
  "ta.change",
  "ta.cross",
  "ta.crossover",
  "ta.crossunder",
  "ta.ema",
  "ta.highest",
  "ta.lowest",
  "ta.rma",
  "ta.roc",
  "ta.rsi",
  "ta.sma",
  "ta.tr",
  "request.security",
  "strategy.opentrades.entry_id",
  "timestamp"
]);
const UNSUPPORTED_FUNCTION_REASONS = new Map([
  ["request.security_lower_tf", "request.security_lower_tf is not supported yet because intrabar array evaluation is not implemented"],
  ["strategy.order", "strategy.order is not supported yet because generic order simulation is not implemented"],
]);
const KEYWORDS = new Set(["and", "or", "not"]);
const CONSTANT_IDENTIFIERS = new Set(["syminfo.tickerid", "barmerge.lookahead_off", "barstate.isconfirmed"]);
const DECLARATION_TYPES = new Set(["bool", "int", "float", "string", "color"]);

export function runPineRunner(source, candles, options = {}) {
  return runPineStrategy(source, candles, options);
}

export function runPineStrategy(source, candles, options = {}) {
  try {
    const parse = parseSource(source);
    if (!parse.supported) {
      return unsupportedResult(parse.reasons);
    }

    if (!Array.isArray(candles)) {
      return unsupportedResult(["candles must be an array"]);
    }

    const runtime = createRuntime(candles, options, parse.program.functions);
    for (let index = 0; index < candles.length; index += 1) {
      runtime.index = index;
      executeBlock(parse.program.body, runtime);
      runtime.equity.push(orderEquityPoint(runtime.engine, runtime.candles[runtime.index], runtime.index));
    }

    return {
      supported: true,
      reasons: [],
      trades: runtime.engine.trades,
      ledger: runtime.engine.trades,
      equity: runtime.equity,
      orders: runtime.engine.orders,
      finalEquity: runtime.equity.length ? runtime.equity[runtime.equity.length - 1].equity : runtime.engine.initialCapital,
      openPosition: getPositionSnapshot(runtime.engine, runtime.candles[runtime.index - 1])
    };
  } catch (error) {
    return unsupportedResult([`runner error: ${error.message}`]);
  }
}

function unsupportedResult(reasons) {
  return {
    supported: false,
    reasons,
    trades: [],
    ledger: [],
    equity: [],
    orders: [],
    finalEquity: null,
    openPosition: null
  };
}

function parseSource(source) {
  const reasons = [];
  if (typeof source !== "string" || source.trim() === "") {
    return { supported: false, reasons: ["source must be a non-empty string"] };
  }

  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const firstCode = lines.find((line) => {
    const trimmed = stripComment(line).trim();
    return trimmed && trimmed !== "//@version=6";
  });
  if (!lines.some((line) => line.trim() === "//@version=6")) {
    reasons.push("only //@version=6 is supported");
  }

  const physicalLines = [];
  for (let lineNumber = 0; lineNumber < lines.length; lineNumber += 1) {
    const raw = lines[lineNumber];
    const trimmed = stripComment(raw).trim();
    if (!trimmed || trimmed === "//@version=6") continue;
    const indent = raw.match(/^\s*/)[0].replace(/\t/g, "    ").length;
    physicalLines.push({ line: lineNumber + 1, indent, text: trimmed });
  }

  const normalized = mergeMultilineStatements(physicalLines, reasons);

  if (!firstCode || !firstCode.trim().startsWith("strategy(")) {
    reasons.push("strategy() declaration is required as the first executable statement");
  }

  let program;
  try {
    const parsed = parseBlock(normalized, 0, 0);
    program = { type: "program", body: parsed.body, functions: collectFunctions(parsed.body) };
    if (parsed.next < normalized.length) {
      reasons.push(`unexpected indentation on line ${normalized[parsed.next].line}`);
    }
  } catch (error) {
    reasons.push(error.message);
  }

  if (program) {
    validateProgram(program, reasons);
  }

  return { supported: reasons.length === 0, reasons, program };
}

function mergeMultilineStatements(lines, reasons) {
  const merged = [];
  let current = null;

  for (const line of lines) {
    if (!current) {
      current = { line: line.line, indent: line.indent, text: line.text, balance: parenBalance(line.text) };
    } else {
      current.text = `${current.text} ${line.text}`;
      current.balance += parenBalance(line.text);
    }

    if (current.balance <= 0) {
      merged.push({ line: current.line, indent: current.indent, text: current.text });
      current = null;
    }
  }

  if (current) {
    reasons.push(`unterminated statement starting on line ${current.line}`);
    merged.push({ line: current.line, indent: current.indent, text: current.text });
  }

  return merged;
}

function parenBalance(text) {
  let quote = null;
  let escaped = false;
  let balance = 0;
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
    if (char === "(") balance += 1;
    if (char === ")") balance -= 1;
  }
  return balance;
}

function stripComment(line) {
  let quote = null;
  for (let index = 0; index < line.length - 1; index += 1) {
    const char = line[index];
    if ((char === "\"" || char === "'") && line[index - 1] !== "\\") {
      quote = quote === char ? null : quote || char;
    }
    if (!quote && char === "/" && line[index + 1] === "/") {
      return line.slice(0, index);
    }
  }
  return line;
}

function parseBlock(lines, start, indent, options = {}) {
  const body = [];
  let index = start;
  while (index < lines.length) {
    const line = lines[index];
    if (line.indent < indent) break;
    if (line.indent > indent) {
      throw new Error(`unexpected indentation on line ${line.line}`);
    }

    if (line.text.startsWith("if ")) {
      const parsedIf = parseIfStatement(lines, index, indent, options);
      body.push(parsedIf.statement);
      index = parsedIf.next;
      continue;
    }

    if (line.text === "else" || line.text.startsWith("else if ")) {
      throw new Error(`else on line ${line.line} must follow an if block`);
    }

    const forLoop = line.text.match(/^for\s+([A-Za-z_][\w]*)\s*=\s*(.+?)\s+to\s+(.+?)(?:\s+by\s+(.+))?$/);
    if (forLoop) {
      const nextLine = lines[index + 1];
      if (!nextLine || nextLine.indent <= indent) {
        throw new Error(`for loop on line ${line.line} must contain an indented body`);
      }
      const parsed = parseBlock(lines, index + 1, nextLine.indent, options);
      body.push({
        type: "for",
        line: line.line,
        name: forLoop[1],
        from: parseExpression(forLoop[2], line.line),
        to: parseExpression(forLoop[3], line.line),
        step: forLoop[4] ? parseExpression(forLoop[4], line.line) : null,
        body: parsed.body
      });
      index = parsed.next;
      continue;
    }

    const functionDeclaration = line.text.match(/^([A-Za-z_][\w]*)\s*\(([^)]*)\)\s*=>\s*(.*)$/);
    if (functionDeclaration) {
      const params = functionDeclaration[2].trim()
        ? functionDeclaration[2].split(",").map((param) => param.trim())
        : [];
      for (const param of params) {
        if (!/^[A-Za-z_][\w]*$/.test(param)) throw new Error(`invalid function parameter ${param} on line ${line.line}`);
      }
      const inlineBody = functionDeclaration[3].trim();
      if (inlineBody) {
        body.push({ type: "function", line: line.line, name: functionDeclaration[1], params, body: [{ type: "expr", line: line.line, expr: parseExpression(inlineBody, line.line) }] });
        index += 1;
        continue;
      }
      const nextLine = lines[index + 1];
      if (!nextLine || nextLine.indent <= indent) {
        throw new Error(`function ${functionDeclaration[1]} on line ${line.line} must contain an indented body`);
      }
      const parsed = parseBlock(lines, index + 1, nextLine.indent, { ...options, allowExpressionStatements: true });
      body.push({ type: "function", line: line.line, name: functionDeclaration[1], params, body: parsed.body });
      index = parsed.next;
      continue;
    }

    const destructure = line.text.match(/^\[([^\]]+)\]\s*=\s*(.+)$/);
    if (destructure) {
      const names = destructure[1].split(",").map((name) => name.trim());
      for (const name of names) {
        if (!/^[A-Za-z_][\w]*$/.test(name)) throw new Error(`invalid destructuring target ${name} on line ${line.line}`);
      }
      body.push({
        type: "destructure",
        line: line.line,
        names,
        expr: parseExpression(destructure[2], line.line)
      });
      index += 1;
      continue;
    }

    const declaration = line.text.match(/^(?:(var)\s+)?(?:(bool|int|float|string|color)\s+)?([A-Za-z_][\w]*)\s*(=|:=)\s*(.+)$/);
    if (declaration) {
      body.push({
        type: "assign",
        line: line.line,
        name: declaration[3],
        mode: declaration[1] === "var" ? "var" : "normal",
        declaredType: declaration[2] || null,
        operator: declaration[4],
        expr: parseExpression(declaration[5], line.line)
      });
      index += 1;
      continue;
    }

    const typedNaDeclaration = line.text.match(/^(?:(var)\s+)?(bool|int|float|string|color)\s+([A-Za-z_][\w]*)$/);
    if (typedNaDeclaration) {
      body.push({
        type: "assign",
        line: line.line,
        name: typedNaDeclaration[3],
        mode: typedNaDeclaration[1] === "var" ? "var" : "normal",
        declaredType: typedNaDeclaration[2],
        operator: "=",
        expr: { type: "literal", value: null }
      });
      index += 1;
      continue;
    }

    const compoundAssignment = line.text.match(/^([A-Za-z_][\w]*)\s*(\+=|-=)\s*(.+)$/);
    if (compoundAssignment) {
      const op = compoundAssignment[2] === "+=" ? "+" : "-";
      body.push({
        type: "assign",
        line: line.line,
        name: compoundAssignment[1],
        mode: "normal",
        declaredType: null,
        operator: ":=",
        expr: {
          type: "binary",
          op,
          left: { type: "identifier", name: compoundAssignment[1] },
          right: parseExpression(compoundAssignment[3], line.line)
        }
      });
      index += 1;
      continue;
    }

    const assignment = line.text.match(/^([A-Za-z_][\w]*)\s*=\s*(.+)$/);
    if (assignment) {
      body.push({
        type: "assign",
        line: line.line,
        name: assignment[1],
        mode: "normal",
        declaredType: null,
        operator: "=",
        expr: parseExpression(assignment[2], line.line)
      });
      index += 1;
      continue;
    }

    const statement = parseExpressionOrCallStatement(line.text, line.line, options.allowExpressionStatements);
    body.push(statement);
    index += 1;
  }

  return { body, next: index };
}

function parseIfStatement(lines, index, indent, options) {
  const line = lines[index];
  const test = parseExpression(line.text.slice(3), line.line);
  const nextLine = lines[index + 1];
  if (!nextLine || nextLine.indent <= indent) {
    throw new Error(`if block on line ${line.line} must contain an indented body`);
  }
  const parsed = parseBlock(lines, index + 1, nextLine.indent, options);
  const statement = { type: "if", line: line.line, test, body: parsed.body, alternate: [] };
  let next = parsed.next;
  const elseLine = lines[next];
  if (elseLine && elseLine.indent === indent && elseLine.text.startsWith("else")) {
    if (elseLine.text.startsWith("else if ")) {
      const synthetic = { ...elseLine, text: `if ${elseLine.text.slice(8)}` };
      const withSynthetic = lines.slice();
      withSynthetic[next] = synthetic;
      const parsedElseIf = parseIfStatement(withSynthetic, next, indent, options);
      statement.alternate = [parsedElseIf.statement];
      next = parsedElseIf.next;
    } else if (elseLine.text === "else") {
      const afterElse = lines[next + 1];
      if (!afterElse || afterElse.indent <= indent) {
        throw new Error(`else block on line ${elseLine.line} must contain an indented body`);
      }
      const parsedElse = parseBlock(lines, next + 1, afterElse.indent, options);
      statement.alternate = parsedElse.body;
      next = parsedElse.next;
    } else {
      throw new Error(`unsupported else syntax on line ${elseLine.line}`);
    }
  }
  return { statement, next };
}

function parseExpressionOrCallStatement(text, line, allowExpressionStatement) {
  const call = parseCallStatement(text, line, allowExpressionStatement);
  if (call.type === "call") return { type: "call", line, call };
  return { type: "expr", line, expr: call };
}

function parseCallStatement(text, line, allowExpressionStatement = false) {
  if (text.includes("=>")) {
    throw new Error(`unsupported user-defined function declaration on line ${line}`);
  }
  if (text.startsWith("strategy(")) {
    if (!text.endsWith(")")) throw new Error(`unterminated strategy() declaration on line ${line}`);
    return parseLimitedStatementCall(text, line, "strategy", 0);
  }
  if (text.startsWith("strategy.entry(")) {
    return parseLimitedStatementCall(text, line, "strategy.entry", 2);
  }
  if (text.startsWith("strategy.exit(")) {
    return parseLimitedStatementCall(text, line, "strategy.exit", 1);
  }
  if (text.startsWith("strategy.close(")) {
    return parseLimitedStatementCall(text, line, "strategy.close", 1);
  }
  if (text.startsWith("strategy.close_all(")) {
    return parseLimitedStatementCall(text, line, "strategy.close_all", 0);
  }
  if (text.startsWith("alert(")) {
    return { type: "call", name: "alert", args: [] };
  }
  if (text.startsWith("alertcondition(")) {
    return { type: "call", name: "alertcondition", args: [] };
  }
  for (const name of UNSUPPORTED_FUNCTION_REASONS.keys()) {
    if (text.startsWith(`${name}(`)) return { type: "call", name, args: [] };
  }
  for (const name of CHART_CALLS) {
    if (text.startsWith(`${name}(`)) return parseLimitedStatementCall(text, line, name, 0);
  }
  const expr = parseExpression(text, line);
  if (expr.type !== "call") {
    if (allowExpressionStatement) return expr;
    throw new Error(`unsupported statement on line ${line}: ${text}`);
  }
  return expr;
}

function parseLimitedStatementCall(text, line, name, positionalCount) {
  if (!text.endsWith(")")) throw new Error(`unterminated ${name} call on line ${line}`);
  const inside = text.slice(name.length + 1, -1);
  const rawArgs = splitTopLevelArgs(inside);
  const positional = [];
  const namedArgs = {};
  for (const rawArg of rawArgs) {
    const equalsIndex = topLevelEqualsIndex(rawArg);
    if (equalsIndex > 0) {
      const key = rawArg.slice(0, equalsIndex).trim();
      const value = rawArg.slice(equalsIndex + 1).trim();
      if (!/^[A-Za-z_][\w]*$/.test(key)) {
        throw new Error(`invalid named argument ${key} on line ${line}`);
      }
      namedArgs[key] = parseExpression(value, line);
      continue;
    }
    positional.push(rawArg);
  }

  if (positional.length < positionalCount) {
    throw new Error(`${name} on line ${line} requires ${positionalCount} positional argument(s)`);
  }
  return {
    type: "call",
    name,
    args: positional.map((arg) => parseExpression(arg, line)),
    namedArgs
  };
}

function topLevelEqualsIndex(text) {
  let quote = null;
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote && text[index - 1] !== "\\") quote = null;
      continue;
    }
    if (char === "\"" || char === "'") {
      quote = char;
      continue;
    }
    if (char === "(" || char === "[") depth += 1;
    if (char === ")" || char === "]") depth -= 1;
    if (char === "=" && depth === 0 && text[index - 1] !== "!" && text[index - 1] !== "<" && text[index - 1] !== ">" && text[index + 1] !== "=") {
      return index;
    }
  }
  return -1;
}

function splitTopLevelArgs(text) {
  const args = [];
  let quote = null;
  let depth = 0;
  let current = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      current += char;
      if (char === quote && text[index - 1] !== "\\") quote = null;
      continue;
    }
    if (char === "\"" || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === "(" || char === "[") depth += 1;
    if (char === ")" || char === "]") depth -= 1;
    if (char === "," && depth === 0) {
      args.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) args.push(current.trim());
  return args;
}

function validateProgram(program, reasons) {
  const assignedNames = new Set();
  const functionNames = new Set(program.functions.keys());
  walkStatements(program.body, (statement) => {
    if (statement.type === "assign") assignedNames.add(statement.name);
    if (statement.type === "destructure") {
      for (const name of statement.names) assignedNames.add(name);
    }
  });

  walkStatements(program.body, (statement, scopeNames = new Set()) => {
    if (statement.type === "call" && !STATEMENT_CALLS.has(statement.call.name) && !CHART_CALLS.has(statement.call.name)) {
      const detail = UNSUPPORTED_FUNCTION_REASONS.get(statement.call.name);
      reasons.push(detail ? `unsupported statement call ${statement.call.name} on line ${statement.line}: ${detail}` : `unsupported statement call ${statement.call.name} on line ${statement.line}`);
    }
    if (statement.type === "assign" && BUILTIN_SERIES.has(statement.name)) {
      reasons.push(`cannot assign to built-in series ${statement.name} on line ${statement.line}`);
    }
    if (statement.type === "destructure") {
      for (const name of statement.names) {
        if (BUILTIN_SERIES.has(name)) reasons.push(`cannot assign to built-in series ${name} on line ${statement.line}`);
      }
    }
    if (statement.type === "assign" && statement.declaredType && !DECLARATION_TYPES.has(statement.declaredType)) {
      reasons.push(`unsupported declaration type ${statement.declaredType} on line ${statement.line}`);
    }
    const expressionRoot = statement.type === "call" && (statement.call.name === "strategy" || CHART_CALLS.has(statement.call.name))
      ? null
      : statement.type === "call" ? statement.call : statement.expr || statement.test;
    walkExpression(expressionRoot, (expr) => {
      if (expr.type === "call" && !EXPR_CALLS.has(expr.name) && !STATEMENT_CALLS.has(expr.name) && !functionNames.has(expr.name)) {
        const detail = UNSUPPORTED_FUNCTION_REASONS.get(expr.name);
        reasons.push(detail ? `unsupported function ${expr.name} on line ${statement.line}: ${detail}` : `unsupported function ${expr.name} on line ${statement.line}`);
      }
      if (expr.type === "identifier" && expr.name.includes(".")) {
        const allowed = STRATEGY_IDENTIFIERS.has(expr.name) || CONSTANT_IDENTIFIERS.has(expr.name);
        if (!allowed) reasons.push(`unsupported identifier ${expr.name} on line ${statement.line}`);
      }
      if (expr.type === "identifier" && !expr.name.includes(".")) {
        const allowed = BUILTIN_SERIES.has(expr.name) || assignedNames.has(expr.name) || scopeNames.has(expr.name) || functionNames.has(expr.name);
        if (!allowed) reasons.push(`unsupported identifier ${expr.name} on line ${statement.line}`);
      }
    });
    if (statement.type === "for") {
      walkExpression(statement.from, (expr) => {
        if (expr.type === "call" && !EXPR_CALLS.has(expr.name) && !STATEMENT_CALLS.has(expr.name) && !functionNames.has(expr.name)) {
          const detail = UNSUPPORTED_FUNCTION_REASONS.get(expr.name);
          reasons.push(detail ? `unsupported function ${expr.name} on line ${statement.line}: ${detail}` : `unsupported function ${expr.name} on line ${statement.line}`);
        }
      });
      walkExpression(statement.to, (expr) => {
        if (expr.type === "call" && !EXPR_CALLS.has(expr.name) && !STATEMENT_CALLS.has(expr.name) && !functionNames.has(expr.name)) {
          const detail = UNSUPPORTED_FUNCTION_REASONS.get(expr.name);
          reasons.push(detail ? `unsupported function ${expr.name} on line ${statement.line}: ${detail}` : `unsupported function ${expr.name} on line ${statement.line}`);
        }
      });
      walkExpression(statement.step, (expr) => {
        if (expr.type === "call" && !EXPR_CALLS.has(expr.name) && !STATEMENT_CALLS.has(expr.name) && !functionNames.has(expr.name)) {
          const detail = UNSUPPORTED_FUNCTION_REASONS.get(expr.name);
          reasons.push(detail ? `unsupported function ${expr.name} on line ${statement.line}: ${detail}` : `unsupported function ${expr.name} on line ${statement.line}`);
        }
      });
    }
  });
}

function walkStatements(statements, visit, scopeNames = new Set()) {
  for (const statement of statements) {
    visit(statement, scopeNames);
    if (statement.type === "function") {
      const functionScope = new Set([...scopeNames, ...statement.params]);
      collectLocalAssignments(statement.body, functionScope);
      walkStatements(statement.body, visit, functionScope);
    }
    if (statement.type === "if") {
      walkStatements(statement.body, visit, scopeNames);
      walkStatements(statement.alternate ?? [], visit, scopeNames);
    }
    if (statement.type === "for") {
      const loopScope = new Set([...scopeNames, statement.name]);
      collectLocalAssignments(statement.body, loopScope);
      walkStatements(statement.body, visit, loopScope);
    }
  }
}

function walkExpression(expr, visit) {
  if (!expr) return;
  visit(expr);
  if (expr.type === "tuple") {
    for (const item of expr.items) walkExpression(item, visit);
  }
  if (expr.type === "unary") walkExpression(expr.expr, visit);
  if (expr.type === "binary") {
    walkExpression(expr.left, visit);
    walkExpression(expr.right, visit);
  }
  if (expr.type === "ternary") {
    walkExpression(expr.test, visit);
    walkExpression(expr.consequent, visit);
    walkExpression(expr.alternate, visit);
  }
  if (expr.type === "history") {
    walkExpression(expr.source, visit);
    walkExpression(expr.offset, visit);
  }
  if (expr.type === "call") {
    for (const arg of expr.args) walkExpression(arg, visit);
    for (const arg of Object.values(expr.namedArgs ?? {})) walkExpression(arg, visit);
  }
  if (expr.type === "named") walkExpression(expr.value, visit);
}

function collectFunctions(statements) {
  const functions = new Map();
  walkStatements(statements, (statement) => {
    if (statement.type === "function") functions.set(statement.name, statement);
  });
  return functions;
}

function collectLocalAssignments(statements, names) {
  for (const statement of statements) {
    if (statement.type === "assign") names.add(statement.name);
    if (statement.type === "destructure") {
      for (const name of statement.names) names.add(name);
    }
    if (statement.type === "if") {
      collectLocalAssignments(statement.body, names);
      collectLocalAssignments(statement.alternate ?? [], names);
    }
    if (statement.type === "for") {
      names.add(statement.name);
      collectLocalAssignments(statement.body, names);
    }
  }
}

function parseExpression(text, line) {
  const parser = new ExpressionParser(tokenize(text, line), line);
  return parser.parse();
}

function tokenize(text, line) {
  const tokens = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === "\"" || char === "'") {
      const quote = char;
      let end = index + 1;
      let value = "";
      while (end < text.length && text[end] !== quote) {
        value += text[end];
        end += 1;
      }
      if (end >= text.length) throw new Error(`unterminated string on line ${line}`);
      tokens.push({ type: "string", value });
      index = end + 1;
      continue;
    }
    const two = text.slice(index, index + 2);
    if ([">=", "<=", "==", "!=", ":="].includes(two)) {
      tokens.push({ type: "op", value: two });
      index += 2;
      continue;
    }
    if ("+-*/><(),[]=?:".includes(char)) {
      tokens.push({ type: "op", value: char });
      index += 1;
      continue;
    }
    const number = text.slice(index).match(/^\d+(?:\.\d+)?/);
    if (number) {
      tokens.push({ type: "number", value: Number(number[0]) });
      index += number[0].length;
      continue;
    }
    const identifier = text.slice(index).match(/^[A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*/);
    if (identifier) {
      const value = identifier[0];
      if (value === "true" || value === "false") {
        tokens.push({ type: "boolean", value: value === "true" });
      } else {
        tokens.push({ type: KEYWORDS.has(value) ? "keyword" : "identifier", value });
      }
      index += value.length;
      continue;
    }
    throw new Error(`unsupported token ${char} on line ${line}`);
  }
  return tokens;
}

class ExpressionParser {
  constructor(tokens, line) {
    this.tokens = tokens;
    this.line = line;
    this.index = 0;
  }

  parse() {
    const expr = this.parseTernary();
    if (this.peek()) throw new Error(`unexpected token ${this.peek().value} on line ${this.line}`);
    return expr;
  }

  parseTernary() {
    const expr = this.parseOr();
    if (this.matchOp("?")) {
      const consequent = this.parseTernary();
      this.consumeOp(":");
      const alternate = this.parseTernary();
      return { type: "ternary", test: expr, consequent, alternate };
    }
    return expr;
  }

  parseOr() {
    let expr = this.parseAnd();
    while (this.matchKeyword("or")) {
      expr = { type: "binary", op: "or", left: expr, right: this.parseAnd() };
    }
    return expr;
  }

  parseAnd() {
    let expr = this.parseCompare();
    while (this.matchKeyword("and")) {
      expr = { type: "binary", op: "and", left: expr, right: this.parseCompare() };
    }
    return expr;
  }

  parseCompare() {
    let expr = this.parseAdd();
    while (this.matchOp(">", "<", ">=", "<=", "==", "!=")) {
      const op = this.previous().value;
      expr = { type: "binary", op, left: expr, right: this.parseAdd() };
    }
    return expr;
  }

  parseAdd() {
    let expr = this.parseMultiply();
    while (this.matchOp("+", "-")) {
      const op = this.previous().value;
      expr = { type: "binary", op, left: expr, right: this.parseMultiply() };
    }
    return expr;
  }

  parseMultiply() {
    let expr = this.parseUnary();
    while (this.matchOp("*", "/")) {
      const op = this.previous().value;
      expr = { type: "binary", op, left: expr, right: this.parseUnary() };
    }
    return expr;
  }

  parseUnary() {
    if (this.matchOp("-")) return { type: "unary", op: "-", expr: this.parseUnary() };
    if (this.matchKeyword("not")) return { type: "unary", op: "not", expr: this.parseUnary() };
    return this.parsePostfix();
  }

  parsePostfix() {
    let expr = this.parsePrimary();
    while (this.matchOp("[")) {
      const offset = this.parseTernary();
      this.consumeOp("]");
      expr = { type: "history", source: expr, offset };
    }
    return expr;
  }

  parseCallArg() {
    if (this.peek()?.type === "identifier" && this.tokens[this.index + 1]?.type === "op" && this.tokens[this.index + 1]?.value === "=") {
      const name = this.tokens[this.index].value;
      this.index += 2;
      return { type: "named", name, value: this.parseTernary() };
    }
    return this.parseTernary();
  }

  parsePrimary() {
    if (this.match("number")) return { type: "number", value: this.previous().value };
    if (this.match("string")) return { type: "string", value: this.previous().value };
    if (this.match("boolean")) return { type: "boolean", value: this.previous().value };
    if (this.match("na")) return { type: "literal", value: null };
    if (this.match("identifier")) {
      const name = this.previous().value;
      if (this.matchOp("(")) {
        const args = [];
        if (!this.checkOp(")")) {
          do {
            args.push(this.parseCallArg());
          } while (this.matchOp(","));
        }
        this.consumeOp(")");
        return { type: "call", name, args };
      }
      if (name === "na") return { type: "literal", value: null };
      return { type: "identifier", name };
    }
    if (this.matchOp("(")) {
      const expr = this.parseTernary();
      this.consumeOp(")");
      return expr;
    }
    if (this.matchOp("[")) {
      const items = [];
      if (!this.checkOp("]")) {
        do {
          items.push(this.parseTernary());
        } while (this.matchOp(","));
      }
      this.consumeOp("]");
      return { type: "tuple", items };
    }
    throw new Error(`expected expression on line ${this.line}`);
  }

  match(type) {
    if (!this.check(type)) return false;
    this.index += 1;
    return true;
  }

  matchKeyword(value) {
    if (!this.peek() || this.peek().type !== "keyword" || this.peek().value !== value) return false;
    this.index += 1;
    return true;
  }

  matchOp(...values) {
    if (!this.peek() || this.peek().type !== "op" || !values.includes(this.peek().value)) return false;
    this.index += 1;
    return true;
  }

  consume(type, message) {
    if (this.check(type)) return this.tokens[this.index++];
    throw new Error(`${message} on line ${this.line}`);
  }

  consumeOp(value) {
    if (this.matchOp(value)) return;
    throw new Error(`expected ${value} on line ${this.line}`);
  }

  check(type) {
    return this.peek()?.type === type;
  }

  checkOp(value) {
    return this.peek()?.type === "op" && this.peek().value === value;
  }

  previous() {
    return this.tokens[this.index - 1];
  }

  peek() {
    return this.tokens[this.index];
  }
}

function createRuntime(candles, options, functions = new Map()) {
  return {
    candles,
    index: 0,
    variables: new Map(),
    functions,
    scopes: [],
    emaCache: new Map(),
    mtfContext: createMtfContext(candles, options),
    engine: createOrderEngine(options),
    equity: []
  };
}

function createChildRuntime(parentRuntime, candles, index) {
  return {
    candles,
    index,
    variables: new Map(),
    functions: parentRuntime.functions,
    scopes: [],
    emaCache: new Map(),
    mtfContext: null,
    engine: parentRuntime.engine,
    equity: parentRuntime.equity
  };
}

function executeBlock(statements, runtime) {
  let last = { hasValue: false, value: null };
  for (const statement of statements) {
    if (statement.type === "function") continue;
    if (statement.type === "assign") {
      const scope = runtime.scopes[runtime.scopes.length - 1];
      if (statement.mode === "var" && (scope ? scope.has(statement.name) : runtime.variables.has(statement.name))) continue;
      const value = evalExpression(statement.expr, runtime, runtime.index);
      setVariable(runtime, statement.name, value, statement.expr);
      last = { hasValue: true, value };
      continue;
    }
    if (statement.type === "destructure") {
      const value = evalExpression(statement.expr, runtime, runtime.index);
      const values = Array.isArray(value) ? value : [];
      for (let index = 0; index < statement.names.length; index += 1) {
        setVariable(runtime, statement.names[index], values[index] ?? null);
      }
      last = { hasValue: true, value };
      continue;
    }
    if (statement.type === "if") {
      const branch = truthy(evalExpression(statement.test, runtime, runtime.index)) ? statement.body : statement.alternate;
      const result = executeBlock(branch ?? [], runtime);
      if (result.hasValue) last = result;
      continue;
    }
    if (statement.type === "for") {
      const from = Number(evalExpression(statement.from, runtime, runtime.index));
      const to = Number(evalExpression(statement.to, runtime, runtime.index));
      const explicitStep = statement.step ? Number(evalExpression(statement.step, runtime, runtime.index)) : null;
      const step = Number.isFinite(explicitStep) && explicitStep !== 0 ? explicitStep : (from <= to ? 1 : -1);
      if (!Number.isFinite(from) || !Number.isFinite(to) || !Number.isFinite(step) || step === 0) continue;
      for (let value = Math.trunc(from); step > 0 ? value <= Math.trunc(to) : value >= Math.trunc(to); value += step) {
        setVariable(runtime, statement.name, value, { type: "number", value });
        const result = executeBlock(statement.body, runtime);
        if (result.hasValue) last = result;
      }
      continue;
    }
    if (statement.type === "expr") {
      last = { hasValue: true, value: evalExpression(statement.expr, runtime, runtime.index) };
      continue;
    }
    executeCall(statement.call, runtime);
  }
  return last;
}

function setVariable(runtime, name, value, expr = null) {
  const scope = runtime.scopes[runtime.scopes.length - 1];
  if (scope) {
    scope.set(name, { type: "local", expr, values: new Map([[runtime.index, value]]) });
    return;
  }
  if (!runtime.variables.has(name)) runtime.variables.set(name, []);
  runtime.variables.get(name)[runtime.index] = value;
}

function executeCall(call, runtime) {
  if (call.name === "strategy") {
    const pyramiding = Number(namedArgValue(call, "pyramiding", runtime));
    if (Number.isFinite(pyramiding)) {
      runtime.engine.pyramiding = Math.max(1, Math.trunc(pyramiding));
    }
    return;
  }
  if (call.name === "alert" || call.name === "alertcondition") return;
  if (CHART_CALLS.has(call.name)) return;
  if (call.name === "strategy.entry") {
    const id = String(evalExpression(call.args[0], runtime, runtime.index));
    const direction = evalExpression(call.args[1], runtime, runtime.index);
    const qty = hasNamedArg(call, "qty") ? namedArgValue(call, "qty", runtime) : undefined;
    enterPosition(runtime.engine, runtime.candles[runtime.index], runtime.index, id, direction, qty);
    return;
  }
  if (call.name === "strategy.exit") {
    const id = String(evalExpression(call.args[0], runtime, runtime.index));
    const positionalFromEntry = call.args[1] ? String(evalExpression(call.args[1], runtime, runtime.index)) : null;
    const fromEntry = namedArgValue(call, "from_entry", runtime) ?? positionalFromEntry;
    exitPosition(runtime.engine, runtime.candles[runtime.index], runtime.index, {
      id,
      fromEntry,
      limit: namedArgValue(call, "limit", runtime),
      stop: namedArgValue(call, "stop", runtime),
      qtyPercent: namedArgValue(call, "qty_percent", runtime)
    });
    return;
  }
  if (call.name === "strategy.close") {
    const id = String(evalExpression(call.args[0], runtime, runtime.index));
    closePosition(runtime.engine, runtime.candles[runtime.index], runtime.index, id, "close");
    return;
  }
  if (call.name === "strategy.close_all") {
    closeAllPositions(runtime.engine, runtime.candles[runtime.index], runtime.index, "close_all");
  }
}

function namedArgValue(call, name, runtime) {
  if (!call.namedArgs || !call.namedArgs[name]) return null;
  return evalExpression(call.namedArgs[name], runtime, runtime.index);
}

function hasNamedArg(call, name) {
  return Boolean(call.namedArgs && Object.prototype.hasOwnProperty.call(call.namedArgs, name));
}

function evalExpression(expr, runtime, index) {
  if (index < 0) return null;
  switch (expr.type) {
    case "number":
    case "string":
    case "boolean":
    case "literal":
      return expr.value;
    case "tuple":
      return expr.items.map((item) => evalExpression(item, runtime, index));
    case "named":
      return evalExpression(expr.value, runtime, index);
    case "identifier":
      return readIdentifier(expr.name, runtime, index);
    case "history": {
      const offset = Number(evalExpression(expr.offset, runtime, index));
      if (!Number.isFinite(offset)) return null;
      return evalExpression(expr.source, runtime, index - Math.trunc(offset));
    }
    case "unary": {
      const value = evalExpression(expr.expr, runtime, index);
      if (expr.op === "-") return value == null ? null : -Number(value);
      return !truthy(value);
    }
    case "binary":
      return evalBinary(expr, runtime, index);
    case "ternary":
      return truthy(evalExpression(expr.test, runtime, index))
        ? evalExpression(expr.consequent, runtime, index)
        : evalExpression(expr.alternate, runtime, index);
    case "call":
      return evalFunction(expr, runtime, index);
    default:
      return null;
  }
}

function readIdentifier(name, runtime, index) {
  for (let scopeIndex = runtime.scopes.length - 1; scopeIndex >= 0; scopeIndex -= 1) {
    const scope = runtime.scopes[scopeIndex];
    if (!scope.has(name)) continue;
    const binding = scope.get(name);
    if (binding.type === "param") return evalExpression(binding.expr, runtime, index);
    if (binding.values.has(index)) return binding.values.get(index);
    if (binding.expr) {
      const value = evalExpression(binding.expr, runtime, index);
      binding.values.set(index, value);
      return value;
    }
    return null;
  }
  if (name === "time") {
    const candle = runtime.candles[index];
    const value = candle?.time ?? candle?.openTime ?? index;
    return Number.isFinite(Number(value)) ? Number(value) : null;
  }
  if (BUILTIN_SERIES.has(name)) return numericCandleValue(runtime.candles[index], name);
  if (name === "strategy.long") return "long";
  if (name === "strategy.short") return "short";
  if (name === "syminfo.tickerid") return "SYMBOL";
  if (name === "barmerge.lookahead_off") return "barmerge.lookahead_off";
  if (name === "barstate.isconfirmed") return true;
  if (name === "strategy.equity") return orderEquityPoint(runtime.engine, runtime.candles[index], index).equity;
  if (name === "strategy.position_size") return getPositionSize(runtime.engine);
  if (name === "strategy.position_avg_price") return getPositionAvgPrice(runtime.engine);
  if (name === "strategy.opentrades") return getOpenTradesCount(runtime.engine);
  if (!runtime.variables.has(name)) return null;
  const values = runtime.variables.get(name);
  for (let cursor = index; cursor >= 0; cursor -= 1) {
    if (Object.prototype.hasOwnProperty.call(values, cursor)) return values[cursor];
  }
  return null;
}

function evalBinary(expr, runtime, index) {
  if (expr.op === "and") return truthy(evalExpression(expr.left, runtime, index)) && truthy(evalExpression(expr.right, runtime, index));
  if (expr.op === "or") return truthy(evalExpression(expr.left, runtime, index)) || truthy(evalExpression(expr.right, runtime, index));

  const left = evalExpression(expr.left, runtime, index);
  const right = evalExpression(expr.right, runtime, index);
  if (left == null || right == null) return false;
  if (expr.op === "+") return Number(left) + Number(right);
  if (expr.op === "-") return Number(left) - Number(right);
  if (expr.op === "*") return Number(left) * Number(right);
  if (expr.op === "/") return Number(right) === 0 ? null : Number(left) / Number(right);
  if (expr.op === ">") return Number(left) > Number(right);
  if (expr.op === "<") return Number(left) < Number(right);
  if (expr.op === ">=") return Number(left) >= Number(right);
  if (expr.op === "<=") return Number(left) <= Number(right);
  if (expr.op === "==") return left === right;
  if (expr.op === "!=") return left !== right;
  return false;
}

function evalFunction(call, runtime, index) {
  if (runtime.functions.has(call.name)) return evalUserFunction(call, runtime, index);
  if (call.name === "int") {
    const value = Number(evalExpression(call.args[0] ?? { type: "literal", value: null }, runtime, index));
    return Number.isFinite(value) ? Math.trunc(value) : null;
  }
  if (call.name === "float") {
    const value = Number(evalExpression(call.args[0] ?? { type: "literal", value: null }, runtime, index));
    return Number.isFinite(value) ? value : null;
  }
  if (call.name === "bool") return truthy(evalExpression(call.args[0] ?? { type: "literal", value: null }, runtime, index));
  if (call.name.startsWith("input.")) return evalExpression(call.args[0] ?? { type: "literal", value: null }, runtime, index);
  if (call.name === "request.security") return evalSecurity(call, runtime, index);
  if (call.name === "timestamp") return evalTimestamp(call.args, runtime, index);
  if (call.name === "na") return evalExpression(call.args[0] ?? { type: "literal", value: null }, runtime, index) == null;
  if (call.name === "nz") {
    const value = evalExpression(call.args[0] ?? { type: "literal", value: null }, runtime, index);
    if (value != null) return value;
    return call.args[1] ? evalExpression(call.args[1], runtime, index) : 0;
  }
  if (call.name === "math.abs") return unaryMath(call.args[0], runtime, index, Math.abs);
  if (call.name === "math.ceil") return unaryMath(call.args[0], runtime, index, Math.ceil);
  if (call.name === "math.floor") return unaryMath(call.args[0], runtime, index, Math.floor);
  if (call.name === "math.round") return unaryMath(call.args[0], runtime, index, Math.round);
  if (call.name === "math.sqrt") return unaryMath(call.args[0], runtime, index, Math.sqrt);
  if (call.name === "math.max") return variadicMath(call.args, runtime, index, Math.max);
  if (call.name === "math.min") return variadicMath(call.args, runtime, index, Math.min);
  if (call.name === "math.pow") return binaryMath(call.args[0], call.args[1], runtime, index, Math.pow);
  if (call.name === "ta.sma") return averageSeries(call.args[0], Number(evalExpression(call.args[1], runtime, index)), runtime, index);
  if (call.name === "ta.ema") return emaSeries(call.args[0], Number(evalExpression(call.args[1], runtime, index)), runtime, index);
  if (call.name === "ta.rma") return rmaSeries(call.args[0], Number(evalExpression(call.args[1], runtime, index)), runtime, index);
  if (call.name === "ta.highest") return extremaSeries(call.args[0], Number(evalExpression(call.args[1], runtime, index)), runtime, index, Math.max);
  if (call.name === "ta.lowest") return extremaSeries(call.args[0], Number(evalExpression(call.args[1], runtime, index)), runtime, index, Math.min);
  if (call.name === "ta.change") return changeSeries(call.args[0], call.args[1] ? Number(evalExpression(call.args[1], runtime, index)) : 1, runtime, index);
  if (call.name === "ta.roc") return rocSeries(call.args[0], Number(evalExpression(call.args[1], runtime, index)), runtime, index);
  if (call.name === "ta.rsi") return rsiSeries(call.args[0], Number(evalExpression(call.args[1], runtime, index)), runtime, index);
  if (call.name === "ta.tr") return trueRange(runtime, index);
  if (call.name === "ta.atr") return atrSeries(Number(evalExpression(call.args[0], runtime, index)), runtime, index);
  if (call.name === "ta.cross") return crosses(call.args[0], call.args[1], runtime, index, "either");
  if (call.name === "ta.crossover") return crosses(call.args[0], call.args[1], runtime, index, "over");
  if (call.name === "ta.crossunder") return crosses(call.args[0], call.args[1], runtime, index, "under");
  if (call.name === "strategy.opentrades.entry_id") {
    return getOpenTradeEntryId(runtime.engine, evalExpression(call.args[0], runtime, index));
  }
  return null;
}

function evalSecurity(call, runtime, index) {
  if (!runtime.mtfContext) return null;
  const positional = call.args.filter((arg) => arg.type !== "named");
  const timeframe = evalExpression(positional[1], runtime, index);
  const expression = positional[2];
  if (!expression) return null;

  const lookaheadArg = call.args.find((arg) => arg.type === "named" && arg.name === "lookahead");
  const lookahead = lookaheadArg ? evalExpression(lookaheadArg.value, runtime, index) : "barmerge.lookahead_off";
  const higherIndex = securitySeriesIndex(runtime.mtfContext, index, timeframe, lookahead);
  if (higherIndex < 0) return null;

  const higherCandles = runtime.mtfContext.getHigherCandles(timeframe);
  const childRuntime = createChildRuntime(runtime, higherCandles, higherIndex);
  return evalExpression(expression, childRuntime, higherIndex);
}

function evalUserFunction(call, runtime, index) {
  const fn = runtime.functions.get(call.name);
  const scope = new Map();
  for (let paramIndex = 0; paramIndex < fn.params.length; paramIndex += 1) {
    scope.set(fn.params[paramIndex], { type: "param", expr: call.args[paramIndex] ?? { type: "literal", value: null } });
  }
  runtime.scopes.push(scope);
  const previousIndex = runtime.index;
  runtime.index = index;
  try {
    const result = executeBlock(fn.body, runtime);
    return result.hasValue ? result.value : null;
  } finally {
    runtime.index = previousIndex;
    runtime.scopes.pop();
  }
}

function evalTimestamp(args, runtime, index) {
  if (args.length === 1) {
    const value = evalExpression(args[0], runtime, index);
    if (typeof value === "string") {
      const parsed = Date.parse(value.replace(" ", "T"));
      return Number.isNaN(parsed) ? null : parsed;
    }
    return Number.isFinite(Number(value)) ? Number(value) : null;
  }
  const values = args.map((arg) => Number(evalExpression(arg, runtime, index)));
  if (values.length >= 3 && values.every(Number.isFinite)) {
    return Date.UTC(values[0], values[1] - 1, values[2], values[3] ?? 0, values[4] ?? 0, values[5] ?? 0);
  }
  return null;
}

function unaryMath(expr, runtime, index, fn) {
  const value = Number(evalExpression(expr, runtime, index));
  return Number.isFinite(value) ? fn(value) : null;
}

function binaryMath(leftExpr, rightExpr, runtime, index, fn) {
  const left = Number(evalExpression(leftExpr, runtime, index));
  const right = Number(evalExpression(rightExpr, runtime, index));
  return Number.isFinite(left) && Number.isFinite(right) ? fn(left, right) : null;
}

function variadicMath(args, runtime, index, fn) {
  const values = args.map((arg) => Number(evalExpression(arg, runtime, index)));
  return values.length && values.every(Number.isFinite) ? fn(...values) : null;
}

function averageSeries(expr, length, runtime, index) {
  if (!Number.isInteger(length) || length <= 0 || index < length - 1) return null;
  let total = 0;
  for (let offset = 0; offset < length; offset += 1) {
    const value = evalExpression(expr, runtime, index - offset);
    if (value == null || !Number.isFinite(Number(value))) return null;
    total += Number(value);
  }
  return total / length;
}

function extremaSeries(expr, length, runtime, index, fn) {
  if (!Number.isInteger(length) || length <= 0 || index < length - 1) return null;
  const values = [];
  for (let offset = 0; offset < length; offset += 1) {
    const value = evalExpression(expr, runtime, index - offset);
    if (value == null || !Number.isFinite(Number(value))) return null;
    values.push(Number(value));
  }
  return fn(...values);
}

function emaSeries(expr, length, runtime, index) {
  if (!Number.isInteger(length) || length <= 0 || index < length - 1) return null;
  const key = `${stableExprKey(expr)}:${length}:${index}`;
  if (runtime.emaCache.has(key)) return runtime.emaCache.get(key);
  const alpha = 2 / (length + 1);
  const previous = emaSeries(expr, length, runtime, index - 1);
  const current = evalExpression(expr, runtime, index);
  const value = previous == null ? averageSeries(expr, length, runtime, index) : Number(current) * alpha + previous * (1 - alpha);
  runtime.emaCache.set(key, value);
  return value;
}

function rmaSeries(expr, length, runtime, index) {
  if (!Number.isInteger(length) || length <= 0 || index < length - 1) return null;
  const key = `rma:${stableExprKey(expr)}:${length}:${index}`;
  if (runtime.emaCache.has(key)) return runtime.emaCache.get(key);
  const previous = rmaSeries(expr, length, runtime, index - 1);
  const current = evalExpression(expr, runtime, index);
  if (current == null || !Number.isFinite(Number(current))) return null;
  const value = previous == null ? averageSeries(expr, length, runtime, index) : (previous * (length - 1) + Number(current)) / length;
  runtime.emaCache.set(key, value);
  return value;
}

function changeSeries(expr, length, runtime, index) {
  if (!Number.isInteger(length) || length <= 0 || index < length) return null;
  const current = evalExpression(expr, runtime, index);
  const previous = evalExpression(expr, runtime, index - length);
  if (current == null || previous == null) return null;
  return Number(current) - Number(previous);
}

function rocSeries(expr, length, runtime, index) {
  if (!Number.isInteger(length) || length <= 0 || index < length) return null;
  const previous = evalExpression(expr, runtime, index - length);
  if (previous == null || Number(previous) === 0) return null;
  const current = evalExpression(expr, runtime, index);
  return current == null ? null : ((Number(current) - Number(previous)) / Number(previous)) * 100;
}

function rsiSeries(expr, length, runtime, index) {
  if (!Number.isInteger(length) || length <= 0 || index < length) return null;
  const gainExpr = { type: "call", name: "math.max", args: [{ type: "call", name: "ta.change", args: [expr] }, { type: "number", value: 0 }] };
  const lossExpr = { type: "call", name: "math.max", args: [{ type: "unary", op: "-", expr: { type: "call", name: "ta.change", args: [expr] } }, { type: "number", value: 0 }] };
  const avgGain = rmaSeries(gainExpr, length, runtime, index);
  const avgLoss = rmaSeries(lossExpr, length, runtime, index);
  if (avgGain == null || avgLoss == null) return null;
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function atrSeries(length, runtime, index) {
  const trueRangeExpr = { type: "call", name: "math.max", args: [
    { type: "binary", op: "-", left: { type: "identifier", name: "high" }, right: { type: "identifier", name: "low" } },
    { type: "call", name: "math.abs", args: [{ type: "binary", op: "-", left: { type: "identifier", name: "high" }, right: { type: "history", source: { type: "identifier", name: "close" }, offset: { type: "number", value: 1 } } }] },
    { type: "call", name: "math.abs", args: [{ type: "binary", op: "-", left: { type: "identifier", name: "low" }, right: { type: "history", source: { type: "identifier", name: "close" }, offset: { type: "number", value: 1 } } }] }
  ] };
  return rmaSeries(trueRangeExpr, length, runtime, index);
}

function trueRange(runtime, index) {
  const high = numericCandleValue(runtime.candles[index], "high");
  const low = numericCandleValue(runtime.candles[index], "low");
  if (high == null || low == null) return null;
  const previousClose = index > 0 ? numericCandleValue(runtime.candles[index - 1], "close") : null;
  if (previousClose == null) return high - low;
  return Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose));
}

function crosses(leftExpr, rightExpr, runtime, index, direction) {
  if (index <= 0) return false;
  const left = evalExpression(leftExpr, runtime, index);
  const right = evalExpression(rightExpr, runtime, index);
  const prevLeft = evalExpression(leftExpr, runtime, index - 1);
  const prevRight = evalExpression(rightExpr, runtime, index - 1);
  if ([left, right, prevLeft, prevRight].some((value) => value == null)) return false;
  if (direction === "over") return Number(left) > Number(right) && Number(prevLeft) <= Number(prevRight);
  if (direction === "under") return Number(left) < Number(right) && Number(prevLeft) >= Number(prevRight);
  return (Number(left) > Number(right) && Number(prevLeft) <= Number(prevRight)) || (Number(left) < Number(right) && Number(prevLeft) >= Number(prevRight));
}

function stableExprKey(expr) {
  return JSON.stringify(expr);
}

function truthy(value) {
  return value === true || (typeof value === "number" && value !== 0 && Number.isFinite(value));
}
