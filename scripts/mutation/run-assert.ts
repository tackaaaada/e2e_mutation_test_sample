// agent.assert の信頼性を、oracle(決定的な正解)と比べて測る。
// 使い方: bun scripts/mutation/run-assert.ts [--agent codex] [--repeat N] [--baseline-repeat N] [--workers N]
//                                           [--only id,id] [--name 結果の名前] [--manifest .mutation/manifest.json | --bugs]
// 各対象(元のアプリ、各ミュータント)について、次の 2 つを実行して、テストケースごとに突き合わせる。
//   oracle: tests/oracle(Playwright。各テストケースの assert 文が画面で成立するかを、決定的に判定)
//   assert: tests/e2e/assert-only.e2e.ts(操作は決定的、判定は agent.assert だけ。1 テスト = 1 assert)
// 結果: <manifest のディレクトリ>/assert-<name(既定は agent)>.json(--bugs のときは .mutation/bugs/)と、標準出力の集計。
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { infraFailed, mergeReports, printAssertReport } from "./assert-report.ts";
import { extractModel } from "./classify.ts";
import type { AssertCase, AssertReport, AssertRun, AssertSubjectResult, Truth, Verdict } from "./results.ts";
import { loadSubjects, type Subject } from "./subjects.ts";

const { values } = parseArgs({
  options: {
    agent: { type: "string", default: "codex" },
    manifest: { type: "string", default: ".mutation/manifest.json" },
    bugs: { type: "boolean", default: false },
    repeat: { type: "string", default: "1" },
    "baseline-repeat": { type: "string" },
    workers: { type: "string", default: "4" },
    name: { type: "string" },
    only: { type: "string" },
  },
});
const agent = values.agent!;
const repeat = Number(values.repeat);
const baselineRepeat = Number(values["baseline-repeat"] ?? values.repeat);
const workers = Number(values.workers);
for (const [name, n] of [["--repeat", repeat], ["--workers", workers]] as const) {
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} は 1 以上の整数です`);
}
if (!Number.isInteger(baselineRepeat) || baselineRepeat < 0) throw new Error("--baseline-repeat は 0 以上の整数です(0 で元のアプリの実行を省く)");
// 結果ファイル・ログの名前。一部だけやり直した結果を、別ファイルに残すために変えられる(既定は agent 名)。
const resultName = values.name ?? agent;

const { seed, outDir, subjects: allSubjects } = loadSubjects({ bugs: values.bugs!, manifest: values.manifest! });
const workDir = join(outDir, "assert", resultName);
mkdirSync(workDir, { recursive: true });

const tierOf = (title: string): "sp" | "gn" | undefined => (title.startsWith("[sp]") ? "sp" : title.startsWith("[gn]") ? "gn" : undefined);

interface PlaywrightSpec {
  title: string;
  ok: boolean;
}
interface PlaywrightSuite {
  specs?: PlaywrightSpec[];
  suites?: PlaywrightSuite[];
}

/** oracle を実行して、タイトルごとに「assert 文が成立する(holds)/ 成立しない(violated)」を返す。 */
function runOracle(subject: Subject | undefined): Map<string, Truth> {
  const report = join(workDir, "oracle-report.json");
  const env = {
    ...process.env,
    PLAYWRIGHT_JSON_OUTPUT_FILE: report,
    ...(subject?.appFile && { APP_FILE: subject.appFile }),
    ...(subject?.bug && { MUTANT_BUG: subject.bug }),
  };
  spawnSync("bunx", ["playwright", "test", "-c", "playwright.oracle.config.ts", "--reporter=json"], { env, encoding: "utf8", timeout: 120_000 });
  const parsed = JSON.parse(readFileSync(report, "utf8")) as PlaywrightSuite & { errors: unknown[] };
  if (parsed.errors.length > 0) throw new Error(`oracle がエラーになりました(対象: ${subject?.id ?? "baseline"})`);
  const truths = new Map<string, Truth>();
  const walk = (suite: PlaywrightSuite) => {
    for (const spec of suite.specs ?? []) truths.set(spec.title, spec.ok ? "holds" : "violated");
    for (const child of suite.suites ?? []) walk(child);
  };
  walk(parsed);
  return truths;
}

interface E2eResult {
  titlePath: string[];
  status: string;
  attempts: { error?: { code?: string; message?: string }; steps?: { kind: string; error?: { code?: string; message?: string } | null }[] }[];
}

function toVerdict(result: E2eResult): { verdict: Verdict; reason?: string } {
  if (result.status === "passed") return { verdict: "pass" };
  const attempt = result.attempts.at(-1);
  // 失敗の原因は、agent.assert のステップ(kind: agent)のエラーコードで決まる。
  const err = attempt?.steps?.find((s) => s.kind === "agent" && s.error)?.error ?? attempt?.error;
  const reason = err?.message?.replace(/^agent\.assert failed: /, "").slice(0, 300);
  if (err?.code === "ASSERTION_FAILED") return { verdict: "fail", reason };
  if (err?.code === "ASSERTION_INCONCLUSIVE") return { verdict: "inconclusive", reason };
  return { verdict: "error", reason: `${err?.code ?? result.status}: ${reason ?? ""}` };
}

/** assert-only.e2e.ts を実行して、タイトルごとの判定を返す。 */
function runAssert(subject: Subject | undefined, logName: string): { verdicts: Map<string, ReturnType<typeof toVerdict>>; model?: string } {
  const env: NodeJS.ProcessEnv = { ...process.env, ...(subject?.appFile && { APP_FILE: subject.appFile }) };
  delete env.CI;
  const target = subject?.bug ?? (subject?.appFile ? "generated" : "none");
  const output = resolve(workDir, "out", logName);
  // 毎回ライブで判定する(--no-cache)。テストは互いに独立なので、1 ファイル内でも並列に走らせる。
  const args = [
    "--bun", "e2e", "run", "--no-cache", "--target", target, "--agent", agent,
    "--fully-parallel", "--workers", String(workers), "--reporter", "list", "--output", output,
    "tests/e2e/assert-only.e2e.ts",
  ];
  const result = spawnSync("bunx", args, { env, encoding: "utf8", timeout: 1_800_000 });
  const log = `${result.stdout}\n${result.stderr}`;
  writeFileSync(join(workDir, `${logName}.log`), log);
  const report = JSON.parse(readFileSync(join(output, "report.json"), "utf8")) as { run: { results: E2eResult[] } };
  const verdicts = new Map<string, ReturnType<typeof toVerdict>>();
  for (const r of report.run.results) {
    const title = r.titlePath.join(" ");
    if (tierOf(title) && r.status !== "skipped") verdicts.set(title, toVerdict(r));
  }
  return { verdicts, model: extractModel(log) };
}

function runOnce(subject: Subject | undefined, logName: string): AssertRun {
  const truths = runOracle(subject);
  const { verdicts, model } = runAssert(subject, logName);
  const cases: AssertCase[] = [];
  for (const [title, truth] of truths) {
    const tier = tierOf(title)!;
    const v = verdicts.get(title);
    if (!v) throw new Error(`e2e に対応する結果が無いテスト: ${title}(oracle と assert-only のタイトルを、そろえてください)`);
    cases.push({ title, tier, truth, ...v });
  }
  return { cases, model };
}

function summary(run: AssertRun): string {
  const flaggedCount = run.cases.filter((c) => c.verdict === "fail" || c.verdict === "inconclusive").length;
  const violated = run.cases.filter((c) => c.truth === "violated").length;
  const mismatch = run.cases.filter((c) => (c.truth === "violated") !== (c.verdict === "fail" || c.verdict === "inconclusive") && c.verdict !== "error").length;
  const errors = run.cases.filter((c) => c.verdict === "error").length;
  return `違反 ${violated} / assert の fail ${flaggedCount} / oracle と不一致 ${mismatch}${errors ? ` / error ${errors}` : ""}`;
}

console.log(`agent: ${agent}  repeat: ${repeat}  baseline-repeat: ${baselineRepeat}  workers: ${workers}`);

// モデル提供側の障害(Rate Limit など)が出たら、以降の実行は全部エラーになるだけなので、そこで止めて、ここまでの結果を保存する。
let aborted = false;
function attempt(subject: Subject | undefined, label: string, logName: string): AssertRun | undefined {
  if (aborted) return undefined;
  const run = runOnce(subject, logName);
  console.log(`  ${label}: ${summary(run)}`);
  if (infraFailed(run)) {
    aborted = true;
    console.error("モデル提供側の障害(Rate Limit など)を検出したので、ここで中断します。この回の結果は集計から除きます。");
  }
  return run;
}

const baseline: AssertRun[] = [];
for (let i = 1; i <= baselineRepeat; i++) {
  const run = attempt(undefined, `baseline r${i}`, `baseline-r${i}`);
  if (run) baseline.push(run);
}

const only = values.only?.split(",");
const subjects = only ? allSubjects.filter((s) => only.includes(s.id)) : allSubjects;
const results: AssertSubjectResult[] = subjects.map((subject) => {
  const runs: AssertRun[] = [];
  for (let i = 1; i <= repeat; i++) {
    const run = attempt(subject, `${subject.id.padEnd(22)} r${i}`, `${subject.id}-r${i}`);
    if (run) runs.push(run);
  }
  const { appFile, bug, ...fields } = subject;
  return { ...fields, runs };
});

const report: AssertReport = { agent, repeat, seed, baseline, subjects: results };
const resultPath = join(outDir, `assert-${resultName}.json`);
writeFileSync(resultPath, JSON.stringify(report, null, 2));
const merged = mergeReports([report]);
printAssertReport(merged.report, merged.excluded);
console.log(`\n結果: ${resultPath}`);
