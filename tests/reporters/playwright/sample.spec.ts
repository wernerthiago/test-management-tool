import { test, expect } from "@playwright/test";

// One test per kind of result. The TC-1 to TC-3 links need those cases in the project; without them the tests are
// matched by title instead, and the reporter prints a warning.

test("TC-1 Sample: passes, linked by its title", async () => {
  expect(1 + 1).toBe(2);
});

test("Sample: passes, linked by a tag", { tag: "@TC-2" }, async () => {
  expect([1, 2, 3]).toContain(2);
});

test(
  "Sample: passes, linked by an annotation",
  { annotation: { type: "testCaseId", description: "TC-3" } },
  async () => {
    expect("QualityLoom").toMatch(/Loom/);
  }
);

test("Sample: fails with an assertion error", async () => {
  expect("actual value", "the sample is meant to fail").toBe("expected value");
});

test("Sample: passes on retry", async ({}, testInfo) => {
  expect(testInfo.retry, "fails on the first attempt only").toBe(1);
});

test("Sample: times out", async () => {
  test.setTimeout(300);
  await new Promise(resolve => setTimeout(resolve, 2_000));
});

test("Sample: skipped", async () => {
  test.skip(true, "skipped on purpose");
});
