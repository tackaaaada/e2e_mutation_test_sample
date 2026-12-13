// ミューテーション演算子(5 種類)。どれも「1 箇所を別の振る舞いに置き換える」純粋な定義だけを持つ。
//   AOR: 算術演算子の置換        (+ ↔ -, * ↔ /)
//   ROR: 関係演算子の置換        (>= ↔ >, === ↔ !== など。境界値と等値判定)
//   LCR: 論理演算子の置換        (&& ↔ ||)
//   CRP: 数値定数の置換          (0 → 1, n → n + 1)
//   NEG: if / 三項演算子の条件の否定
export type OperatorId = "AOR" | "ROR" | "LCR" | "CRP" | "NEG";

export const AOR_SWAP: Readonly<Record<string, string>> = { "+": "-", "-": "+", "*": "/", "/": "*" };
export const AOR_ASSIGN_SWAP: Readonly<Record<string, string>> = { "+=": "-=", "-=": "+=", "*=": "/=", "/=": "*=" };
export const ROR_SWAP: Readonly<Record<string, string>> = {
  "===": "!==",
  "!==": "===",
  "==": "!=",
  "!=": "==",
  ">": ">=",
  ">=": ">",
  "<": "<=",
  "<=": "<",
};
export const LCR_SWAP: Readonly<Record<string, string>> = { "&&": "||", "||": "&&" };

export function mutateConstant(value: number): number {
  return value === 0 ? 1 : value + 1;
}
