// 1 回の実行結果と、ミュータントごとの集計に使う型。
export type Status = "killed" | "survived" | "error";

/**
 * 何で落ちたか(e2e のみ)。
 *   expect             : 決定的な locator + expect
 *   assert             : agent.assert が不成立と判定した(= 今回の評価対象)
 *   assert-inconclusive: agent.assert が「画面から判断できない」とした
 *   act                : agent.act が自分でゴール未達成と判断して失敗した(assert の検出力ではない)
 *   other              : 上のどれにも分類できない
 */
export type KilledBy = "expect" | "assert" | "assert-inconclusive" | "act" | "other";

export interface Outcome {
  status: Status;
  killedBy?: KilledBy;
  /** 実行に使われたモデル(e2e のサマリーの `AI` 行から取る)。 */
  model?: string;
}

export interface MutantResult {
  id: string;
  line: number;
  operator: string;
  original: string;
  replacement: string;
  mutatedLine: string;
  runs: Outcome[];
}

export interface RunReport {
  runner: string;
  /** e2e の `--agent`。指定しなければ null(e2e の default エージェント)。Playwright も null。 */
  agent: string | null;
  /** 実行に使われたモデルの一覧(agent の取り違えや、途中でのモデル切り替えに気づくため)。 */
  models: string[];
  repeat: number;
  seed: number;
  /** 元のアプリ(バグ無し)での実行結果。killed があれば、誤検知。 */
  baseline: Outcome[];
  mutants: MutantResult[];
}
