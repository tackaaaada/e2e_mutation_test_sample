# e2e の `agent.assert` を、ミューテーションテストで確かめる

e2e(AI テストフレームワーク)の `agent.assert` は、画面の状態を自然言語で判定します。非決定的なので、LLM-as-a-judge を簡易的にテストへ組み込む手段として使えます。この資料は、その信頼性をミューテーションテストで確かめた実験の概要です。

## 1. 目的

確かめたい問いは 3 つです。

1. `agent.assert` は、バグ(ミュータント)を見逃さないか。
2. バグが無いのに落ちる(誤検知)ことはないか。
3. 決定的な書き方(Playwright と、e2e の `expect`)と、同等の検出力を持つか。

出発点の前提は、「Playwright と e2e のテストを、同等の検出力にそろえたうえで、差が出るかを見る」です。

## 2. 用意したアプリ

「Bean Shop」という、コーヒー豆を注文する小さな Web アプリです(`app/server.mjs`。Node の HTTP サーバー 1 本、素の HTML と JS)。

| 項目 | 内容 |
|---|---|
| 商品 | Ethiopia ¥1,200、Colombia ¥1,000、Kenya ¥1,500 |
| カート | 商品の追加ボタンで数量が増え、行が `Ethiopia × 2 = ¥2,400` の形で表示されます。 |
| クーポン | なし、`WELCOME10`(10% 引き、端数切り捨て)、`FREESHIP`(送料無料) |
| 送料 | 小計が ¥3,000 未満なら ¥500、それ以上、または `FREESHIP` なら ¥0 |
| 合計 | 小計 − 割引 + 送料 |
| 注文 | 規約への同意とカートが空でないとき、注文ボタンが有効になります。押すと「Order confirmed #1001. Total: …」と、品目の明細が表示されます。 |
| テスト用の目印 | `data-testid`(`subtotal` / `discount` / `shipping` / `total`)、`role="status"`(注文結果)、`role="alert"`(エラー)など |

画面の期待値の例(Ethiopia 2 個 + WELCOME10): 小計 ¥2,400、割引 -¥240、送料 ¥500、合計 ¥2,660。

### 手書きのバグ(8 種類)

環境変数 `BUG` で切り替えます。1 バグ = 1 ターゲット = 1 ポート(4100〜4108)です。

| バグ | 内容 |
|---|---|
| `total_double_discount` | 合計だけ、割引を 2 回引く |
| `coupon_ignored` | クーポンを選んでも割引が 0 |
| `shipping_hidden` | 送料の表示が ¥0(合計には含まれる) |
| `qty_label` | カートの行の数量が常に 1 と表示される |
| `silent_failure` | 注文ボタンを押しても何も起きない |
| `wrong_item` | 注文結果の品目が別の商品になる |
| `cancelled_copy` | 注文結果が `Order cancelled` になる |
| `contradiction` | 「確定」と「Payment failed」が同時に出る |

## 3. 技術スタック

| 領域 | 使ったもの(バージョン) |
|---|---|
| ランタイム | Bun 1.4.5(Node 26.13.0 も併用) |
| テストフレームワーク① | e2e 0.26.1(`@e2e-dev/core` 0.26.1、Web エンジン `@e2e-dev/web` 0.17.2。内部は Playwright でブラウザを操作) |
| テストフレームワーク② | Playwright Test 1.65.1(Chromium) |
| `agent.act` / `agent.assert` の実行役 | **Codex**: `@e2e-dev/acp` 0.1.5 + `@agentclientprotocol/codex-acp` 2.13.0(ChatGPT サブスクの `codex login` を使用)<br>**Jev**: TypeSafe の決定モデル。`@e2e-dev/decision` 0.3.4 + `@ai-sdk/typesafe-ai` 3.0.47(`jev-1.14.0`)。API キーが必要 |
| AST 解析 | oxc-parser 0.162.0 |
| 言語・型 | TypeScript 7.0.2 |

`e2e.config.ts` に 2 つの executor を、`agents`(`default` / `codex` / `jev`)として登録し、実行時に `--agent` で切り替えます。

## 4. テストの構成

同じシナリオを、2 つの書き方で用意しました。

| | Playwright | e2e |
|---|---|---|
| ファイル | `tests/playwright/cart.spec.ts` | `tests/e2e/cart.e2e.ts` |
| 操作 | ロケーター(`click`、`selectOption`、`check`) | `agent.act("…")`(自然言語のゴール) |
| 金額の確認 | `expect(…).toHaveText(…)` | 同じ(決定的) |
| 注文結果・明細・エラーの確認 | `expect`(文字列の一致、`toBeEmpty`) | `agent.assert("…")`(1 文 1 基準、無条件) |

シナリオは 3 つです。

