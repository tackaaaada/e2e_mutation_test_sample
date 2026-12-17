// e2e の終了コードと出力から、「何で落ちたか」を分類する。
// agent.assert の信頼性を測るには、act の自己失敗や、先に落ちた expect と区別する必要がある。
import type { Outcome } from "./results.ts";

// モデル側の障害(レート制限など)は、テストの判定ではないので error 扱いにする。
const INFRA_ERROR = /MODEL_PROVIDER_FAILED|MODEL_UNAVAILABLE|rate.?limit|usage limit/i;

export function classifyE2e(exitCode: number | null, log: string): Outcome {
  if (exitCode === 0) return { status: "survived" };
  // 1: テスト失敗 / 2: 起動・設定エラー
  if (exitCode !== 1 || INFRA_ERROR.test(log)) return { status: "error" };
  if (/agent\.act "[^\n]*(failed|blocked)\s*$/m.test(log)) return { status: "killed", killedBy: "act" };
  if (/agent\.assert "[^\n]*failed\s*$/m.test(log)) {
    const inconclusive = log.includes("ASSERTION_INCONCLUSIVE");
    return { status: "killed", killedBy: inconclusive ? "assert-inconclusive" : "assert" };
  }
  if (/^expected:/m.test(log)) return { status: "killed", killedBy: "expect" };
  return { status: "killed", killedBy: "other" };
}

/** e2e のサマリー行 `AI  9.3k tokens · 4 model calls · <model>` から、モデル名を取る。 */
export function extractModel(log: string): string | undefined {
  return /^\s*AI\s+.*·\s*(\S+)\s*$/m.exec(log)?.[1];
}
