// ミュータントに対して、テストを実行して「検出(killed)/見逃し(survived)」を数える。
// 使い方: bun scripts/mutation/run.ts [--runner playwright|e2e] [--agent <name>] [--repeat N] [--only id,id]
//                                    [--manifest .mutation/manifest.json | --bugs]
//   --manifest: generate.ts が生成したミュータント(AST で埋め込んだもの)
//   --bugs    : app/server.mjs に手書きで仕込んだバグ(BUG 環境変数。結果は .mutation/bugs/ に出力)
//   playwright: tests/playwright(決定的。1 回あたり約 1 秒)
//   e2e       : tests/e2e/cart.e2e.ts(agent.act / agent.assert を含む。モデルを呼ぶので遅い)
// --repeat N: 元のアプリ(誤検知の確認)と各ミュータントを N 回ずつ実行する。agent.assert の揺れを見る。
// --agent   : e2e.config.ts に登録した agent(codex / jev)。e2e の `--agent` にそのまま渡す。e2e のみ。
//             結果は result-e2e-<agent>.json に出力し、agent とモデル名も記録する(省略時は result-e2e.json)。
//             .env は Bun が自動で読み込むので、jev の TYPESAFE_AI_API_KEY は .env に置けばよい。
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { MUTANTS } from "../../e2e.config.ts";
import { classifyE2e, extractModel } from "./classify.ts";
import type { Manifest } from "./generate.ts";
import type { MutantResult, Outcome, RunReport } from "./results.ts";

/** 実行対象。appFile(生成したサーバー)か bug(手書きバグの名前)のどちらか。どちらも無ければ元のアプリ。 */
interface Subject {
  id: string;
  line: number;
  operator: string;
  original: string;
  replacement: string;
  mutatedLine: string;
  appFile?: string;
  bug?: string;
}

const { values } = parseArgs({
  options: {
    runner: { type: "string", default: "playwright" },
    manifest: { type: "string", default: ".mutation/manifest.json" },
    bugs: { type: "boolean", default: false },
    repeat: { type: "string", default: "1" },
    only: { type: "string" },
    agent: { type: "string" },
  },
});
const repeat = Number(values.repeat);
if (!Number.isInteger(repeat) || repeat < 1) throw new Error("--repeat は 1 以上の整数です");
const agent = values.agent ?? null;
if (agent && values.runner !== "e2e") throw new Error("--agent は --runner e2e のときだけ指定できます");
// 結果ファイル・ログの名前。agent ごとに分け、別の agent の結果を上書きしない。
const resultName = agent ? `${values.runner}-${agent}` : values.runner!;

function loadSubjects(): { seed: number; outDir: string; subjects: Subject[] } {
  if (values.bugs) {
    const subjects = MUTANTS.filter((bug) => bug !== "none").map((bug) => ({
      id: bug,
      line: 0,
      operator: "BUG",
      original: "",
      replacement: bug,
      mutatedLine: "",
      bug,
    }));
    return { seed: 0, outDir: resolve(".mutation/bugs"), subjects };
  }
  const manifestPath = resolve(values.manifest!);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
  const subjects = manifest.mutants.map((m) => ({ ...m, appFile: m.file }));
  return { seed: manifest.seed, outDir: dirname(manifestPath), subjects };
}

const { seed, outDir, subjects: allSubjects } = loadSubjects();
const logDir = join(outDir, "logs", resultName);
mkdirSync(logDir, { recursive: true });

function runPlaywright(subject: Subject | undefined): Outcome {
  const report = join(outDir, "playwright-report.json");
  const env = {
    ...process.env,
    PLAYWRIGHT_JSON_OUTPUT_FILE: report,
    ...(subject?.appFile && { APP_FILE: subject.appFile }),
    ...(subject?.bug && { MUTANT_BUG: subject.bug }),
  };
  spawnSync("bunx", ["playwright", "test", "--reporter=json"], { env, encoding: "utf8", timeout: 120_000 });
  const { stats, errors } = JSON.parse(readFileSync(report, "utf8")) as {
    stats: { expected: number; unexpected: number };
    errors: unknown[];
  };
  if (errors.length > 0 || stats.expected + stats.unexpected === 0) return { status: "error" };
  return stats.unexpected > 0 ? { status: "killed", killedBy: "expect" } : { status: "survived" };
}

