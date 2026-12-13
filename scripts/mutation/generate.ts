// ミューテーションの埋め込み。次の 3 つの絞り込みを、この順に適用する。
//   1. 変更された行 ∩ テスト済みの行だけを対象にする(--lines / --base と、カバレッジ)
//   2. AST を辿り、書き換えるべきでない箇所を避ける(ast.ts)
//   3. 1 行につき最大 1 つ: 5 種類の演算子から 1 つをランダムに選び、その演算子の候補から 1 箇所を選ぶ
// 使い方: bun scripts/mutation/generate.ts (--lines 77-104 | --base <git-ref>) [--seed N] [--file app/server.mjs]
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { collectSites, parseScript, type Site } from "./ast.ts";
import { coveredLines, readCoverage } from "./coverage.ts";
import { changedLinesFromGit, intersect, parseLineSpec } from "./lines.ts";
import type { OperatorId } from "./operators.ts";
import { lineAt, locateScript, maskInterpolations } from "./source.ts";

export interface MutantRecord {
  id: string;
  line: number;
  operator: OperatorId;
  original: string;
  replacement: string;
  /** 変更後の行(目視確認用)。 */
  mutatedLine: string;
  file: string;
}
export interface Manifest {
  seed: number;
  source: string;
  mutants: MutantRecord[];
}

/** 再現できる乱数(mulberry32)。同じ --seed なら同じミュータントが得られる。 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(random: () => number, items: readonly T[]): T {
  return items[Math.floor(random() * items.length)];
}

const { values } = parseArgs({
  options: {
    file: { type: "string", default: "app/server.mjs" },
    lines: { type: "string" },
    base: { type: "string" },
    seed: { type: "string" },
    coverage: { type: "string", default: ".mutation/coverage" },
    out: { type: "string", default: ".mutation" },
  },
});

const sourcePath = resolve(values.file!);
const source = readFileSync(sourcePath, "utf8");
const block = locateScript(source);

// 1. 変更された行 ∩ テスト済みの行
if (!values.lines && !values.base) {
  throw new Error("変更行の指定が必要です: --lines 77-104 または --base <git-ref>(全行は対象にしません)");
}
const changed = values.lines ? parseLineSpec(values.lines) : changedLinesFromGit(sourcePath, values.base!);
const tested = coveredLines(readCoverage(resolve(values.coverage!)), block.text, block.firstLine);
const targetLines = intersect(changed, tested);
const sourceLines = source.split("\n");
const untested = [...changed].filter((n) => !tested.has(n) && sourceLines[n - 1]?.trim());

// 2. AST から候補を集める(除外ルールは ast.ts)
const { sites, skipped } = collectSites(maskInterpolations(block.text));
const sitesByLine = new Map<number, Site[]>();
for (const site of sites) {
  const line = lineAt(source, block.start + site.start);
  if (!targetLines.has(line)) continue;
  sitesByLine.set(line, [...(sitesByLine.get(line) ?? []), site]);
}

// 3. 1 行につき最大 1 つ
const seed = values.seed === undefined ? Date.now() % 1_000_000 : Number(values.seed);
const random = mulberry32(seed);
const outDir = resolve(values.out!);
const mutantsDir = join(outDir, "mutants");
rmSync(mutantsDir, { recursive: true, force: true });
mkdirSync(mutantsDir, { recursive: true });

const mutants: MutantRecord[] = [];
for (const line of [...sitesByLine.keys()].sort((a, b) => a - b)) {
  const lineSites = sitesByLine.get(line)!;
  const operators = [...new Set(lineSites.map((s) => s.operator))].sort();
  const operator = pick(random, operators);
  const site = pick(
    random,
    lineSites.filter((s) => s.operator === operator),
  );

  const from = block.start + site.start;
  const to = block.start + site.end;
  const mutated = source.slice(0, from) + site.replacement + source.slice(to);
  parseScript(maskInterpolations(locateScript(mutated).text)); // 構文が壊れていないことの検証

  const id = `L${line}-${operator}`;
  const file = join(mutantsDir, `${id}.mjs`);
  writeFileSync(file, mutated);
  mutants.push({
    id,
    line,
    operator,
    original: site.original,
    replacement: site.replacement,
    mutatedLine: mutated.split("\n")[line - 1].trim(),
    file: relative(process.cwd(), file), // 絶対パス(ホームディレクトリ名を含む)を manifest に残さない
  });
}

const manifest: Manifest = { seed, source: relative(process.cwd(), sourcePath), mutants };
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));

console.log(`seed: ${seed}  (同じ --seed で同じミュータントを再生成できます)`);
console.log(`1. 変更行 ${changed.size} → テスト済み ${targetLines.size}(テスト未実行で除外: ${untested.length} 行 [${untested.join(", ")}])`);
console.log(`2. AST 除外: scaffold ${skipped.scaffold} / 文字列連結 ${skipped["string-concat"]} / 添字 ${skipped["array-index"]}`);
console.log(`3. 候補のある ${sitesByLine.size} 行から 1 行 1 ミュータント → ${mutants.length} 個`);
for (const m of mutants) {
  console.log(`  ${basename(m.file).padEnd(12)} L${String(m.line).padEnd(4)} ${m.operator}  ${m.original} → ${m.replacement}   | ${m.mutatedLine}`);
}
