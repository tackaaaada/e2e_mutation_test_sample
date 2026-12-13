// app/server.mjs は HTML をテンプレートリテラルで持ち、その中の <script>...</script> が業務ロジックを含む。
// そのブロックを切り出し、ファイル全体のオフセット/行番号と相互に対応づける。
export interface ScriptBlock {
  /** ファイル全体での <script> 直後のオフセット。 */
  start: number;
  text: string;
  /** script の 0 行目(= <script> タグと同じ行)が、ファイルの何行目か(1 始まり)。 */
  firstLine: number;
}

/** オフセットが属する行番号(1 始まり)。 */
export function lineAt(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

export function locateScript(file: string): ScriptBlock {
  const open = file.indexOf("<script>");
  const close = file.indexOf("</script>");
  if (open < 0 || close < open || file.indexOf("<script>", open + 1) >= 0) {
    throw new Error("<script> ブロックがちょうど 1 つ見つかりません");
  }
  const start = open + "<script>".length;
  const text = file.slice(start, close);
  // テンプレートリテラル内の生テキストと、配信される(解釈後の)テキストでオフセットがずれる要因を禁止する。
  if (/[\\`]/.test(text)) {
    throw new Error("<script> ブロックに \\ または ` があり、オフセットの対応を保証できません");
  }
  return { start, text, firstLine: lineAt(file, start) };
}

/** `${...}` の差し込みを、同じ長さの有効な JS(`null` + 空白)に置き換える。オフセットは変わらない。 */
export function maskInterpolations(text: string): string {
  return text.replace(/\$\{[^}]*\}/g, (match) => {
    if (match.length < 4) throw new Error(`差し込みが短すぎてマスクできません: ${match}`);
    return "null".padEnd(match.length, " ");
  });
}
