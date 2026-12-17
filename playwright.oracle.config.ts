import { defineConfig } from "@playwright/test";

// agent.assert の正解(oracle)を、決定的に出すための設定。
// 各テストは「画面がその基準を満たすか」を表す(通る = 基準を満たす、落ちる = 基準に違反)。
// ミューテーションの対象は、playwright.config.ts と同じく APP_FILE / MUTANT_BUG で差し替える。
const PORT = 4201;
const APP_FILE = process.env.APP_FILE;

export default defineConfig({
  testDir: "tests/oracle",
  workers: 4,
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    command: `bun ${APP_FILE ?? "app/server.mjs"}`,
    env: { PORT: String(PORT), BUG: process.env.MUTANT_BUG ?? "none" },
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
  },
});