function runE2e(subject: Subject | undefined, logName: string): Outcome {
  const env: NodeJS.ProcessEnv = { ...process.env, ...(subject?.appFile && { APP_FILE: subject.appFile }) };
  delete env.CI;
  const target = subject?.bug ?? (subject?.appFile ? "generated" : "none");
  // リプレイキャッシュはターゲット名で共有される。前のミュータントの記録で agent.act が再生されると、
  // 結果が実行順に依存するので、毎回ライブで実行する。
  const args = ["--bun", "e2e", "run", "--no-cache", "--target", target, ...(agent ? ["--agent", agent] : []), "tests/e2e/cart.e2e.ts"];
  const result = spawnSync("bunx", args, { env, encoding: "utf8", timeout: 900_000 });
  const log = `${result.stdout}\n${result.stderr}`;
  writeFileSync(join(logDir, `${logName}.log`), log);
  return { ...classifyE2e(result.status, log), model: extractModel(log) };
}

const run = (subject: Subject | undefined, logName: string): Outcome =>
  values.runner === "e2e" ? runE2e(subject, logName) : runPlaywright(subject);

function describe(runs: readonly Outcome[]): string {
  const killedBy = new Map<string, number>();
  for (const r of runs) if (r.killedBy) killedBy.set(r.killedBy, (killedBy.get(r.killedBy) ?? 0) + 1);
  const detail = [...killedBy].map(([by, n]) => `${by}×${n}`).join(", ");
  const killed = runs.filter((r) => r.status === "killed").length;
  const errors = runs.filter((r) => r.status === "error").length;
  return `killed ${killed}/${runs.length}${errors ? ` (error ${errors})` : ""}${detail ? `  [${detail}]` : ""}`;
}

console.log(`runner: ${values.runner}  agent: ${agent ?? "-"}  repeat: ${repeat}  baseline(元のアプリ)を確認中...`);
const baseline = Array.from({ length: repeat }, (_, i) => run(undefined, `baseline-r${i + 1}`));
const passed = baseline.filter((r) => r.status === "survived").length;
console.log(`  baseline: pass ${passed}/${repeat}  (落ちた回は誤検知: ${describe(baseline)})`);
const baselineModels = [...new Set(baseline.map((r) => r.model).filter(Boolean))];
if (baselineModels.length > 0) console.log(`  model: ${baselineModels.join(", ")}`);
if (passed === 0) throw new Error("元のアプリでテストが一度も通りません。ミュータントを評価できません");

const only = values.only?.split(",");
const subjects = only ? allSubjects.filter((s) => only.includes(s.id)) : allSubjects;

const results: MutantResult[] = subjects.map((subject) => {
  const runs = Array.from({ length: repeat }, (_, i) => run(subject, `${subject.id}-r${i + 1}`));
  console.log(`  ${subject.id.padEnd(22)} ${describe(runs)}   ${subject.original} → ${subject.replacement}`);
  const { appFile, bug, ...fields } = subject;
  return { ...fields, runs };
});

const all = results.flatMap((r) => r.runs);
const killed = all.filter((r) => r.status === "killed").length;
const survived = all.filter((r) => r.status === "survived").length;
console.log(`\nkilled ${killed} / survived ${survived} / error ${all.length - killed - survived}  (全 ${all.length} 回)`);
if (killed + survived > 0) console.log(`kill rate: ${((killed / (killed + survived)) * 100).toFixed(0)}%`);
for (const r of results.filter((r) => r.runs.some((o) => o.status === "survived"))) {
  console.log(`見逃しあり: ${r.id}  ${r.mutatedLine}`);
}

const models = [...new Set([...baseline, ...all].map((r) => r.model).filter((m): m is string => Boolean(m)))];
if (models.length > 1) console.warn(`警告: 実行中に複数のモデルが使われました: ${models.join(", ")}`);
const report: RunReport = { runner: values.runner!, agent, models, repeat, seed, baseline, mutants: results };
writeFileSync(join(outDir, `result-${resultName}.json`), JSON.stringify(report, null, 2));
