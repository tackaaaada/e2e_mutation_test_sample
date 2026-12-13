import { defineConfig } from "@playwright/test";

// e2e 側のターゲットは 4100〜4109 を使うので、Playwright 側は 4200 を使う(同時実行しても衝突しない)。
const PORT = 4200;
// ミューテーション実行では、生成したミュータントのファイルを APP_FILE で差し替える。
const APP_FILE = process.env.APP_FILE;

export default defineConfig({
  testDir: "tests/playwright",
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    command: `bun ${APP_FILE ?? "app/server.mjs"}`,
    env: { PORT: String(PORT), BUG: process.env.MUTANT_BUG ?? "none" },
    url: `http://127.0.0.1:${PORT}`,
    // 別のアプリが残っていると、ミュータントではなくそれをテストしてしまうので、APP_FILE 指定時は再利用しない。
    reuseExistingServer: !APP_FILE && !process.env.MUTANT_BUG,
  },
});
