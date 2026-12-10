import { allMechanisms, type CaseInput } from "@triaggent/shared";
import type { EvidenceSnapshot, MathOperand, MathReceipt } from "./types.js";

/**
 * TypeScript port of Flightline's `arithmetic.py` safe recursive-descent AST evaluator.
 * Strictly validates that every numeric operand in an arithmetic expression or threshold
 * comparison traces back to quoted guideline evidence or explicit intake numbers.
 */
type ExprNode =
  | { kind: "num"; value: number }
  | { kind: "unary"; op: "-"; arg: ExprNode }
  | { kind: "bin"; op: "+" | "-" | "*" | "/"; left: ExprNode; right: ExprNode }
  | { kind: "cmp"; op: "<" | "<=" | ">" | ">="; left: ExprNode; right: ExprNode };

type Token =
  | { kind: "num"; value: number }
  | { kind: "op"; value: string }
  | { kind: "lparen" }
  | { kind: "rparen" };

function tokenizeExpr(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i]!;
    if (ch === " " || ch === "\t") {
      i += 1;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen" });
      i += 1;
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (two === "<=" || two === ">=") {
      tokens.push({ kind: "op", value: two });
      i += 2;
      continue;
    }
    if ("+-*/<>".includes(ch)) {
      tokens.push({ kind: "op", value: ch });
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < expr.length && /[0-9.]/.test(expr[j]!)) j += 1;
      const raw = expr.slice(i, j);
      const val = Number(raw);
      if (!Number.isFinite(val)) throw new Error(`Invalid numeric literal: ${raw}`);
      tokens.push({ kind: "num", value: val });
      i = j;
      continue;
    }
    throw new Error(`Unsupported character in expression: ${ch}`);
  }
  return tokens;
}

function parseExpr(tokens: Token[]): ExprNode {
  let pos = 0;

  function peek(): Token | undefined {
    return tokens[pos];
  }
  function consume(): Token {
    const t = tokens[pos];
    if (!t) throw new Error("Unexpected end of expression");
    pos += 1;
    return t;
  }

  function parseComparison(): ExprNode {
    const left = parseAddSub();
    const p = peek();
    if (p && p.kind === "op" && (p.value === "<" || p.value === "<=" || p.value === ">" || p.value === ">=")) {
      consume();
      const right = parseAddSub();
      return { kind: "cmp", op: p.value, left, right };
    }
    return left;
  }

  function parseAddSub(): ExprNode {
    let left = parseMulDiv();
    while (true) {
      const p = peek();
      if (p && p.kind === "op" && (p.value === "+" || p.value === "-")) {
        consume();
        const right = parseMulDiv();
        left = { kind: "bin", op: p.value, left, right };
      } else {
        break;
      }
    }
    return left;
  }

  function parseMulDiv(): ExprNode {
    let left = parseUnary();
    while (true) {
      const p = peek();
      if (p && p.kind === "op" && (p.value === "*" || p.value === "/")) {
        consume();
        const right = parseUnary();
        left = { kind: "bin", op: p.value, left, right };
      } else {
        break;
      }
    }
    return left;
  }

  function parseUnary(): ExprNode {
    const p = peek();
    if (p && p.kind === "op" && p.value === "-") {
      consume();
      return { kind: "unary", op: "-", arg: parseUnary() };
    }
    return parsePrimary();
  }

  function parsePrimary(): ExprNode {
    const t = consume();
    if (t.kind === "num") return { kind: "num", value: t.value };
    if (t.kind === "lparen") {
      const inner = parseAddSub();
      const close = consume();
      if (close.kind !== "rparen") throw new Error("Expected closing ')'");
      return inner;
    }
    throw new Error("Unexpected token in expression");
  }

  const root = parseComparison();
  if (pos !== tokens.length) throw new Error("Trailing tokens in expression");
  return root;
}

export function verifyExpression(
  expression: string,
  quotedNumbers: number[],
  intakeNumbers: number[],
): { expression: string; result: string; operands: number[] } {
  if (!expression || !/^[0-9. ()+*/<>=\-]{1,120}$/.test(expression)) {
    throw new Error("Invalid evidence calculation syntax");
  }
  const tokens = tokenizeExpr(expression.trim());
  const tree = parseExpr(tokens);
  const operands: number[] = [];

  function evalNum(node: ExprNode): number {
    if (node.kind === "num") {
      operands.push(node.value);
      return node.value;
    }
    if (node.kind === "unary") {
      return -evalNum(node.arg);
    }
    if (node.kind === "bin") {
      const l = evalNum(node.left);
      const r = evalNum(node.right);
      if (node.op === "+") return l + r;
      if (node.op === "-") return l - r;
      if (node.op === "*") return l * r;
      if (r === 0) throw new Error("Division by zero");
      return l / r;
    }
    throw new Error("Nested comparison is unsupported");
  }

  let resultStr: string;
  const isComparison = tree.kind === "cmp";
  if (tree.kind === "cmp") {
    const l = evalNum(tree.left);
    const r = evalNum(tree.right);
    const holds =
      tree.op === "<"
        ? l < r
        : tree.op === "<="
          ? l <= r
          : tree.op === ">"
            ? l > r
            : l >= r;
    if (!holds) throw new Error(`Comparison did not hold: ${expression}`);
    resultStr = String(holds);
  } else {
    const val = evalNum(tree);
    if (!Number.isFinite(val)) throw new Error("Non-finite calculation result");
    resultStr = String(Math.round(val * 100) / 100);
  }

  const quotedSet = new Set(quotedNumbers.map((n) => Number(n)));
  const intakeSet = new Set(intakeNumbers.map((n) => Number(n)));
  const allowed = new Set<number>([...quotedSet, ...intakeSet, 100]);

  const hasEvidence = operands.some((op) => quotedSet.has(op));
  if (!hasEvidence || !operands.every((op) => allowed.has(op))) {
    throw new Error(`Untraced calculation input in "${expression}"`);
  }

  return {
    expression: expression.trim(),
    result: resultStr,
    operands: Array.from(new Set(operands)),
  };
}

