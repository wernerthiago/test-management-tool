import { test, expect } from "./fixtures";
import { nanoid } from "nanoid";
import { readFileSync } from "fs";
import type { APIRequestContext } from "@playwright/test";
import { ReporterSettingsPage } from "./pages/ReporterSettingsPage";
import { TestRunDetailPage } from "./pages/TestRunDetailPage";
import {
  MAESTRO_INSTALL_HINT,
  MAESTRO_SAMPLE_REPORT,
  findMaestro,
  runMaestroFlows,
  runMaestroUploadStep,
} from "./reporterSamples";

const SAMPLE_XML = readFileSync(MAESTRO_SAMPLE_REPORT, "utf8");

function flowsXml(...names: string[]) {
  const cases = names.map(
    name =>
      `<testcase id="${name}" name="${name}" classname="${name}" time="1.0" status="SUCCESS"/>`
  );
  return `<?xml version='1.0' encoding='UTF-8'?><testsuites><testsuite name="Test Suite" tests="${names.length}" failures="0">${cases.join("")}</testsuite></testsuites>`;
}

async function upload(
  request: APIRequestContext,
  baseUrl: string,
  {
    token,
    body = SAMPLE_XML,
    contentType = "application/xml",
    query = "",
  }: { token?: string; body?: string; contentType?: string; query?: string }
) {
  return request.post(`${baseUrl}/api/maestro/report${query}`, {
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "Content-Type": contentType,
    },
    data: body,
  });
}

