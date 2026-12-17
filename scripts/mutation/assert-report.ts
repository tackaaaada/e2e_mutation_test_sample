// run-assert.ts の結果(AssertReport)を集計して表示する。
// 単独実行: bun scripts/mutation/assert-report.ts .mutation/assert-codex.json [別の結果.json ...]
//   複数のファイルは、対象の id ごとに、実行(runs)を足し合わせて集計する(一部だけやり直した結果の統合用)。
// モデル提供側の障害(MODEL_PROVIDER_FAILED。Rate Limit など)を含む実行は、判定ではないので、集計から除く。
import { readFileSync } from "node:fs";
import type { AssertCase, AssertReport, AssertRun } from "./results.ts";

interface Confusion {
  /** assert 文が成立しない(バグの影響を受ける)画面で、fail と判定(検出) */
  tp: number;
  /** assert 文が成立しない画面で、pass と判定(見逃し) */
  fn: number;
  /** assert 文が成立する画面で、fail と判定(誤検知) */
  fp: number;
  /** assert 文が成立する画面で、pass と判定 */
  tn: number;
  /** 判定にならなかった(inconclusive / error)。 */
  undecided: number;
}

const flagged = (c: AssertCase) => c.verdict === "fail" || c.verdict === "inconclusive";
const decided = (c: AssertCase) => c.verdict !== "error";

function confusion(cases: readonly AssertCase[]): Confusion {
  const r: Confusion = { tp: 0, fn: 0, fp: 0, tn: 0, undecided: 0 };
  for (const c of cases) {
    if (!decided(c)) r.undecided++;
    else if (c.truth === "violated") flagged(c) ? r.tp++ : r.fn++;
    else flagged(c) ? r.fp++ : r.tn++;
  }
  return r;
}

const pct = (n: number, d: number) => (d === 0 ? "-" : `${((n / d) * 100).toFixed(0)}% (${n}/${d})`);

function row(label: string, cases: readonly AssertCase[]): string {
  const c = confusion(cases);
  const inconclusive = cases.filter((x) => x.verdict === "inconclusive").length;
  return [
    label.padEnd(10),
    `検出率 ${pct(c.tp, c.tp + c.fn)}`.padEnd(24),
    `見逃し ${c.fn}`.padEnd(10),
    `誤検知率 ${pct(c.fp, c.fp + c.tn)}`.padEnd(26),
    `inconclusive ${inconclusive}  error ${c.undecided}`,
  ].join("  ");
}

const baselineCases = (runs: readonly AssertRun[]) => runs.flatMap((r) => r.cases);

export const infraFailed = (run: AssertRun) => run.cases.some((c) => c.verdict === "error" && c.reason?.startsWith("MODEL_PROVIDER_FAILED"));

/** 複数の結果を足し合わせ、モデル障害を含む実行を除く。 */
export function mergeReports(reports: readonly AssertReport[]): { report: AssertReport; excluded: string[] } {
  const excluded: string[] = [];
  const keep = (label: string, runs: AssertRun[]) =>
    runs.filter((r) => {
      if (!infraFailed(r)) return true;
      excluded.push(label);
      return false;
    });
  const subjects = new Map<string, AssertReport["subjects"][number]>();
  for (const s of reports.flatMap((r) => r.subjects)) {
    const runs = keep(s.id, s.runs);
    const prev = subjects.get(s.id);
    subjects.set(s.id, { ...s, runs: [...(prev?.runs ?? []), ...runs] });
  }
  const first = reports[0]!;
  const baseline = keep("baseline", reports.flatMap((r) => r.baseline));
  const merged = [...subjects.values()].filter((s) => s.runs.length > 0);
  return { report: { ...first, repeat: Math.max(...reports.map((r) => r.repeat)), baseline, subjects: merged }, excluded };
}

export function printAssertReport(report: AssertReport, excluded: readonly string[] = []): void {
  const mutantCases = report.subjects.flatMap((s) => s.runs.flatMap((r) => r.cases));
  const all = [...baselineCases(report.baseline), ...mutantCases];

  console.log(`\n=== agent.assert の信頼性 (agent: ${report.agent}, repeat: ${report.repeat}) ===`);
  if (excluded.length > 0) console.log(`(モデル障害を含む実行を ${excluded.length} 回、集計から除きました: ${excluded.join(", ")})`);
  console.log("\n[テストケースごとの判定を、oracle(決定的な正解)と比べた結果]");
  console.log(row("全体", all));
  for (const tier of ["sp", "gn"] as const) console.log(row(tier, all.filter((c) => c.tier === tier)));
  console.log("  検出率  = assert 文が成立しない画面を、assert が fail にした割合");
  console.log("  誤検知率 = assert 文が成立する画面を、assert が fail にした割合(元のアプリも含む)");

  console.log("\n[元のアプリ(バグ無し)の誤検知]");
  const baseFp = baselineCases(report.baseline).filter(flagged);
  console.log(`  ${baseFp.length} / ${baselineCases(report.baseline).length} 回の assert が fail`);
  for (const c of baseFp) console.log(`  - ${c.title}: ${c.reason ?? ""}`);

  console.log("\n[ミュータントごとの検出(1 つでも assert が fail なら killed)]");
  for (const s of report.subjects) {
    const perRun = s.runs.map((r) => {
      const violated = r.cases.filter((c) => c.truth === "violated");
      const caught = violated.filter(flagged).length;
      return { violated: violated.length, caught, killed: r.cases.some(flagged) };
    });
    const killed = perRun.filter((r) => r.killed).length;
    const detail = perRun.map((r) => `${r.caught}/${r.violated}`).join(" ");
    console.log(`  ${s.id.padEnd(22)} killed ${killed}/${s.runs.length}   成立しないテストケースのうち検出: ${detail}   ${s.original} → ${s.replacement}`);
  }

  console.log("\n[見逃し(assert 文が成立しないのに pass)]");
  const misses = report.subjects.flatMap((s) => s.runs.flatMap((r) => r.cases.filter((c) => c.truth === "violated" && c.verdict === "pass").map((c) => `${s.id}  ${c.title}`)));
  const missCount = new Map<string, number>();
  for (const m of misses) missCount.set(m, (missCount.get(m) ?? 0) + 1);
  if (missCount.size === 0) console.log("  なし");
  for (const [m, n] of missCount) console.log(`  ${n}回  ${m}`);

  console.log("\n[誤検知(assert 文が成立するのに fail/inconclusive)]");
  const falseAlarms = report.subjects.flatMap((s) => s.runs.flatMap((r) => r.cases.filter((c) => c.truth === "holds" && flagged(c)).map((c) => `${s.id}  ${c.title}\n      ${c.reason ?? ""}`)));
  if (falseAlarms.length === 0) console.log("  なし");
  for (const f of falseAlarms) console.log(`  ${f}`);
}

if (import.meta.main) {
  const paths = process.argv.slice(2);
  if (paths.length === 0) throw new Error("使い方: bun scripts/mutation/assert-report.ts <result.json> [...]");
  const { report, excluded } = mergeReports(paths.map((p) => JSON.parse(readFileSync(p, "utf8")) as AssertReport));
  printAssertReport(report, excluded);
}