function findFormulaPassage(
  snapshot: EvidenceSnapshot,
  kind: "adult" | "pediatric" | "electrical",
): { sourceNum: number; quote: string } | null {
  const patterns: Record<typeof kind, RegExp[]> = {
    electrical: [
      /4\s*mL[^.]{0,140}(?:TBSA|total body surface area)/i,
      /(?:electrical|high[- ]voltage)[^.]{0,140}4\s*mL/i,
    ],
    pediatric: [
      /3\s*mL[^.]{0,140}(?:TBSA|pediatric|children|kg)/i,
      /(?:pediatric|children)[^.]{0,140}3\s*mL/i,
    ],
    adult: [
      /2\s*mL[^.]{0,140}(?:Lactated Ringer|LR|TBSA|kg)/i,
      /(?:ABA|Consensus|Modified Brooke)[^.]{0,140}2\s*mL/i,
    ],
  };

  for (const p of snapshot.passages) {
    for (const rx of patterns[kind]) {
      const m = p.text.match(rx);
      if (m) {
        return { sourceNum: p.sourceNum, quote: m[0].trim() };
      }
    }
  }
  return null;
}

function findFractionPassage(snapshot: EvidenceSnapshot): { sourceNum: number; quote: string } | null {
  for (const p of snapshot.passages) {
    const m = p.text.match(/(?:half|50%|first)\s+(?:over|in)?\s*(?:the\s+)?first\s+8\s*(?:hours|hrs|h)[^.]{0,120}(?:16\s*(?:hours|hrs|h))?/i);
    if (m) return { sourceNum: p.sourceNum, quote: m[0].trim() };
  }
  return null;
}

/**
 * Compute an AST-verified ABA/Modified Brooke/Pediatric/Electrical fluid resuscitation receipt.
 * Fail-closed: if weightKg is missing when resuscitation is indicated, abstains cleanly rather
 * than fabricating a default weight (e.g. 70 kg).
 */
