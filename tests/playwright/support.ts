import { expect, test as base } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// MUTATION_COVERAGE=1 のときだけ、各テストで実行されたブラウザ側 JS の範囲(V8 カバレッジ)を保存する。
// ミューテーションの対象を「テスト済みの行」に絞るために使う(scripts/mutation/coverage.ts が読む)。
const COVERAGE_DIR = ".mutation/coverage";

export const test = base.extend<{ jsCoverage: void }>({
  jsCoverage: [
    async ({ page }, use, testInfo) => {
      if (!process.env.MUTATION_COVERAGE) {
        await use();
        return;
      }
      await page.coverage.startJSCoverage({ resetOnNavigation: false });
      await use();
      const baseURL = testInfo.project.use.baseURL ?? "";
      const entries = (await page.coverage.stopJSCoverage()).filter((entry) => entry.url.startsWith(baseURL));
      mkdirSync(COVERAGE_DIR, { recursive: true });
      writeFileSync(join(COVERAGE_DIR, `${testInfo.testId}.json`), JSON.stringify(entries));
    },
    { auto: true },
  ],
});

export { expect };
