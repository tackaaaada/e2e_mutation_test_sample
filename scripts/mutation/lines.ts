// 「変更された行」を求める。--lines の手動指定か、git diff(--base)のどちらか。
import { spawnSync } from "node:child_process";

/** "77-89,95" → {77..89, 95} */
export function parseLineSpec(spec: string): Set<number> {
  const lines = new Set<number>();
  for (const part of spec.split(",")) {
    const match = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
    if (!match) throw new Error(`行指定が不正です: "${part}"(例: 77-89,95)`);
    const from = Number(match[1]);
    const to = Number(match[2] ?? match[1]);
    for (let n = from; n <= to; n++) lines.add(n);
  }
  return lines;
}

/** `git diff -U0 <base> -- <file>` の hunk から、変更後の行番号を取る。 */
export function changedLinesFromGit(file: string, base: string): Set<number> {
  const result = spawnSync("git", ["diff", "-U0", base, "--", file], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git diff に失敗しました: ${result.stderr.trim()}`);
  const lines = new Set<number>();
  for (const match of result.stdout.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const first = Number(match[1]);
    const count = match[2] === undefined ? 1 : Number(match[2]);
    for (let n = first; n < first + count; n++) lines.add(n);
  }
  return lines;
}

export const intersect = (a: ReadonlySet<number>, b: ReadonlySet<number>): Set<number> =>
  new Set([...a].filter((n) => b.has(n)));
