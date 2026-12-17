# e2e_mutation_test_sample

[e2e](https://e2e.com/)(AI テストフレームワーク)の `agent.act` / `agent.assert` を、ミューテーションテストで確かめる実験リポジトリです。同じシナリオを、Playwright(決定的)と e2e(自然言語の操作と判定)の 2 つの書き方で用意し、バグ(ミュータント)をどれだけ検出できるかを比べます。

## 確かめたいこと

1. `agent.assert` は、バグを見逃さないか。
2. バグが無いのに落ちる(誤検知)ことはないか。
3. 決定的な書き方(Playwright と、e2e の `expect`)と、同等の検出力を持つか。

## 構成

| パス | 内容 |
|---|---|
| `app/server.mjs` | テスト対象の注文アプリ「Bean Shop」。環境変数 `BUG` で、手書きのバグ 8 種類に切り替えられます。 |
| `tests/playwright/` | Playwright のテスト(ロケーターと `expect`)。`support.ts` は、ミューテーションの対象行を絞るための、カバレッジ保存用のフィクスチャです。 |
| `tests/e2e/` | e2e のテスト(`agent.act` で操作、`expect` と `agent.assert` で判定) |
| `tests/e2e/assert-only.e2e.ts` | `agent.assert` だけで判定する e2e のテスト(操作は決定的なコード。1 テスト = 1 assert、21 件) |
| `tests/oracle/` | 上の各 assert に対応する、決定的な正解(Playwright)。`playwright.oracle.config.ts` で実行します。 |
| `scripts/mutation/` | ミューテーションテストの実装(ミュータントの生成、実行、結果の比較、`agent.assert` 単独の評価) |
| `e2e.config.ts` | e2e の設定。実行役の agent として、Codex と Jev(TypeSafe の決定モデル)を登録しています。 |
| `playwright.config.ts` | Playwright の設定 |
| `blog/e2e-mutation-test.md` | 実験の詳細(アプリの仕様、技術スタック、方法、結果、学んだこと、限界) |

## 準備

必要なもの: [Bun](https://bun.sh/) 1.4.3 以上。

```bash
bun install
bunx playwright install chromium     # Playwright 用のブラウザ(未導入の場合)
```

e2e のテストで `agent.act` / `agent.assert` を動かすには、実行役の agent を、どちらか(または両方)用意します。Playwright のテストには不要です。

| agent | 準備 |
|---|---|
| `codex`(省略時) | Codex CLI にログインします(`codex login`)。ChatGPT のサブスクを使い、API キーは不要です。 |
| `jev` | `.env` に `TYPESAFE_AI_API_KEY` を設定します(下記)。 |

```bash
cp .env.example .env
chmod 600 .env
# .env を開いて、TYPESAFE_AI_API_KEY=... を設定する(Jev を使う場合のみ)
```

`.env` は `.gitignore` で除外されています(コミットされません)。Bun が実行時に自動で読み込みます。スクリプトが設定する変数(`APP_FILE`、`MUTANT_BUG` など)は、`.env` に書かないでください。

## テストの実行

```bash
# Playwright
bun run test:playwright

# e2e(バグ無しのアプリ。Codex)
env -u CI bunx --bun e2e run --target none tests/e2e/cart.e2e.ts

# e2e(Jev)
env -u CI bunx --bun e2e run --agent jev --target none tests/e2e/cart.e2e.ts
```

シェルに `CI=true` が設定されていると、e2e のリプレイキャッシュが読み取り専用になり、`agent.act` の記録が作られません。`env -u CI` は、それを外すためです。

## ミューテーションテスト

実装コードにバグを機械的に埋め込み、テストが検出できるかを数えます。

```bash
# 1. テスト済みの行(カバレッジ)を集める
bun run mutation:coverage

# 2. ミュータントを生成する(変更行 ∩ テスト済みの行、AST で除外、1 行 1 つ)
bun run mutation:generate --lines 77-104 --seed 1

# 3. 実行する
bun scripts/mutation/run.ts                                         # Playwright
bun scripts/mutation/run.ts --runner e2e --agent jev --repeat 3     # e2e + Jev(--agent codex で Codex)
bun scripts/mutation/run.ts --bugs --repeat 3                       # 手書きの 8 バグ(Playwright)
bun scripts/mutation/run.ts --runner e2e --agent jev --bugs         # 手書きの 8 バグ(e2e)

# 4. 結果を並べる(.mutation/result-<名前>.json)
bun scripts/mutation/compare.ts --left playwright --right e2e-jev
```

### `agent.assert` だけの検出力を測る

`cart.e2e.ts` では `expect` や `agent.act` が先に落ちるので、`agent.assert` の検出力を分けて測れません。`run-assert.ts` は、操作を決定的なコードにして判定を `agent.assert` だけにした `assert-only.e2e.ts` を、oracle(決定的な正解)とテストケースごとに突き合わせます。

```bash
# 動作確認(元のアプリ + ミュータント 1 個。Codex で約 3〜4 分)
bun scripts/mutation/run-assert.ts --only L103-LCR --baseline-repeat 1

# 自動生成の 9 個(元のアプリ 3 回、各ミュータント 2 回)
bun scripts/mutation/run-assert.ts --agent codex --repeat 2 --baseline-repeat 3

# 手書きの 8 バグ
bun scripts/mutation/run-assert.ts --agent codex --bugs --repeat 2 --baseline-repeat 1

# Jev で比べる(--workers は並列数。Codex は 4 前後、Rate Limit に注意)
bun scripts/mutation/run-assert.ts --agent jev --repeat 3 --baseline-repeat 3 --workers 8
bun scripts/mutation/run-assert.ts --agent jev --bugs --repeat 3 --baseline-repeat 1 --workers 8

# 一部だけやり直して、別名で保存する(--baseline-repeat 0 は、元のアプリの実行を省く)
bun scripts/mutation/run-assert.ts --only L103-LCR --repeat 2 --baseline-repeat 0 --name rerun-L103

# 保存済みの結果を、もう一度集計して表示する(複数のファイルは、足し合わせる)
bun scripts/mutation/assert-report.ts .mutation/assert-codex.json .mutation/assert-rerun-L103.json
```

Codex の利用上限(`MODEL_PROVIDER_FAILED`)に当たると、以降の実行は全部エラーになるので、`run-assert.ts` はそこで中断して、それまでの結果を保存します。障害を含む回は、集計から除かれます。

結果は `.mutation/assert-<agent>.json`(`--bugs` のときは `.mutation/bugs/`)、ログは `.mutation/assert/<agent>/` に保存されます。

結果とログは `.mutation/` に保存されます(`.gitignore` で除外)。e2e の実行は、毎回ライブでモデルを呼ぶので、Codex では時間がかかり、Rate Limit に注意が必要です。

## 結果の概要

自動生成のミュータント 9 個(seed 1、`--lines 77-104`)での検出数です。

| 実行 | 検出 |
|---|---|
| Playwright | 9/9 |
| e2e + Codex | 9/9 |
| e2e + Jev(1 回) | 9/9(誤検知 0/1。落ちた原因は `expect` 7、`act` 2、`assert` 0) |

1 回の実行の結果で、`agent.assert` の検出力そのものは、まだ測れていません。方法、結果の詳細、学んだこと、限界は、[`blog/e2e-mutation-test.md`](blog/e2e-mutation-test.md) にまとめています。
