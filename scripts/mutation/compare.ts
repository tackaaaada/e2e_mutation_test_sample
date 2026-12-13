// 2 つの実行結果を、ミュータントごとに並べる(Playwright と e2e、または e2e の agent 同士など)。
// 使い方: bun scripts/mutation/compare.ts [--dir .mutation] [--left playwright] [--right e2e]
//   --left / --right は result-<名前>.json の名前(run.ts の出力): playwright, e2e, e2e-codex, e2e-jev など。
// 前提: 同じ --dir に、両方の結果が出力済み。
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { MutantResult, RunReport } from "./results.ts";

const { values } = parseArgs({
  options: {
    dir: { type: "string", default: ".mutation" },
    left: { type: "string", default: "playwright" },
    right: { type: "string", default: "e2e" },
  },
});
const loadReport = (name: string) =>
  JSON.parse(readFileSync(join(resolve(values.dir!), `result-${name}.json`), "utf8")) as RunReport;
const left = loadReport(values.left!);
const right = loadReport(values.right!);

if (left.seed !== right.seed) throw new Error(`seed が違います(${values.left} ${left.seed} / ${values.right} ${right.seed})`);

const describeReport = (name: string, report: RunReport) =>
  `${name}: agent ${report.agent ?? "-"}, model ${report.models.join(", ") || "-"}, ×${report.repeat}`;

const rate = (m: MutantResult | undefined): string => {
  if (!m) return "-";
  return `${m.runs.filter((r) => r.status === "killed").length}/${m.runs.length}`;
};
const killers = (m: MutantResult | undefined): string => {
  const counts = new Map<string, number>();
  for (const r of m?.runs ?? []) if (r.killedBy) counts.set(r.killedBy, (counts.get(r.killedBy) ?? 0) + 1);
  return [...counts].map(([by, n]) => `${by}×${n}`).join(", ");
};

console.log(`seed ${left.seed}`);
console.log(describeReport("左", left));
console.log(describeReport("右", right));
console.log("\n" + "id".padEnd(23) + "左".padEnd(8) + "右".padEnd(8) + "右の落ちた原因".padEnd(26) + "判定");
for (const l of left.mutants) {
  const r = right.mutants.find((m) => m.id === l.id);
  const leftKilled = l.runs.every((o) => o.status === "killed");
  const rightKilled = r?.runs.every((o) => o.status === "killed");
  const verdict = !r
    ? "右が未実行"
    : leftKilled && rightKilled
      ? "同等"
      : leftKilled
        ? "右が劣る"
        : rightKilled
          ? "右が優れる"
          : "両方見逃し(同値の可能性)";
  console.log(`${l.id.padEnd(23)}${rate(l).padEnd(8)}${rate(r).padEnd(8)}${killers(r).padEnd(26)}${verdict}`);
}
const falsePositives = right.baseline.filter((o) => o.status === "killed").length;
console.log(`\n右の誤検知(バグ無しで落ちた回): ${falsePositives}/${right.baseline.length}`);
