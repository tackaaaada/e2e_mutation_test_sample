// AST を辿ってミューテーション候補(site)を集める。書き換えるべきでない箇所は、ここで除外する。
//   scaffold     : バグ注入用の足場(識別子 BUG を参照する文・条件の配下)。製品ロジックではない。
//   string-concat: 文字列連結の `+`。数値の足し算ではないので AOR の対象にしない。
//   array-index  : `items[0]` のような添字。定数を変えると別の意味の変更(範囲外アクセス)になる。
import { parseSync } from "oxc-parser";
import {
  AOR_ASSIGN_SWAP,
  AOR_SWAP,
  LCR_SWAP,
  mutateConstant,
  ROR_SWAP,
  type OperatorId,
} from "./operators.ts";

export interface Site {
  operator: OperatorId;
  /** script 内での置換範囲 [start, end)。 */
  start: number;
  end: number;
  original: string;
  replacement: string;
}

export type SkipReason = "scaffold" | "string-concat" | "array-index";

export interface Collected {
  sites: Site[];
  skipped: Record<SkipReason, number>;
}

type AstNode = { type: string; start: number; end: number; [key: string]: unknown };
type Candidate = { site: Site; skip?: SkipReason };

const isNode = (value: unknown): value is AstNode =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as AstNode).type === "string" &&
  typeof (value as AstNode).start === "number";

/** 文字列を作る式か(`+` が連結になる)。 */
function isStringy(node: AstNode): boolean {
  if (node.type === "Literal") return typeof node.value === "string";
  if (node.type === "TemplateLiteral") return true;
  if (node.type === "ParenthesizedExpression") return isStringy(node.expression as AstNode);
  if (node.type === "BinaryExpression" && node.operator === "+") {
    return isStringy(node.left as AstNode) || isStringy(node.right as AstNode);
  }
  return false;
}

function replaceOperator(
  script: string,
  operator: OperatorId,
  from: number,
  limit: number,
  original: string,
  replacement: string,
): Site | undefined {
  const start = script.indexOf(original, from);
  if (start < 0 || start >= limit) return undefined;
  return { operator, start, end: start + original.length, original, replacement };
}

function candidatesOf(node: AstNode, parent: AstNode | undefined, script: string): Candidate[] {
  switch (node.type) {
    case "BinaryExpression": {
      const op = node.operator as string;
      const left = node.left as AstNode;
      const right = node.right as AstNode;
      if (op in AOR_SWAP) {
        const site = replaceOperator(script, "AOR", left.end, right.start, op, AOR_SWAP[op]);
        if (!site) return [];
        return [{ site, skip: isStringy(node) ? "string-concat" : undefined }];
      }
      if (op in ROR_SWAP) {
        const site = replaceOperator(script, "ROR", left.end, right.start, op, ROR_SWAP[op]);
        return site ? [{ site }] : [];
      }
      return [];
    }
    case "AssignmentExpression": {
      const op = node.operator as string;
      if (!(op in AOR_ASSIGN_SWAP)) return [];
      const site = replaceOperator(
        script,
        "AOR",
        (node.left as AstNode).end,
        (node.right as AstNode).start,
        op,
        AOR_ASSIGN_SWAP[op],
      );
      if (!site) return [];
      return [{ site, skip: op === "+=" && isStringy(node.right as AstNode) ? "string-concat" : undefined }];
    }
    case "LogicalExpression": {
      const op = node.operator as string;
      if (!(op in LCR_SWAP)) return [];
      const site = replaceOperator(script, "LCR", (node.left as AstNode).end, (node.right as AstNode).start, op, LCR_SWAP[op]);
      return site ? [{ site }] : [];
    }
    case "Literal": {
      if (typeof node.value !== "number") return [];
      const raw = script.slice(node.start, node.end);
      const site: Site = {
        operator: "CRP",
        start: node.start,
        end: node.end,
        original: raw,
        replacement: String(mutateConstant(node.value)),
      };
      const isIndex = parent?.type === "MemberExpression" && parent.computed === true && parent.property === node;
      return [{ site, skip: isIndex ? "array-index" : undefined }];
    }
    case "IfStatement":
    case "ConditionalExpression": {
      const test = node.test as AstNode;
      const original = script.slice(test.start, test.end);
      const isNot = test.type === "UnaryExpression" && test.operator === "!";
      const argument = test.argument as AstNode | undefined;
      const replacement = isNot && argument ? script.slice(argument.start, argument.end) : `!(${original})`;
      return [{ site: { operator: "NEG", start: test.start, end: test.end, original, replacement } }];
    }
    default:
      return [];
  }
}

const SIMPLE_STATEMENTS: Record<string, true> = { ExpressionStatement: true, VariableDeclaration: true, ReturnStatement: true };
const BRANCHES: Record<string, true> = { IfStatement: true, ConditionalExpression: true };

/** バグ注入の足場(BUG を参照する文、または BUG を条件にした if/三項の配下)か。 */
function isScaffold(node: AstNode, ancestors: readonly AstNode[], script: string): boolean {
  const mentionsBug = (n: AstNode) => /\bBUG\b/.test(script.slice(n.start, n.end));
  for (let i = ancestors.length - 1; i >= 0; i--) {
    if (ancestors[i].type in SIMPLE_STATEMENTS) {
      if (mentionsBug(ancestors[i])) return true;
      break;
    }
  }
  return [...ancestors, node].some((n) => n.type in BRANCHES && mentionsBug(n.test as AstNode));
}

export function parseScript(script: string): AstNode {
  const { program, errors } = parseSync("script.js", script, { sourceType: "script" });
  if (errors.length > 0) throw new Error(`parse error: ${errors[0].message}`);
  return program as unknown as AstNode;
}

export function collectSites(script: string): Collected {
  const sites: Site[] = [];
  const skipped: Record<SkipReason, number> = { scaffold: 0, "string-concat": 0, "array-index": 0 };
  const ancestors: AstNode[] = [];

  const visit = (node: AstNode): void => {
    for (const { site, skip } of candidatesOf(node, ancestors.at(-1), script)) {
      const reason = skip ?? (isScaffold(node, ancestors, script) ? "scaffold" : undefined);
      if (reason) skipped[reason]++;
      else sites.push(site);
    }
    ancestors.push(node);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.filter(isNode).forEach(visit);
      else if (isNode(value)) visit(value);
    }
    ancestors.pop();
  };

  visit(parseScript(script));
  return { sites, skipped };
}
