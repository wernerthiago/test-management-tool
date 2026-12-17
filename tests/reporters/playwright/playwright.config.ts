import { defineConfig } from "@playwright/test";

/**
 * Sample suite that sends its results to QualityLoom through the real reporter
 * (integrations/playwright/qualityloom-reporter.ts). Its browser tests check the sign-in page of that same
 * QualityLoom (QUALITYLOOM_URL), so they need no other app. Run by `pnpm test:reporters` and tests/e2e/reporter.spec.ts.
 */
export default defineConfig({
  testDir: ".",
  testMatch: "sample.spec.ts",
  retries: 1,
  timeout: 15_000,
  outputDir: "../../../test-results/reporter-sample",
  use: {
    baseURL: (process.env.QUALITYLOOM_URL || "http://localhost:3000").replace(
      /\/+$/,
      ""
    ),
    browserName: "chromium",
    headless: true,
  },
  reporter: [
    ["list"],
    ["../../../integrations/playwright/qualityloom-reporter.ts"],
  ],
});
