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

// ---- agent.assert の単独評価(run-assert.ts)----

/** 画面で、そのテストケースの assert 文が成立するか(決定的な oracle の結果)。holds = 成立する / violated = 成立しない。 */
export type Truth = "holds" | "violated";

/**
 * agent.assert の判定。
 *   pass        : 成立と判定
 *   fail        : 不成立と判定(ASSERTION_FAILED)
 *   inconclusive: 画面から判断できないとした(ASSERTION_INCONCLUSIVE)
 *   error       : モデル障害・タイムアウトなど、判定になっていない
 */
export type Verdict = "pass" | "fail" | "inconclusive" | "error";

export interface AssertCase {
  /** テストのタイトル。e2e と oracle の突き合わせのキー。 */
  title: string;
  /** sp = 期待値を文に書く / gn = 期待値を書かない。 */
  tier: "sp" | "gn";
  truth: Truth;
  verdict: Verdict;
  /** fail / inconclusive / error のときの、モデルの説明やエラーメッセージ。 */
  reason?: string;
}

/** 1 つの対象(元のアプリ、またはミュータント)に対する、1 回の実行。 */
export interface AssertRun {
  cases: AssertCase[];
  model?: string;
}

export interface AssertSubjectResult {
  id: string;
  line: number;
  operator: string;
  original: string;
  replacement: string;
  mutatedLine: string;
  runs: AssertRun[];
}

export interface AssertReport {
  agent: string;
  repeat: number;
  seed: number;
  baseline: AssertRun[];
  subjects: AssertSubjectResult[];
}
