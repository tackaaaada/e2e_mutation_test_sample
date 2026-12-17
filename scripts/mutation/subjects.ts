// 実行対象(ミュータント)の読み込み。run.ts と run-assert.ts で共有する。
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { MUTANTS } from "../../e2e.config.ts";
import type { Manifest } from "./generate.ts";

/** 実行対象。appFile(生成したサーバー)か bug(手書きバグの名前)のどちらか。どちらも無ければ元のアプリ。 */
export interface Subject {
  id: string;
  line: number;
  operator: string;
  original: string;
  replacement: string;
  mutatedLine: string;
  appFile?: string;
  bug?: string;
}

export function loadSubjects(opts: { bugs: boolean; manifest: string }): { seed: number; outDir: string; subjects: Subject[] } {
  if (opts.bugs) {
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
  const manifestPath = resolve(opts.manifest);
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
  const subjects = manifest.mutants.map((m) => ({ ...m, appFile: m.file }));
  return { seed: manifest.seed, outDir: dirname(manifestPath), subjects };
}
