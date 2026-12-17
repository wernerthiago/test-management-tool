import { test, expect } from "@playwright/test";

// Browser tests of the sign-in page of the QualityLoom these results are sent to (baseURL is QUALITYLOOM_URL), one
// per kind of result. The TC-1 to TC-3 links need those cases in the project; without them the tests are matched by
// title instead, and the reporter prints a warning.

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
});

test("TC-1 Sign-in page shows the sign-in form", async ({ page }) => {
  await expect(page.getByLabel("Email or username")).toBeEditable();
  await expect(page.getByLabel("Password")).toBeEditable();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();
});

test(
  "Sign-in page explains how to get an account",
  { tag: "@TC-2" },
  async ({ page }) => {
    await expect(
      page.getByText("Ask a QualityLoom admin to create one for you")
    ).toBeVisible();
  }
);

test(
  "Signed-out visitors are asked to sign in",
  { annotation: { type: "testCaseId", description: "TC-3" } },
  async ({ page }) => {
    await page.goto("/test-runs");
    await expect(page.getByText("Please sign in to continue")).toBeVisible();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/login$/);
  }
);

// Fails on purpose: QualityLoom has no password reset (an admin sets a temporary password)
test("Sign-in page offers a password reset", async ({ page }) => {
  await expect(
    page.getByRole("link", { name: "Reset your password" })
  ).toBeVisible({ timeout: 1_000 });
});

// Flaky on purpose: expects the wrong label on the first attempt only (the config allows one retry)
test("Sign-in button is labelled", async ({ page }, testInfo) => {
  await expect(page.getByTestId("login-submit")).toHaveText(
    testInfo.retry === 0 ? "Log in" : "Sign in",
    { timeout: 1_000 }
  );
});

// Times out on purpose: waits for a message the page never shows
test("Sign-in page welcomes returning users", async ({ page }) => {
  test.setTimeout(3_000);
  await page.getByText("Welcome back").click();
});

test("Sign-in works in Safari", async ({ page, browserName }) => {
  test.skip(browserName !== "webkit", "Safari only; the sample runs Chromium");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();
});