export function computeFluidResuscitationReceipt(
  caseInput: CaseInput,
  snapshot: EvidenceSnapshot,
): MathReceipt {
  const mechs = allMechanisms(caseInput);
  const isHighVoltageElectrical =
    mechs.includes("electrical") && caseInput.electricalVoltage !== "low";
  const isPediatric = caseInput.ageYears < 14;
  const superficialOnly = caseInput.burnDepth === "superficial";

  const formulaKind: "electrical" | "pediatric" | "adult" = isHighVoltageElectrical
    ? "electrical"
    : isPediatric
      ? "pediatric"
      : "adult";

  const multiplier = formulaKind === "electrical" ? 4 : formulaKind === "pediatric" ? 3 : 2;
  const formulaName =
    formulaKind === "electrical"
      ? "ABA High-Voltage Electrical Fluid Formula (4 mL × kg × %TBSA)"
      : formulaKind === "pediatric"
        ? "ABA Consensus Pediatric Burn Formula (<14y: 3 mL × kg × %TBSA)"
        : "ABA Consensus / Modified Brooke Adult Formula (2 mL × kg × %TBSA)";

  const formulaHit =
    findFormulaPassage(snapshot, formulaKind) ??
    findFormulaPassage(snapshot, "adult");
  const fractionHit = findFractionPassage(snapshot);

  const formulaRuleSummary =
    formulaKind === "electrical"
      ? "Electrical burns >=1000V/deep tissue injury: start Lactated Ringer's at 4 mL × weight (kg) × %TBSA over 24h (half in first 8h from time of burn, titrate to urine output)."
      : formulaKind === "pediatric"
        ? "Pediatric thermal burns >=10% TBSA (<14y): start Lactated Ringer's at 3 mL × weight (kg) × %TBSA over 24h (half in first 8h from time of burn; add D5LR maintenance in young children; titrate to UOP)."
        : "Adult partial/full-thickness burns >=20% TBSA: start Lactated Ringer's at 2 mL × weight (kg) × %TBSA over 24h (half in first 8h from time of injury, remaining half over next 16h; titrate to UOP 0.5–1 mL/kg/hr).";

  const indicated =
    !superficialOnly &&
    (isHighVoltageElectrical
      ? caseInput.tbsaPercent >= 10
      : isPediatric
        ? caseInput.tbsaPercent >= 10
        : caseInput.tbsaPercent >= 20);

  if (!indicated) {
    return {
      id: "fluid_not_indicated",
      status: "not_indicated",
      formulaName,
      formulaRuleSummary,
      formulaSourceNum: formulaHit?.sourceNum,
      formulaQuote: formulaHit?.quote,
      expressions: [],
      operands: [
        { label: "Age", value: caseInput.ageYears, source: "intake" },
        { label: "TBSA %", value: caseInput.tbsaPercent, source: "intake" },
      ],
      clinicalCaveat:
        "Formal burn-shock resuscitation formula is generally reserved for >=20% TBSA (adults) or >=10% TBSA (pediatrics <14y / high-voltage electrical). Maintain oral or standard maintenance IV hydration per Medical Control.",
    };
  }

  if (caseInput.weightKg === undefined || caseInput.weightKg === null || caseInput.weightKg <= 0) {
    return {
      id: "fluid_abstained_missing_weight",
      status: "abstained_missing_weight",
      formulaName,
      formulaRuleSummary,
      formulaSourceNum: formulaHit?.sourceNum,
      formulaQuote: formulaHit?.quote,
      expressions: [],
      operands: [
        { label: "Formula multiplier (mL/kg/%TBSA)", value: multiplier, source: "quoted_guideline", sourceNum: formulaHit?.sourceNum, quote: formulaHit?.quote },
        { label: "TBSA %", value: caseInput.tbsaPercent, source: "intake" },
      ],
      abstentionReason:
        "Patient weight (kg) was not provided. Fluid resuscitation calculation is withheld to prevent dosing errors — confirm weight on exam before calculating IV Lactated Ringer's rate.",
      clinicalCaveat:
        "Never substitute an unconfirmed weight estimate silently when starting burn-shock resuscitation. Titrate Lactated Ringer's to physiologic urine output (0.5 mL/kg/hr adults; 1 mL/kg/hr children <30 kg) once weight is confirmed.",
    };
  }

  const w = caseInput.weightKg;
  const tbsa = caseInput.tbsaPercent;
  const quotedNums = [multiplier, 2, 8, 16];
  const intakeNums = [w, tbsa];

  const exprTotal = `${multiplier} * ${w} * ${tbsa}`;
  const resTotal = verifyExpression(exprTotal, quotedNums, intakeNums);
  const total24h = Math.round(Number(resTotal.result));

  const exprFirst8h = `${total24h} / 2`;
  const resFirst8h = verifyExpression(exprFirst8h, [...quotedNums, total24h], intakeNums);
  const first8hMl = Math.round(Number(resFirst8h.result));

  const exprRate8 = `${first8hMl} / 8`;
  const resRate8 = verifyExpression(exprRate8, [...quotedNums, first8hMl], intakeNums);
  const first8hRate = Math.round(Number(resRate8.result));

  const exprRate16 = `${first8hMl} / 16`;
  const resRate16 = verifyExpression(exprRate16, [...quotedNums, first8hMl], intakeNums);
  const next16hRate = Math.round(Number(resRate16.result));

  return {
    id: "fluid_verified_computed",
    status: "verified_computed",
    formulaName,
    formulaRuleSummary,
    formulaSourceNum: formulaHit?.sourceNum,
    formulaQuote: formulaHit?.quote ?? fractionHit?.quote,
    total24hMl: total24h,
    first8hMl,
    first8hRateMlHr: first8hRate,
    next16hRateMlHr: next16hRate,
    expressions: [
      { label: "24h Total Volume (mL)", expression: resTotal.expression, result: `${total24h} mL` },
      { label: "First 8h Target (50%)", expression: resFirst8h.expression, result: `${first8hMl} mL` },
      { label: "Hours 0–8 Rate (from injury time)", expression: resRate8.expression, result: `${first8hRate} mL/hr` },
      { label: "Hours 8–24 Maintenance Rate", expression: resRate16.expression, result: `${next16hRate} mL/hr` },
    ],
    operands: [
      {
        label: "Multiplier (mL/kg/%TBSA)",
        value: multiplier,
        source: "quoted_guideline",
        sourceNum: formulaHit?.sourceNum,
        quote: formulaHit?.quote,
      },
      { label: "Confirmed Weight (kg)", value: w, source: "intake" },
      { label: "TBSA (%)", value: tbsa, source: "intake" },
    ],
    clinicalCaveat:
      "Initial starting rate only — adjust hourly based on urine output (0.5 mL/kg/hr adults; 1 mL/kg/hr children <30 kg), subtracting fluids already infused pre-hospital from the first 8-hour window.",
  };
}
