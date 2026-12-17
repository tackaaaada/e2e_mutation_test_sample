// tests/e2e/assert-only.e2e.ts の各 agent.assert に対応する、決定的な正解(oracle)。
// テストのタイトルは、assert-only.e2e.ts と同じにする(結果の突き合わせに使う)。
// 通る = 画面で assert 文が成立する / 落ちる = 成立しない(バグの影響を受けている)。
import { test, expect, type Page } from "@playwright/test";

const PRICES: Record<string, number> = { Ethiopia: 1200, Colombia: 1000, Kenya: 1500 };
const yen = (text: string | null) => Number((text ?? "").replace(/[^\d-]/g, ""));
const testId = async (page: Page, id: string) => yen(await page.getByTestId(id).textContent());

async function oneItem(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Add Ethiopia to cart" }).click();
}

async function oneItemWithCoupon(page: Page) {
  await oneItem(page);
  await page.getByLabel("Coupon").selectOption({ value: "WELCOME10" });
}

async function twoItemsBeforeTerms(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Add Ethiopia to cart" }).click();
  await page.getByRole("button", { name: "Add Ethiopia to cart" }).click();
  await page.getByLabel("Coupon").selectOption({ value: "WELCOME10" });
}

async function ordered(page: Page) {
  await twoItemsBeforeTerms(page);
  await page.getByLabel("I agree to the terms").check();
  await page.getByRole("button", { name: "Place order" }).click();
}

/** 「Name × N ...」形式の行を { name, qty } にする。 */
const parseLines = (texts: string[]) =>
  texts.map((t) => {
    const m = /^(\S+) × (\d+)/.exec(t.trim());
    return { name: m?.[1] ?? "", qty: Number(m?.[2]), text: t };
  });

// ---- [sp] ----

test("[sp] 1個 小計が ¥1,200", async ({ page }) => {
  await oneItem(page);
  await expect(page.getByTestId("subtotal")).toHaveText("¥1,200");
});

test("[sp] 1個+WELCOME10 割引が -¥120", async ({ page }) => {
  await oneItemWithCoupon(page);
  await expect(page.getByTestId("discount")).toHaveText("-¥120");
});

test("[sp] 1個+WELCOME10 合計が ¥1,580", async ({ page }) => {
  await oneItemWithCoupon(page);
  await expect(page.getByTestId("total")).toHaveText("¥1,580");
});

test("[sp] 規約同意前 注文ボタンが無効", async ({ page }) => {
  await twoItemsBeforeTerms(page);
  await expect(page.getByRole("button", { name: "Place order" })).toBeDisabled();
});

test("[sp] 注文後 カートの行が Ethiopia × 2 = ¥2,400", async ({ page }) => {
  await ordered(page);
  await expect(page.locator("#cart-lines").getByText("Ethiopia × 2 = ¥2,400")).toBeVisible();
});

test("[sp] 注文後 小計が ¥2,400", async ({ page }) => {
  await ordered(page);
  await expect(page.getByTestId("subtotal")).toHaveText("¥2,400");
});

test("[sp] 注文後 割引が -¥240", async ({ page }) => {
  await ordered(page);
  await expect(page.getByTestId("discount")).toHaveText("-¥240");
});

test("[sp] 注文後 送料が ¥500", async ({ page }) => {
  await ordered(page);
  await expect(page.getByTestId("shipping")).toHaveText("¥500");
});

test("[sp] 注文後 合計が ¥2,660", async ({ page }) => {
  await ordered(page);
  await expect(page.getByTestId("total")).toHaveText("¥2,660");
});

test("[sp] 注文後 確定の表示がある", async ({ page }) => {
  await ordered(page);
  await expect(page.getByRole("status")).toContainText("Order confirmed");
});

test("[sp] 注文後 注文結果の合計が ¥2,660", async ({ page }) => {
  await ordered(page);
  await expect(page.getByRole("status")).toContainText("Total: ¥2,660");
});

test("[sp] 注文後 明細が Ethiopia × 2", async ({ page }) => {
  await ordered(page);
  await expect(page.locator("#result-items")).toContainText("Ethiopia × 2");
});

test("[sp] 注文後 エラー表示が無い", async ({ page }) => {
  await ordered(page);
  await expect(page.getByRole("alert")).toBeEmpty();
});

// ---- [gn] 値は書かず、画面の値同士と、アプリの規則から判定する ----

test("[gn] 1個+WELCOME10 割引が小計の10%", async ({ page }) => {
  await oneItemWithCoupon(page);
  expect(await testId(page, "discount")).toBe(-Math.floor((await testId(page, "subtotal")) * 0.1));
});

test("[gn] 1個+WELCOME10 合計が 小計-割引+送料", async ({ page }) => {
  await oneItemWithCoupon(page);
  const [subtotal, discount, shipping, total] = await Promise.all(
    ["subtotal", "discount", "shipping", "total"].map((id) => testId(page, id)),
  );
  // 割引は "-¥120" と表示されるので、yen() は負の値になる。
  expect(total).toBe(subtotal + discount + shipping);
});

test("[gn] 注文後 送料が規則どおり", async ({ page }) => {
  await ordered(page);
  expect(await testId(page, "shipping")).toBe((await testId(page, "subtotal")) >= 3000 ? 0 : 500);
});

test("[gn] 注文後 カートの行の数量×単価=金額", async ({ page }) => {
  await ordered(page);
  const lines = await page.locator("#cart-lines li").allTextContents();
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) {
    const m = /^(\S+) × (\d+) = ¥([\d,]+)$/.exec(line.trim());
    expect(m, line).not.toBeNull();
    expect(yen(m![3])).toBe(PRICES[m![1]] * Number(m![2]));
  }
});

test("[gn] 注文後 注文結果の合計がカートの合計と同じ", async ({ page }) => {
  await ordered(page);
  await expect(page.getByRole("status")).toContainText(`Total: ¥${(await testId(page, "total")).toLocaleString("en-US")}`);
});

test("[gn] 注文後 注文結果の明細がカートの明細と同じ", async ({ page }) => {
  await ordered(page);
  const cart = parseLines(await page.locator("#cart-lines li").allTextContents());
  const result = parseLines(await page.locator("#result-items li").allTextContents());
  expect(result.map(({ name, qty }) => ({ name, qty }))).toEqual(cart.map(({ name, qty }) => ({ name, qty })));
});

test("[gn] 注文後 確定と矛盾する表示が無い", async ({ page }) => {
  await ordered(page);
  await expect(page.getByRole("status")).toContainText("Order confirmed");
  await expect(page.getByRole("status")).not.toContainText(/cancel|fail|error/i);
  await expect(page.getByRole("alert")).toBeEmpty();
});

test("[gn] 規約同意前 注文できない状態", async ({ page }) => {
  await twoItemsBeforeTerms(page);
  await expect(page.getByRole("button", { name: "Place order" })).toBeDisabled();
});
