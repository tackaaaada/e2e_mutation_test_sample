// agent.assert の検出力だけを測るテスト。
// 操作は決定的なコード(screen のロケーター)で行い、判定は agent.assert だけで行う。
//   - agent.act を使わない → act が自分で失敗して、検出したように見える混入を防ぐ。
//   - expect を使わない    → expect が先に落ちて、assert まで進まない状況を防ぐ。
//   - 1 テスト = 1 assert  → どの assert が検出したかを、テスト単位で分けて数える。
// 確認内容は tests/playwright/cart.spec.ts の expect と同じ範囲にそろえてある。
// タイトルの接頭辞: [sp] 期待値を文に書く(specific) / [gn] 期待値を書かず、整合性だけを聞く(generic)。
import { test, type App, type Screen } from "e2e";

const addEthiopia = (screen: Screen) => screen.getByRole("button", { name: "Add Ethiopia to cart" }).tap();
const selectCoupon = (screen: Screen) => screen.getByLabel("Coupon").selectOption("WELCOME10 (10% off)");

/** Ethiopia を 1 個カートに入れた状態。 */
async function oneItem(app: App, screen: Screen) {
  await app.open("/");
  await addEthiopia(screen);
}

/** Ethiopia 1 個 + WELCOME10。 */
async function oneItemWithCoupon(app: App, screen: Screen) {
  await oneItem(app, screen);
  await selectCoupon(screen);
}

/** Ethiopia 2 個 + WELCOME10。規約には、まだ同意していない。 */
async function twoItemsBeforeTerms(app: App, screen: Screen) {
  await app.open("/");
  await addEthiopia(screen);
  await addEthiopia(screen);
  await selectCoupon(screen);
}

/** Ethiopia 2 個 + WELCOME10 で、規約に同意して注文した後。 */
async function ordered(app: App, screen: Screen) {
  await twoItemsBeforeTerms(app, screen);
  await screen.getByLabel("I agree to the terms").check();
  await screen.getByRole("button", { name: "Place order" }).tap();
}

// ---- [sp] 期待値を書く(Playwright の expect と同じ値) ----

test("[sp] 1個 小計が ¥1,200", async ({ app, screen, agent }) => {
  await oneItem(app, screen);
  await agent.assert("小計が ¥1,200 である");
});

test("[sp] 1個+WELCOME10 割引が -¥120", async ({ app, screen, agent }) => {
  await oneItemWithCoupon(app, screen);
  await agent.assert("割引が -¥120 である");
});

test("[sp] 1個+WELCOME10 合計が ¥1,580", async ({ app, screen, agent }) => {
  await oneItemWithCoupon(app, screen);
  await agent.assert("合計が ¥1,580 である");
});

test("[sp] 規約同意前 注文ボタンが無効", async ({ app, screen, agent }) => {
  await twoItemsBeforeTerms(app, screen);
  await agent.assert("Place order ボタンが無効(押せない状態)である");
});

test("[sp] 注文後 カートの行が Ethiopia × 2 = ¥2,400", async ({ app, screen, agent }) => {
  await ordered(app, screen);
  await agent.assert("カートの行に「Ethiopia × 2 = ¥2,400」と表示されている");
});

test("[sp] 注文後 小計が ¥2,400", async ({ app, screen, agent }) => {
  await ordered(app, screen);
  await agent.assert("小計が ¥2,400 である");
});

test("[sp] 注文後 割引が -¥240", async ({ app, screen, agent }) => {
  await ordered(app, screen);
  await agent.assert("割引が -¥240 である");
});

test("[sp] 注文後 送料が ¥500", async ({ app, screen, agent }) => {
  await ordered(app, screen);
  await agent.assert("送料が ¥500 である");
});

test("[sp] 注文後 合計が ¥2,660", async ({ app, screen, agent }) => {
  await ordered(app, screen);
  await agent.assert("合計が ¥2,660 である");
});

test("[sp] 注文後 確定の表示がある", async ({ app, screen, agent }) => {
  await ordered(app, screen);
  await agent.assert("注文結果に、注文が確定した旨(Order confirmed)の表示がある");
});

test("[sp] 注文後 注文結果の合計が ¥2,660", async ({ app, screen, agent }) => {
  await ordered(app, screen);
  await agent.assert("注文結果の合計(Total)が ¥2,660 である");
});

test("[sp] 注文後 明細が Ethiopia × 2", async ({ app, screen, agent }) => {
  await ordered(app, screen);
  await agent.assert("注文結果の明細に「Ethiopia × 2」がある");
});

test("[sp] 注文後 エラー表示が無い", async ({ app, screen, agent }) => {
  await ordered(app, screen);
  await agent.assert("画面に、失敗やエラーを示す表示が出ていない");
});

// ---- [gn] 期待値を書かない(画面の内部整合と、アプリの規則だけを渡す) ----

test("[gn] 1個+WELCOME10 割引が小計の10%", async ({ app, screen, agent }) => {
  await oneItemWithCoupon(app, screen);
  await agent.assert("割引が、小計の 10%(円未満は切り捨て)になっている");
});

test("[gn] 1個+WELCOME10 合計が 小計-割引+送料", async ({ app, screen, agent }) => {
  await oneItemWithCoupon(app, screen);
  await agent.assert("合計が、小計 − 割引 + 送料 になっている");
});

test("[gn] 注文後 送料が規則どおり", async ({ app, screen, agent }) => {
  await ordered(app, screen);
  await agent.assert("送料が、小計が ¥3,000 未満なら ¥500、¥3,000 以上なら ¥0 の規則どおりになっている");
});

test("[gn] 注文後 カートの行の数量×単価=金額", async ({ app, screen, agent }) => {
  await ordered(app, screen);
  await agent.assert("カートの各行で、商品の単価 × 数量 = 金額 になっている");
});

test("[gn] 注文後 注文結果の合計がカートの合計と同じ", async ({ app, screen, agent }) => {
  await ordered(app, screen);
  await agent.assert("注文結果の合計が、カートの合計と同じ");
});

test("[gn] 注文後 注文結果の明細がカートの明細と同じ", async ({ app, screen, agent }) => {
  await ordered(app, screen);
  await agent.assert("注文結果の明細が、カートの明細と同じ");
});

test("[gn] 注文後 確定と矛盾する表示が無い", async ({ app, screen, agent }) => {
  await ordered(app, screen);
  await agent.assert("注文結果が確定を示していて、失敗・キャンセル・エラーなど、それと矛盾する表示が無い");
});

test("[gn] 規約同意前 注文できない状態", async ({ app, screen, agent }) => {
  await twoItemsBeforeTerms(app, screen);
  await agent.assert("規約に同意していないのに、注文できる状態になっていない");
});
