// 「テスト済みの行」を求める。Playwright が保存した V8 のカバレッジ(ブラウザで実行された JS の範囲)を、
// script ブロックの行に変換する。複数テストの結果は和集合(どれか 1 つのテストが通った行はテスト済み)。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface CoverageRange {
  startOffset: number;
  endOffset: number;
  count: number;
}
export interface CoverageEntry {
  url: string;
  source: string;
  functions: { ranges: CoverageRange[] }[];
}

export function readCoverage(dir: string): CoverageEntry[] {
  const files = readdirSync(dir).filter((name) => name.endsWith(".json"));
  if (files.length === 0) throw new Error(`${dir} にカバレッジがありません(bun run mutation:coverage を先に実行)`);
  return files.flatMap((name) => JSON.parse(readFileSync(join(dir, name), "utf8")) as CoverageEntry[]);
}

/** 1 つのスクリプトについて、文字ごとの実行回数。外側の範囲 → 内側の範囲の順に上書きする。 */
function countsPerChar(entry: CoverageEntry): number[] {
  const counts = new Array<number>(entry.source.length).fill(0);
  const ranges = entry.functions
    .flatMap((fn) => fn.ranges)
    .sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  for (const { startOffset, endOffset, count } of ranges) counts.fill(count, startOffset, endOffset);
  return counts;
}

/**
 * @param scriptText ファイル側の script ブロック(行数の検証用)
 * @param firstLine  script の 0 行目がファイルの何行目か
 * @returns 実行された行(ファイルの行番号)。行の最初の非空白文字が実行された行を「テスト済み」とする。
 */
export function coveredLines(entries: readonly CoverageEntry[], scriptText: string, firstLine: number): Set<number> {
  const lineCount = scriptText.split("\n").length;
  const covered = new Set<number>();
  for (const entry of entries) {
    // 配信された script は `${BUG}` が値に置き換わるだけで、行数はファイル側と一致する。
    if (entry.source.split("\n").length !== lineCount) continue;
    const counts = countsPerChar(entry);
    let offset = 0;
    entry.source.split("\n").forEach((line, index) => {
      const firstChar = line.search(/\S/);
      if (firstChar >= 0 && counts[offset + firstChar] > 0) covered.add(firstLine + index);
      offset += line.length + 1;
    });
  }
  if (covered.size === 0) throw new Error("script ブロックに対応するカバレッジが見つかりません");
  return covered;
}