test.describe("Maestro results", () => {
  let projectId: string;
  let userId: string;
  let baseUrl: string;

  test.beforeEach(async ({ page, utils }) => {
    baseUrl = await utils.resolveBaseUrl();
    const user = await utils.createTestUser({
      email: `maestro-${nanoid(8)}@example.com`.toLowerCase(),
      password: "Maestr0-Pass!",
    });
    userId = user.id;
    const project = await utils.createTestProject({
      name: `maestro-${Date.now()}`,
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

  test("should record real Maestro flows run against this server and show them on the run page", async ({
    page,
    utils,
  }) => {
    const maestro = findMaestro();
    // CI installs Maestro (.github/workflows/playwright-e2e.yml), so there this test fails instead of being skipped
    test.skip(!maestro && !process.env.CI, MAESTRO_INSTALL_HINT);
    expect(maestro, MAESTRO_INSTALL_HINT).toBeTruthy();
    test.setTimeout(300_000);
    for (const [caseNumber, title] of [
      [1, "Sign-in form"],
      [2, "Account help"],
      [3, "Sign-in prompt"],
    ] as const) {
      await utils.createTestCase({
        projectId,
        caseNumber,
        title,
        createdBy: userId,
      });
    }
    await utils.createCustomField({
      projectId,
      name: "Type",
      fieldType: "dropdown",
      options: "manual,automated",
    });
    const token = await utils.createApiTokenForProject(projectId);

    // `maestro test` on tests/reporters/maestro/flows: web flows of this server's sign-in page, in headless Chrome
    // Maestro's timestamps are whole seconds, and MySQL rounds stored times to the second
    const flowsStartedAt = Math.floor(Date.now() / 1000) * 1000;
    const flows = await runMaestroFlows({ maestro: maestro!, appUrl: baseUrl });
    const flowsEndedAt = Date.now();
    // One flow fails on purpose, so Maestro exits with 1 (the workflow uploads the report anyway)
    expect(flows.output).toContain("1/4 Flow Failed");
    expect(flows.code, flows.output).toBe(1);
    expect(flows.report, flows.output).not.toBeNull();

    const upload = await runMaestroUploadStep({
      baseUrl,
      token,
      report: flows.report!,
      refName: "main",
      runNumber: "7",
    });

    expect(upload.code, upload.output).toBe(0);
    expect(upload.response).toMatchObject({
      success: true,
      runNumber: 1,
      executionCount: 4,
      createdTestCases: 1,
      warnings: [],
    });
    const [run] = await utils.getTestRunsByProject(projectId);
    expect(run).toMatchObject({
      name: "Maestro main #7",
      createdBy: "maestro-reporter",
      executions: 4,
    });
    const executions = await utils.getExecutionsByRun(run.id);
    expect(executions.map(e => [e.testCaseNumber, e.title, e.status])).toEqual(
      [
        [1, "Sign-in form", "passed"], // testCaseId property
        [2, "Account help", "passed"], // junitId property
        [3, "Sign-in prompt", "passed"], // "TC-3" in the flow name
        [4, "Sign-in page offers a password reset", "failed"],
      ]
    );
    expect(executions[3].errorMessage).toBe(
      'Assertion is false: "Reset your password" is visible'
    );
    expect(
      executions.every(
        e => e.executedBy === "maestro-reporter" && e.duration! > 0
      )
    ).toBe(true);
    // Executed when each flow started (the report's timestamps), not when the report was uploaded
    const executedAt = executions.map(e => Date.parse(e.executedAt!));
    for (const time of executedAt) {
      expect(time).toBeGreaterThanOrEqual(flowsStartedAt);
      expect(time).toBeLessThan(flowsEndedAt);
    }
    expect(new Set(executedAt).size).toBeGreaterThan(1);
    // Completed when its last flow ended: after the last start, before the upload
    expect(Date.parse(run.completedAt!)).toBeGreaterThanOrEqual(
      Math.max(...executedAt)
    );
    expect(Date.parse(run.completedAt!)).toBeLessThanOrEqual(flowsEndedAt + 500);
    const cases = await utils.getTestCasesWithType(projectId);
    expect(cases.map(c => c.type)).toEqual(Array(4).fill("automated"));
    expect(cases[3]).toMatchObject({
      testType: "automated",
      priority: "high", // priority property
      createdBy: "maestro-reporter",
    });

    // What the team sees in QualityLoom
    const runPage = new TestRunDetailPage(page);
    await runPage.goto(run.id);
    await expect(runPage.heading).toHaveText("TR-1 Maestro main #7");
    await expect(runPage.totalCount).toHaveText("4");
    await expect(runPage.passedCount).toHaveText("3");
    await expect(runPage.failedCount).toHaveText("1");
    await expect(runPage.executionCaseIds).toHaveText([
      "TC-1",
      "TC-2",
      "TC-3",
      "TC-4",
    ]);
    await expect(runPage.executionTitles).toHaveText(
      executions.map(e => e.title)
    );
    await expect(runPage.executionStatuses).toHaveText([
      "passed",
      "passed",
      "passed",
      "failed",
    ]);
    await expect(runPage.executionDurations).toHaveText(Array(4).fill(/\d/));
    await expect(await runPage.openExecutionError(4)).toHaveText(
      'Assertion is false: "Reset your password" is visible'
    );
  });

  // A hand-written report in the format of Maestro's JUnit reporter, for what the web flows above cannot produce:
  // the device a flow ran on, and the WARNING and CANCELED statuses of Maestro Cloud results
  test("should record a device report uploaded by the documented CI step", async ({
    utils,
  }) => {
    for (const [caseNumber, title] of [
      [1, "Login"],
      [2, "Search"],
      [3, "Onboarding"],
    ] as const) {
      await utils.createTestCase({
        projectId,
        caseNumber,
        title,
        createdBy: userId,
      });
    }
    await utils.createCustomField({
      projectId,
      name: "Type",
      fieldType: "dropdown",
      options: "manual,automated",
    });
    const token = await utils.createApiTokenForProject(projectId);

    const { code, response, output } = await runMaestroUploadStep({
      baseUrl,
      token,
      refName: "main",
      runNumber: "42",
      // UTC+05:45, unlike this server's zone: the step must send the runner's offset with the report
      timeZone: "Asia/Kathmandu",
    });

    expect(code, output).toBe(0);
    expect(response).toMatchObject({
      success: true,
      runNumber: 1,
      executionCount: 6,
      createdTestCases: 3,
    });
    const [run] = await utils.getTestRunsByProject(projectId);
    expect(run).toMatchObject({
      name: "Maestro main #42",
      createdBy: "maestro-reporter",
      executions: 6,
    });
    expect(run.description).toContain(
      "Automated test run from Maestro on Pixel 7 - API 34 (emulator-5554)"
    );
    const executions = await utils.getExecutionsByRun(run.id);
    expect(
      executions.map(e => [e.testCaseNumber, e.title, e.status, e.duration])
    ).toEqual([
      [1, "Login", "passed", 7418], // testCaseId property
      [2, "Search", "passed", 5020], // junitId: TC-2
      [3, "Onboarding", "passed", 7243], // "TC-3" in the flow name
      [4, "Sample: checkout fails", "failed", 12731],
      [5, "Sample: edit profile, passes with a warning", "passed", 9500],
      [6, "Sample: logout, canceled", "not_run", 0],
    ]);
    expect(executions[3].errorMessage).toBe(
      'Assertion is false: "Order confirmed" is visible'
    );
    // Each flow's timestamp, written in the runner's local time (10:15:30 at +05:45 is 04:30:30 UTC)
    expect(executions.map(e => e.executedAt)).toEqual([
      "2026-12-17T04:30:30Z",
      "2026-12-17T04:30:38Z",
      "2026-12-17T04:31:05Z",
      "2026-12-17T04:30:43Z",
      "2026-12-17T04:30:56Z",
      "2026-12-17T04:31:05Z",
    ]);
    // Completed when the last flow ended: the onboarding flow, started 04:31:05 and running 7.243 s
    expect(run.completedAt).toBe("2026-12-17T04:31:12Z");
    expect(executions[4].comment).toBe(
      "Warning: the flow passed with warnings"
    );
    const cases = await utils.getTestCasesWithType(projectId);
    expect(cases.map(c => c.type)).toEqual(Array(6).fill("automated"));
    expect(cases[3]).toMatchObject({
      testType: "automated",
      priority: "high",
      createdBy: "maestro-reporter",
    });
  });

  test("should reject an upload without a token", async ({ page, utils }) => {
    const res = await upload(page.request, baseUrl, {});

    expect(res.status()).toBe(401);
    expect(await utils.getTestRunsByProject(projectId)).toHaveLength(0);
  });

  test("should reject a token used for a different project", async ({
    page,
    utils,
  }) => {
    const token = await utils.createApiTokenForProject(projectId);

    const res = await upload(page.request, baseUrl, {
      token,
      query: "?projectId=some-other-project",
    });

    expect(res.status()).toBe(403);
    expect(await utils.getTestRunsByProject(projectId)).toHaveLength(0);
  });

  test("should explain the content type when the report is not sent as XML", async ({
    page,
    utils,
  }) => {
    const token = await utils.createApiTokenForProject(projectId);

    // What `curl --data-binary @report.xml` sends without a Content-Type header
    const res = await upload(page.request, baseUrl, {
      token,
      contentType: "application/x-www-form-urlencoded",
    });

    expect(res.status()).toBe(415);
    expect((await res.json()).error).toContain("Content-Type: application/xml");
    expect(await utils.getTestRunsByProject(projectId)).toHaveLength(0);
  });

  test("should reject malformed XML and record nothing", async ({
    page,
    utils,
  }) => {
    const token = await utils.createApiTokenForProject(projectId);

    const res = await upload(page.request, baseUrl, {
      token,
      body: '<testsuites><testsuite><testcase name="x"></testsuite>',
    });

    expect(res.status()).toBe(400);
    expect((await res.json()).error).toMatch(/^Malformed XML at line 1/);
    expect(await utils.getTestRunsByProject(projectId)).toHaveLength(0);
  });

  test("should reject an invalid utcOffset and record nothing", async ({
    page,
    utils,
  }) => {
    const token = await utils.createApiTokenForProject(projectId);

    const res = await upload(page.request, baseUrl, {
      token,
      query: "?utcOffset=CET",
    });

    expect(res.status()).toBe(400);
    expect((await res.json()).error).toMatch(/^utcOffset must be a UTC offset/);
    expect(await utils.getTestRunsByProject(projectId)).toHaveLength(0);
  });

  test("should reject XML with a DOCTYPE", async ({ page, utils }) => {
    const token = await utils.createApiTokenForProject(projectId);
    const body =
      '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa">]><testsuites><testsuite><testcase name="&a;"/></testsuite></testsuites>';

    const res = await upload(page.request, baseUrl, { token, body });

    expect(res.status()).toBe(400);
    expect(await utils.getTestRunsByProject(projectId)).toHaveLength(0);
  });

  test("should show how flows would be matched without recording anything on a dry run", async ({
    page,
    utils,
  }) => {
    await utils.createTestCase({
      projectId,
      caseNumber: 1,
      title: "Login",
      createdBy: userId,
    });
    const token = await utils.createApiTokenForProject(projectId);

    const res = await upload(page.request, baseUrl, {
      token,
      query: "?dryRun=true",
    });

    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      dryRun: true,
      executionCount: 6,
      createdTestCases: 5,
    });
    expect(body.results[0]).toEqual({
      title: "Sample: login, linked by a property",
      status: "passed",
      testCase: "TC-1",
      matchedBy: "reference",
    });
    expect(body.warnings).toContain(
      'TC-2 (from "Sample: search, linked by junitId") does not exist in this project; matched by title instead'
    );
    expect(await utils.getTestRunsByProject(projectId)).toHaveLength(0);
    expect(await utils.getTestCasesWithType(projectId)).toHaveLength(1);
  });

  test("should give simultaneous uploads distinct run and case numbers", async ({
    page,
    utils,
  }) => {
    const token = await utils.createApiTokenForProject(projectId);
    const flows = ["Alpha", "Beta", "Gamma"];

    // Maestro and Playwright uploads to the same project at once, each creating the same three cases
    const responses = await Promise.all([
      ...[1, 2, 3].map(i =>
        upload(page.request, baseUrl, {
          token,
          body: flowsXml(...flows),
          query: `?runName=Maestro%20${i}`,
        })
      ),
      ...[1, 2, 3].map(i =>
        page.request.post(`${baseUrl}/api/playwright/report`, {
          headers: { Authorization: `Bearer ${token}` },
          data: {
            runName: `Playwright ${i}`,
            results: flows.map(testCaseTitle => ({
              testCaseTitle,
              status: "passed",
            })),
          },
        })
      ),
    ]);

    expect(responses.map(r => r.status())).toEqual(Array(6).fill(200));
    const runs = await utils.getTestRunsByProject(projectId);
    expect(runs.map(r => r.runNumber)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(runs.every(r => r.executions === 3)).toBe(true);
    // The first upload to get the lock creates the cases; the others find them by title
    expect(
      (await utils.getTestCasesWithType(projectId)).map(c => [
        c.testCaseNumber,
        c.title,
      ])
    ).toEqual([
      [1, "Alpha"],
      [2, "Beta"],
      [3, "Gamma"],
    ]);
  });

  test("should show the Maestro endpoint and CI workflow for this server in Settings", async ({
    page,
  }) => {
    const settings = new ReporterSettingsPage(page);

    await settings.goto();

    await expect(settings.maestroSection).toBeVisible();
    await expect(settings.maestroEndpoint).toHaveText(
      `POST ${baseUrl}/api/maestro/report`
    );
    await expect(settings.maestroWorkflowCode).toContainText(
      `QUALITYLOOM_URL: ${baseUrl}`
    );
    await expect(settings.maestroWorkflowCode).toContainText(
      "maestro test --format junit --output report.xml"
    );
    await expect(settings.maestroWorkflowCode).toContainText(
      "--data-binary @report.xml"
    );
  });
});