1. Ethiopia を 1 個カートに入れる。
2. WELCOME10 を使う(割引 -¥120、合計 ¥1,580)。
3. 2 個注文する(カートの行、注文ボタンが規約への同意前は無効なこと、金額、注文結果の確認)。

e2e の 3 つ目のシナリオの `agent.assert` は、次の 4 つです。

- 確定の表示がある
- 注文結果の合計が、カートの合計と同じ
- 注文結果の明細が、カートの明細と同じ
- 失敗やエラーの表示がない

`agent.act` は、成功して後続の検証が通ると、操作が記録されます。次回の実行は、モデルを呼ばずに再生されます。`agent.assert` は記録されず、毎回モデルを呼びます。

## 5. ミューテーションテストの方法

### 5.1 2 段階の実験

| 段階 | 内容 |
|---|---|
| 手書きの 8 バグ | 上の `BUG` の 8 種類に対して、テストを実行します。 |
| AST で自動生成したミュータント | `scripts/mutation/`(TypeScript)で、実装コードに機械的にバグを埋め込みます。 |

### 5.2 埋め込み方法(3 つの絞り込み)

| 方法 | 実装 |
|---|---|
| 変更された行 ∩ テスト済みの行 | 変更行は `--lines` か `git diff -U0`(`--base`)で取ります。テスト済みの行は、Playwright が保存した V8 カバレッジ(ブラウザで実行された JS の範囲)から出します。 |
| AST を辿り、書き換えない箇所を避ける | oxc-parser で AST を作り、バグ注入の足場(`BUG` を参照する箇所)、文字列連結の `+`、配列の添字の定数を除外します。 |
| 1 行につき最大 1 つ | 5 つの演算子から 1 つをランダムに選び、その演算子の候補から 1 箇所を選びます。乱数は `--seed` で再現できます。 |

5 つの演算子は次のとおりです。

| 演算子 | 内容 |
|---|---|
| AOR | 算術演算子の置換(`+` ↔ `-`、`*` ↔ `/`) |
| ROR | 関係演算子の置換(`===` ↔ `!==`、`>=` ↔ `>` など) |
| LCR | 論理演算子の置換(`&&` ↔ `\|\|`) |
| CRP | 数値定数の置換(0 → 1、n → n + 1) |
| NEG | if / 三項演算子の条件の否定 |

### 5.3 実行の仕組み

- 生成したミュータントごとにサーバーのファイルを差し替えて、テストを実行します。
- 結果を、検出(killed)、見逃し(survived)、エラー(モデル障害など)に分類します。
- `--repeat N` で、バグ無しのアプリと各ミュータントを N 回実行し、誤検知と揺れを見ます。
- e2e の実行では、「何で落ちたか」(`expect` / `assert` / `assert-inconclusive` / `act` / `other`)を、出力から分類します。
- 結果の JSON に、agent 名と、実際に使われたモデル名を記録します。
- `compare.ts` で、2 つの結果(Playwright と e2e、または e2e の agent 同士)を、ミュータントごとに並べます。

| ファイル(`scripts/mutation/`) | 役割 |
|---|---|
| `operators.ts` | 5 つの演算子の定義 |
| `source.ts` | `<script>` ブロックの切り出しと、行番号の対応 |
| `ast.ts` | AST の走査、候補の収集、除外ルール |
| `lines.ts` / `coverage.ts` | 変更行の取得 / カバレッジから「テスト済みの行」を出す |
| `generate.ts` | ミュータントの生成(1 行 1 つ) |
| `run.ts` | 実行、`--repeat`、`--agent`、`--bugs`、結果の記録 |
| `classify.ts` | e2e の出力から、落ちた原因を分類 |
| `compare.ts` | 2 つの結果を並べて比較 |

## 6. 結果

### 手書き 8 バグ × e2e(Codex、3 シナリオ)

8/8 検出、誤検知 0 でした。ただし、`cancelled_copy`・`silent_failure`・`wrong_item` の 3 件は、`agent.act` 自身が「ゴール未達成」と判断して失敗したもので、書いた `agent.assert` が検出したのではありません。

### 自動生成 9 個(seed 1、`--lines 77-104`)

| 実行 | 検出 |
|---|---|
| Playwright(最初の 2 シナリオ) | 5/9(56%) |
| Playwright(3 つ目を追加: 金額、結果、明細、エラーなし) | 5/9(56%) |
| Playwright(カートの行と `Order confirmed` を追加) | 8/9(89%) |
| Playwright(注文ボタンの無効状態を追加) | 9/9(100%) |
| e2e + Codex(最初) | 7/9(78%) |
| e2e + Codex(同じ確認を足したあと) | 9/9(100%) |
| e2e + Jev(1 回) | 9/9(100%)、バグ無しでの誤検知 0/1 |

見逃していた 4 つは、カートの行の表示(L94、L96、L98)と、注文ボタンの活性条件(L103)でした。どれも、テストに確認が無かったことが原因です。

