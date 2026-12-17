import { defineConfig } from "@playwright/test";

/**
 * Sample suite that sends its results to QualityLoom through the real reporter
 * (integrations/playwright/qualityloom-reporter.ts). Run by `pnpm test:reporters` and tests/e2e/reporter.spec.ts.
 */
export default defineConfig({
  testDir: ".",
  testMatch: "sample.spec.ts",
  retries: 1,
  timeout: 5_000,
  outputDir: "../../../test-results/reporter-sample",
  reporter: [
    ["list"],
    ["../../../integrations/playwright/qualityloom-reporter.ts"],
  ],
});
