import { test, expect } from "@playwright/test";

// Browser tests of the sign-in page of the QualityLoom these results are sent to (baseURL is QUALITYLOOM_URL), one
// per kind of result and of matching. The TC-1 to TC-3 links need those cases in the project; without them the tests
// are matched by title instead, and the reporter prints a warning.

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

// Runs in both projects, so its case gets two results, each noting its project. Fails on purpose on the phone only,
// where the form fills the screen
test(
  "Sign-in form takes at most half the screen width",
  { tag: "@mobile" },
  async ({ page }) => {
    const form = await page.locator("form").boundingBox();
    expect(form!.width).toBeLessThanOrEqual(page.viewportSize()!.width / 2);
  }
);

// The same title in two describe blocks: two cases, "Email or username field › is required" and
// "Password field › is required", not one case with two results
test.describe("Email or username field", () => {
  test("is required", async ({ page }) => {
    await expect(page.getByLabel("Email or username")).toHaveAttribute(
      "required"
    );
  });
});

test.describe("Password field", () => {
  test("is required", async ({ page }) => {
    await expect(page.getByLabel("Password")).toHaveAttribute("required");
  });

  // Goes to a case titled just "hides what is typed" if the project has one (earlier versions of the reporter
  // created cases without the describe blocks), since no other test has that title
  test("hides what is typed", async ({ page }) => {
    await expect(page.getByLabel("Password")).toHaveAttribute(
      "type",
      "password"
    );
  });
});
