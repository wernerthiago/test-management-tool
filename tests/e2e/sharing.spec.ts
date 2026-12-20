import fs from "fs";
import { test, expect } from "./fixtures";
import type { Browser, Page } from "@playwright/test";
import { TestRunDetailPage } from "./pages/TestRunDetailPage";
import { PublicReportPage } from "./pages/PublicReportPage";

type SeedExecution = {
  title: string;
  status: "not_run" | "passed" | "failed" | "blocked" | "skipped";
  duration?: number;
  comment?: string;
  errorMessage?: string;
};

test.describe("Run reports: HTML export and public links", () => {
  let projectId: string;
  let userId: string;
  let baseUrl: string;

  test.beforeEach(async ({ page, utils }) => {
    baseUrl = await utils.resolveBaseUrl();
    const user = await utils.createTestUser({});
    userId = user.id;
    const project = await utils.createTestProject({
      name: `e2e-sharing-${Date.now()}`,
      createdBy: user.id,
    });
    projectId = project.id;
    await utils.signInAs(page, user.id);
    await page.addInitScript(
      (id: string) => localStorage.setItem("selectedProjectId", id),
      projectId
    );
  });

  test.afterEach(async ({ utils }) => {
    await utils.deleteProjectData(projectId);
    await utils.deleteUserById(userId);
  });

  /** Run "TR-7 Nightly" with one test case (TC-1, TC-2, ...) per execution. */
  async function seedRun(
    utils: typeof import("./testUtils"),
    executions: SeedExecution[]
  ) {
    const run = await utils.createTestRun({
      projectId,
      runNumber: 7,
      name: "Nightly",
      createdBy: userId,
    });
    for (const [index, execution] of executions.entries()) {
      const testCase = await utils.createTestCase({
        projectId,
        caseNumber: index + 1,
        title: execution.title,
        createdBy: userId,
      });
      await utils.createTestExecution({
        testRunId: run.id,
        testCaseId: testCase.id,
        status: execution.status,
        executedAt: execution.status === "not_run" ? undefined : new Date(),
        duration: execution.duration,
        comment: execution.comment,
        errorMessage: execution.errorMessage,
      });
    }
    return run;
  }

  /** A page in a fresh browser context: no session cookie, like someone who received the link. */
  async function anonymousPage(browser: Browser): Promise<Page> {
    const context = await browser.newContext();
    return context.newPage();
  }

  test("should create a public link that opens the report without signing in", async ({
    page,
    browser,
    utils,
  }) => {
    const run = await seedRun(utils, [
      { title: "Login works", status: "passed" },
      { title: "Checkout works", status: "failed" },
    ]);
    const runPage = new TestRunDetailPage(page);
    await runPage.goto(run.id);
    await runPage.openShareDialog();

    const url = await runPage.createShareLink();

    await expect(runPage.shareStatusText).toContainText("Never expires");
    const report = new PublicReportPage(await anonymousPage(browser));
    const response = await report.goto(url);
    expect(response?.status()).toBe(200);
    await expect(report.title).toHaveText("TR-7 Nightly");
    await expect(report.total).toHaveText("2");
    await expect(report.count("passed")).toHaveText("1");
    await expect(report.count("failed")).toHaveText("1");
    await expect(report.rowStatus(2)).toHaveText("Failed");
    await report.page.context().close();
  });

  test("should show error messages, comments and durations in the public report", async ({
    browser,
    utils,
  }) => {
    const run = await seedRun(utils, [
      {
        title: "API returns orders",
        status: "failed",
        duration: 1500,
        errorMessage: "AssertionError: expected 200, got 500",
      },
      {
        title: "Refund flow",
        status: "blocked",
        comment: "Waiting on the staging refund service",
      },
    ]);
    const path = await utils.createReportShare({
      testRunId: run.id,
      projectId,
    });

    const report = new PublicReportPage(await anonymousPage(browser));
    await report.goto(path, baseUrl);

    await expect(report.row(1)).toContainText(
      "AssertionError: expected 200, got 500"
    );
    await expect(report.row(1)).toContainText("1.5 s");
    await expect(report.row(2)).toContainText(
      "Waiting on the staging refund service"
    );
    await report.page.context().close();
  });

  test("should show HTML in test case titles as text", async ({
    browser,
    utils,
  }) => {
    const run = await seedRun(utils, [
      { title: "<img src=x id=injected> renders safely", status: "passed" },
    ]);
    const path = await utils.createReportShare({
      testRunId: run.id,
      projectId,
    });

    const report = new PublicReportPage(await anonymousPage(browser));
    await report.goto(path, baseUrl);

    await expect(report.row(1)).toContainText(
      "<img src=x id=injected> renders safely"
    );
    await expect(report.page.locator("#injected")).toHaveCount(0);
    await report.page.context().close();
  });

  test("should filter the public report by status", async ({
    browser,
    utils,
  }) => {
    const run = await seedRun(utils, [
      { title: "First", status: "passed" },
      { title: "Second", status: "failed" },
      { title: "Third", status: "passed" },
    ]);
    const path = await utils.createReportShare({
      testRunId: run.id,
      projectId,
    });
    const report = new PublicReportPage(await anonymousPage(browser));
    await report.goto(path, baseUrl);

    await report.filterBy("failed");

    await expect(report.visibleRows).toHaveCount(1);
    await expect(report.visibleRows).toContainText("Second");
    await report.filterBy("all");
    await expect(report.visibleRows).toHaveCount(3);
    await report.page.context().close();
  });

  test("should stop opening the report once the link is disabled", async ({
    page,
    utils,
  }) => {
    const run = await seedRun(utils, [
      { title: "Only case", status: "passed" },
    ]);
    const runPage = new TestRunDetailPage(page);
    await runPage.goto(run.id);
    await runPage.openShareDialog();
    const url = await runPage.createShareLink();

    await runPage.disableShareLink();

    const response = await page.request.get(url);
    expect(response.status()).toBe(404);
    expect(await utils.getReportShareByRun(run.id)).toBeNull();
  });

  test("should replace the link so that only the new one opens", async ({
    page,
    utils,
  }) => {
    const run = await seedRun(utils, [
      { title: "Only case", status: "passed" },
    ]);
    const runPage = new TestRunDetailPage(page);
    await runPage.goto(run.id);
    await runPage.openShareDialog();
    const oldUrl = await runPage.createShareLink();

    const newUrl = await runPage.replaceShareLink();

    expect(newUrl).not.toBe(oldUrl);
    expect((await page.request.get(oldUrl)).status()).toBe(404);
    expect((await page.request.get(newUrl)).status()).toBe(200);
  });

  test("should create a link that expires after the chosen period", async ({
    page,
    utils,
  }) => {
    const run = await seedRun(utils, [
      { title: "Only case", status: "passed" },
    ]);
    const runPage = new TestRunDetailPage(page);
    await runPage.goto(run.id);
    await runPage.openShareDialog();

    await runPage.createShareLink("Expires in 7 days");

    await expect(runPage.shareStatusText).toContainText("Expires");
    const share = await utils.getReportShareByRun(run.id);
    // Within minutes of 7 days (MySQL rounds the stored time to the second)
    const daysLeft =
      (new Date(share!.expiresAt!).getTime() - Date.now()) /
      (24 * 60 * 60 * 1000);
    expect(daysLeft).toBeCloseTo(7, 2);
  });

  test("should not open an expired link", async ({ page, browser, utils }) => {
    const run = await seedRun(utils, [
      { title: "Only case", status: "passed" },
    ]);
    const path = await utils.createReportShare({
      testRunId: run.id,
      projectId,
      expiresAt: new Date(Date.now() - 60_000),
    });

    const report = new PublicReportPage(await anonymousPage(browser));
    const response = await report.goto(path, baseUrl);

    expect(response?.status()).toBe(404);
    await expect(report.notAvailableHeading).toBeVisible();
    await report.page.context().close();
    const runPage = new TestRunDetailPage(page);
    await runPage.goto(run.id);
    await runPage.openShareDialog();
    await expect(runPage.shareStatusText).toContainText("Expired");
  });

  test("should not open the link after its run is deleted", async ({
    page,
    utils,
  }) => {
    const run = await seedRun(utils, [
      { title: "Only case", status: "passed" },
    ]);
    const path = await utils.createReportShare({
      testRunId: run.id,
      projectId,
    });

    const deleted = await page.request.post(
      `${baseUrl}/api/trpc/testRuns.delete`,
      { data: { json: { id: run.id } } }
    );

    expect(deleted.ok()).toBe(true);
    expect((await page.request.get(`${baseUrl}${path}`)).status()).toBe(404);
    expect(await utils.getReportShareByRun(run.id)).toBeNull();
  });

  test("should not open the link after its project is deleted", async ({
    page,
    utils,
  }) => {
    const run = await seedRun(utils, [
      { title: "Only case", status: "passed" },
    ]);
    const path = await utils.createReportShare({
      testRunId: run.id,
      projectId,
    });

    const deleted = await page.request.post(
      `${baseUrl}/api/trpc/projects.delete`,
      { data: { json: { id: projectId } } }
    );

    expect(deleted.ok()).toBe(true);
    expect((await page.request.get(`${baseUrl}${path}`)).status()).toBe(404);
  });

  test("should answer unknown and malformed links with the same not-found page", async ({
    page,
  }) => {
    const unknown = await page.request.get(
      `${baseUrl}/share/runs/qls_${"A".repeat(43)}`
    );
    const malformed = await page.request.get(
      `${baseUrl}/share/runs/not-a-token`
    );

    expect(unknown.status()).toBe(404);
    expect(malformed.status()).toBe(404);
    expect(await malformed.text()).toBe(await unknown.text());
  });

  test("should serve the report with no-index, no-cache and a strict content security policy", async ({
    page,
    utils,
  }) => {
    const run = await seedRun(utils, [
      { title: "Only case", status: "passed" },
    ]);
    const path = await utils.createReportShare({
      testRunId: run.id,
      projectId,
    });

    const response = await page.request.get(`${baseUrl}${path}`);

    const headers = response.headers();
    expect(headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(headers["cache-control"]).toBe("no-store");
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["content-security-policy"]).toContain("default-src 'none'");
    expect(await response.text()).not.toContain("<script");
  });

  test("should show in the Share dialog when the link was last viewed", async ({
    page,
    utils,
  }) => {
    const run = await seedRun(utils, [
      { title: "Only case", status: "passed" },
    ]);
    const path = await utils.createReportShare({
      testRunId: run.id,
      projectId,
    });
    const runPage = new TestRunDetailPage(page);
    await runPage.goto(run.id);
    await runPage.openShareDialog();
    await expect(runPage.shareStatusText).toContainText("Not viewed yet");

    await page.request.get(`${baseUrl}${path}`);

    await page.reload();
    await runPage.openShareDialog();
    await expect(runPage.shareStatusText).toContainText("Last viewed");
  });

  test("should record a view of the link at most once a minute", async ({
    page,
    utils,
  }) => {
    const run = await seedRun(utils, [
      { title: "Only case", status: "passed" },
    ]);
    const url = `${baseUrl}${await utils.createReportShare({ testRunId: run.id, projectId })}`;
    // Whole seconds: MySQL rounds stored times to the second
    const halfAMinuteAgo = new Date(Math.floor(Date.now() / 1000) * 1000 - 30_000);
    await utils.setReportShareLastViewedAt(run.id, halfAMinuteAgo);

    expect((await page.request.get(url)).status()).toBe(200);

    // Compared with MySQL's NOW(): holds only when the app and MySQL agree on the time zone
    expect((await utils.getReportShareByRun(run.id))!.lastViewedAt).toEqual(
      halfAMinuteAgo
    );
    await utils.setReportShareLastViewedAt(run.id, new Date(Date.now() - 120_000));
    const viewedFrom = Date.now() - 1000;
    expect((await page.request.get(url)).status()).toBe(200);
    const lastViewedAt = (await utils.getReportShareByRun(run.id))!.lastViewedAt!.getTime();
    expect(lastViewedAt).toBeGreaterThanOrEqual(viewedFrom);
    expect(lastViewedAt).toBeLessThanOrEqual(Date.now() + 1000);
  });

  test("should export the run as a self-contained HTML file", async ({
    page,
    utils,
  }) => {
    const run = await seedRun(utils, [
      { title: "Login works", status: "passed" },
      {
        title: "Checkout works",
        status: "failed",
        errorMessage: "Timeout 5000ms exceeded",
      },
    ]);
    const runPage = new TestRunDetailPage(page);
    await runPage.goto(run.id);

    const download = await runPage.exportHtml();

    expect(download.suggestedFilename()).toBe("TR-7_Nightly.html");
    const html = fs.readFileSync((await download.path())!, "utf-8");
    expect(html).toContain("TR-7 Nightly");
    expect(html).toContain("Checkout works");
    expect(html).toContain("Timeout 5000ms exceeded");
    // Opens offline: nothing is loaded from anywhere
    expect(html).not.toMatch(/<script|<link|\ssrc=/i);
  });
});
