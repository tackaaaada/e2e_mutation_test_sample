import { test, expect } from "e2e";

test("Ethiopia を1個カートに入れると小計が ¥1,200になる", async ({
  app,
  screen,
  agent,
}) => {
  await app.open("/");

  await agent.act("Ethiopia を1個カートに入れる");

  await expect(screen.getByTestId("subtotal")).toHaveText("¥1,200");
});

test("WELCOME10 のクーポンを使うと10%引きになり送料含めた合計が表示される", async ({
  app,
  screen,
  agent,
}) => {
  await app.open("/");

  await agent.act(
    "Ethiopia を1個カートに入れた後に、WELCOME10のクーポンを選択する",
  );

  await expect(screen.getByTestId("discount")).toHaveText("-¥120");
  await expect(screen.getByTestId("total")).toHaveText("¥1,580");
  await agent.assert("クーポンの割引が小計の 10% で、画面の表示に矛盾が無い");
});

test("Ethiopia を2個注文すると、確定と明細が表示される", async ({
  app,
  screen,
  agent,
}) => {
  await app.open("/");

  await agent.act(
    "Ethiopia を2個カートに入れて、 WELCOME10のクーポンを選択する",
  );
  await expect(
    screen.getByRole("button", { name: "Place order" }),
  ).toBeDisabled();
  await agent.act("規約に同意して注文する");

  await expect(screen.getByText("Ethiopia × 2 = ¥2,400")).toBeVisible();
  await expect(screen.getByTestId("subtotal")).toHaveText("¥2,400");
  await expect(screen.getByTestId("discount")).toHaveText("-¥240");
  await expect(screen.getByTestId("shipping")).toHaveText("¥500");
  await expect(screen.getByTestId("total")).toHaveText("¥2,660");

  await agent.assert("注文結果に、注文が確定した旨の表示がある");
  await agent.assert("注文結果の合計が、カートの合計と同じ");
  await agent.assert("注文結果の明細が、カートの明細と同じ");
  await agent.assert("画面に、失敗やエラーを示す表示が出ていない");
});
