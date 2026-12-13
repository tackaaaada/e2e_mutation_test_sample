import { test, expect } from "./support";

test("Ethiopia を1個カートに入れると小計が ¥1,200になる", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Add Ethiopia to cart" }).click();

  await expect(page.getByTestId("subtotal")).toHaveText("¥1,200");
});

test("WELCOME10 のクーポンを使うと10%引きになり送料含めた合計が表示される", async ({
  page,
}) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Add Ethiopia to cart" }).click();
  await page.getByLabel("Coupon").selectOption({ value: "WELCOME10" });

  await expect(page.getByTestId("discount")).toHaveText("-¥120");
  await expect(page.getByTestId("total")).toHaveText("¥1,580");
});

test("Ethiopia を2個注文すると、確定と明細が表示される", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: "Add Ethiopia to cart" }).click();
  await page.getByRole("button", { name: "Add Ethiopia to cart" }).click();

  await page.getByLabel("Coupon").selectOption({ value: "WELCOME10" });
  await expect(
    page.getByRole("button", { name: "Place order" }),
  ).toBeDisabled();
  await page.getByLabel("I agree to the terms").check();

  await page.getByRole("button", { name: "Place order" }).click();

  await expect(page.getByText("Ethiopia × 2 = ¥2,400")).toBeVisible();
  await expect(page.getByTestId("subtotal")).toHaveText("¥2,400");
  await expect(page.getByTestId("discount")).toHaveText("-¥240");
  await expect(page.getByTestId("shipping")).toHaveText("¥500");
  await expect(page.getByTestId("total")).toHaveText("¥2,660");

  await expect(page.getByRole("status")).toContainText("Order confirmed");
  await expect(page.getByRole("status")).toContainText("Total: ¥2,660");
  await expect(
    page.getByRole("region", { name: "Order result" }),
  ).toContainText("Ethiopia × 2");
  await expect(page.getByRole("alert")).toBeEmpty();
});