### e2e + Jev の、落ちた原因の内訳(9 回)

| 原因 | 件数 | 該当 |
|---|---|---|
| `expect`(決定的) | 7 | L78、L79、L83、L84、L96、L98、L103 |
| `act`(`agent.act` が失敗) | 2 | L81、L94 |
| `assert`(`agent.assert`) | 0 | なし |

`act` の失敗は、操作後の画面を Jev 自身が見て、`The screen contradicts the done claim.`(画面が完了の主張と矛盾している)や、確信度付きの `The screen shows the step failed (p=0.500, confidence 0.250)` と判断して落ちたものです。

### 速さ

| 実行 | 時間 |
|---|---|
| Playwright | テスト 3 件で約 0.7 秒(ミュータント 1 個あたり、サーバー起動を含めて約 4〜5 秒) |
| e2e + Jev | バグ無しで 3 シナリオ 約 7.6 秒、ミュータント 1 個で約 5 秒 |
| e2e + Codex | ミュータント 1 個あたり約 1.5〜2 分(9 個の全体で約 14 分) |

## 7. 学んだこと

1. **見逃しの主な原因は、テストの穴でした。** 確認の手段(`expect` か `agent.assert` か)ではなく、確認する範囲(カートの行、注文結果、注文ボタンの状態)が足りないことが、見逃しにつながっていました。
2. **検出の理由を見ないと、検出力を読み違えます。** `agent.act` が自分で失敗を判断して落ちることがあります。`killedBy` で分類して初めて、`agent.assert` の貢献が分かります。
3. **`agent.assert` の書き方。** 1 文に 1 つの基準にする、条件付きの文(「〜のとき」)は避ける(確定が出ないバグを素通りする)、算術は任せず `expect` に決まった値を書く、が効きました。
4. **決定的な `expect` と `agent.assert` の分担。** 値が決まっているものは `expect` で確実に確認し、整合性や未知の矛盾を拾う網として `agent.assert` を少数だけ使う形が合います。
5. **キャッシュの落とし穴。** シェルの環境変数 `CI=true` があると、e2e のキャッシュが `read-only` になり、記録が作られません。`env -u CI` を付けると、記録が書き込まれます。キャッシュは、テスト名、ファイルパス、指示文、agent ごとに分かれます。
6. **まだ測れていないこと。** 今のテストは、`expect` が `agent.assert` より先に走ります。`expect` や `act` で先に落ちると、`agent.assert` の行まで進みません。今回の実行では、`agent.assert` の検出力そのものは、測れていません。

## 8. 限界

- 自動生成の結果は、seed 1、対象は `calc` と `render`(77〜104 行)の 9 個です。Jev は 1 回の実行です。別の seed、`--repeat`、範囲の拡大は、これからです。
- 同値ミュータント(振る舞いが変わらない変更)は、自動で判定できません。
- 対象は、`<script>` ブロック(クライアント側のロジック)だけです。サーバー側のコードは、カバレッジに出ないため、対象外です。
- 「`agent.act` の失敗がモデルの自己判断である」という説明は、ログのメッセージからの解釈です。
- 時間は、この環境(Codex のサブスク、Jev の API)での実測で、1 回の値です。

## 9. 再現手順

```bash
bun install

# agent.act / agent.assert の実行役(どちらか、または両方)
codex login                         # Codex(サブスク)
cp .env.example .env                # Jev を使う場合は、.env に TYPESAFE_AI_API_KEY を設定する(Bun が自動で読み込む)
chmod 600 .env
```

```bash
# テストの実行
bun run test:playwright                                            # Playwright
env -u CI bunx --bun e2e run --target none tests/e2e/cart.e2e.ts   # e2e(Codex。--agent jev で Jev)

# ミューテーション(自動生成)
bun run mutation:coverage                                          # テスト済みの行(カバレッジ)を集める
bun run mutation:generate --lines 77-104 --seed 1                  # ミュータント生成
bun scripts/mutation/run.ts                                        # Playwright で実行
bun scripts/mutation/run.ts --runner e2e --agent jev --repeat 3    # e2e + Jev(--agent codex で Codex)

# ミューテーション(手書きの 8 バグ)
bun scripts/mutation/run.ts --bugs --repeat 3
bun scripts/mutation/run.ts --runner e2e --agent jev --bugs --repeat 3

# 結果の比較
bun scripts/mutation/compare.ts --left playwright --right e2e-jev
```

注意点は、次のとおりです。

- 結果は `.mutation/` に保存されます(`.gitignore` で除外)。
- Codex の実行は、毎回ライブ(`--no-cache`)でモデルを呼ぶので、Rate Limit に注意してください。
- `.env` には、キーの値だけを書き、スクリプトが設定する変数(`APP_FILE`、`MUTANT_BUG` など)は書かないでください(空の値でも、「空文字」として設定されて、動作が変わります)。
