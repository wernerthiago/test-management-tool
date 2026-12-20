import { test, expect } from './fixtures';
import { nanoid } from 'nanoid';
import type { APIRequestContext } from '@playwright/test';
import { ReporterSettingsPage } from './pages/ReporterSettingsPage';
import { TestRunDetailPage } from './pages/TestRunDetailPage';
import { runPlaywrightSample } from './reporterSamples';

const RESULTS = [
  { testCaseTitle: 'Reporter passes', status: 'passed', duration: 120 },
  { testCaseTitle: 'Reporter fails', status: 'failed', duration: 80, errorMessage: 'boom' },
];

async function report(request: APIRequestContext, baseUrl: string, body: object, token?: string, query = '') {
  return request.post(`${baseUrl}/api/playwright/report${query}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    data: body,
  });
}

test.describe('Playwright reporter API tokens', () => {
  let projectId: string;
  let userId: string;
  let baseUrl: string;
  const extraProjects: string[] = [];

  test.beforeEach(async ({ page, utils }) => {
    baseUrl = await utils.resolveBaseUrl();
    const user = await utils.createTestUser({ email: `reporter-${nanoid(8)}@example.com`.toLowerCase(), password: 'Rep0rter-Pass!' });
    userId = user.id;
    const project = await utils.createTestProject({ name: `reporter-${Date.now()}`, createdBy: user.id });
    projectId = project.id;
    await utils.signInAs(page, user.id);
    await page.addInitScript((id: string) => localStorage.setItem('selectedProjectId', id), projectId);
  });

  test.afterEach(async ({ utils }) => {
    for (const id of [projectId, ...extraProjects.splice(0)]) await utils.deleteProjectData(id);
    await utils.deleteUserById(userId);
  });

  test('should reject a report without a token', async ({ page, utils }) => {
    const res = await report(page.request, baseUrl, { runName: 'No token', results: RESULTS });

    expect(res.status()).toBe(401);
    expect(await utils.getTestRunsByProject(projectId)).toHaveLength(0);
  });

  test('should reject a report with an unknown token', async ({ page }) => {
    const res = await report(page.request, baseUrl, { runName: 'Bad token', results: RESULTS }, 'qlt_not-a-real-token');

    expect(res.status()).toBe(401);
  });

  test('should reject a report without a token before reading a large body', async ({ page, utils }) => {
    const res = await report(page.request, baseUrl, { runName: 'No token', results: RESULTS, padding: 'x'.repeat(2 * 1024 * 1024) });

    expect(res.status()).toBe(401);
    expect(await utils.getTestRunsByProject(projectId)).toHaveLength(0);
  });

  test('should accept a report larger than 1 MB with a valid token', async ({ page, utils }) => {
    const token = await utils.createApiTokenForProject(projectId);
    const longError = 'stack line\n'.repeat(150_000);
    const results = [{ testCaseTitle: 'Large failure', status: 'failed', errorMessage: longError }];

    const res = await report(page.request, baseUrl, { runName: 'Large report', results }, token);

    expect(res.status()).toBe(200);
    expect(await utils.getTestRunsByProject(projectId)).toMatchObject([{ name: 'Large report', executions: 1 }]);
  });

  test('should accept a report with a valid token and create the run in its project', async ({ page, utils }) => {
    const token = await utils.createApiTokenForProject(projectId);

    const res = await report(page.request, baseUrl, { runName: 'Valid token', results: RESULTS }, token);

    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, executionCount: 2 });
    expect(await utils.getTestRunsByProject(projectId)).toMatchObject([{ name: 'Valid token', executions: 2 }]);
  });

  test('should reject a token used for a different project', async ({ page, utils }) => {
    const other = await utils.createTestProject({ name: `reporter-other-${Date.now()}`, createdBy: userId });
    extraProjects.push(other.id);
    const token = await utils.createApiTokenForProject(projectId);

    const res = await report(page.request, baseUrl, { projectId: other.id, runName: 'Wrong project', results: RESULTS }, token);

    expect(res.status()).toBe(403);
    expect(await utils.getTestRunsByProject(other.id)).toHaveLength(0);
  });

  test('should create a token that is shown once and works for reporting', async ({ page }) => {
    const settings = new ReporterSettingsPage(page);
    await settings.goto();
    await expect(settings.emptyState).toBeVisible();

    const token = await settings.createToken('CI pipeline');

    expect(token).toMatch(/^qlt_[A-Za-z0-9_-]{43}$/);
    await expect(settings.tokenRow('CI pipeline')).toContainText(token.slice(0, 9));
    await expect(settings.tokenRow('CI pipeline')).not.toContainText(token);
    const res = await report(page.request, baseUrl, { runName: 'From UI token', results: RESULTS }, token);
    expect(res.status()).toBe(200);
  });

  test('should reject reports once the token is revoked', async ({ page }) => {
    const settings = new ReporterSettingsPage(page);
    await settings.goto();
    const token = await settings.createToken('Short-lived');

    await settings.revokeToken('Short-lived');

    await expect(settings.tokenRow('Short-lived')).toBeHidden();
    const res = await report(page.request, baseUrl, { runName: 'Revoked', results: RESULTS }, token);
    expect(res.status()).toBe(401);
  });

  test('should reject a report with an invalid result and record nothing', async ({ page, utils }) => {
    const token = await utils.createApiTokenForProject(projectId);

    const res = await report(page.request, baseUrl, { runName: 'Invalid', results: [{ testCaseTitle: 'x', status: 'exploded' }] }, token);

    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('results.0.status: unknown status "exploded"');
    expect(await utils.getTestRunsByProject(projectId)).toHaveLength(0);
  });

  test('should reject a result whose start time has no time zone and record nothing', async ({ page, utils }) => {
    const token = await utils.createApiTokenForProject(projectId);

    const res = await report(
      page.request,
      baseUrl,
      { runName: 'Invalid', results: [{ testCaseTitle: 'x', status: 'passed', startTime: '2026-12-18T22:39:25' }] },
      token
    );

    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain('results.0.startTime: must be an ISO 8601 time with a zone');
    expect(await utils.getTestRunsByProject(projectId)).toHaveLength(0);
  });

  test('should show how results would be matched without recording anything on a dry run', async ({ page, utils }) => {
    await utils.createTestCase({ projectId, caseNumber: 1, title: 'Reporter passes', createdBy: userId });
    const token = await utils.createApiTokenForProject(projectId);

    const res = await report(page.request, baseUrl, { runName: 'Dry run', results: RESULTS }, token, '?dryRun=true');

    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({
      dryRun: true,
      executionCount: 2,
      createdTestCases: 1,
      results: [
        { title: 'Reporter passes', testCase: 'TC-1', matchedBy: 'title' },
        { title: 'Reporter fails', testCase: null, matchedBy: 'created' },
      ],
    });
    expect(await utils.getTestRunsByProject(projectId)).toHaveLength(0);
    expect(await utils.getTestCasesWithType(projectId)).toHaveLength(1);
  });

  test('should record a real Playwright run sent by the QualityLoom reporter and show it on the run page', async ({ page, utils }) => {
    test.setTimeout(150_000);
    for (const [caseNumber, title] of [[1, 'Sign-in form'], [2, 'Account help'], [3, 'Sign-in prompt']] as const) {
      await utils.createTestCase({ projectId, caseNumber, title, createdBy: userId });
    }
    // Cases titled without their describe blocks, as earlier versions of the reporter created them
    await utils.createTestCase({ projectId, caseNumber: 4, title: 'is required', createdBy: userId });
    await utils.createTestCase({ projectId, caseNumber: 5, title: 'hides what is typed', createdBy: userId });
    await utils.createCustomField({ projectId, name: 'Type', fieldType: 'dropdown', options: 'manual,automated' });
    const token = await utils.createApiTokenForProject(projectId);

    // Browser tests of this server's sign-in page (tests/reporters/playwright), reported by the real reporter
    // MySQL rounds stored times to the second: a time read back is up to 500 ms off
    const sampleStartedAt = Date.now() - 500;
    const { output } = await runPlaywrightSample({ baseUrl, token, runName: 'Sample suite' });
    const sampleEndedAt = Date.now();

    expect(output).toContain(`[QualityLoom] Recorded 12 results as TR-1: ${baseUrl}/test-runs/`);
    expect(output.split('\n').filter(line => line.includes('[QualityLoom] Warning'))).toEqual(
      ['Email or username field › is required', 'Password field › is required'].map(
        title =>
          `[QualityLoom] Warning: "${title}" gets a new case rather than TC-4 "is required": 2 tests in this upload are titled "is required". Link the right one to TC-4 to keep its history there`
      )
    );
    const [run] = await utils.getTestRunsByProject(projectId);
    expect(run).toMatchObject({ runNumber: 1, name: 'Sample suite', createdBy: 'playwright-reporter', executions: 12 });
    const executions = await utils.getExecutionsByRun(run.id);
    const chromium = 'Playwright project: chromium';
    // A case's results are listed in the order they started, which parallel workers vary: compare them by project
    const byProject = [...executions].sort(
      (a, b) => a.testCaseNumber - b.testCaseNumber || (a.comment ?? '').localeCompare(b.comment ?? '')
    );
    expect(byProject.map(e => [e.testCaseNumber, e.title, e.status, e.comment])).toEqual([
      [1, 'Sign-in form', 'passed', chromium], // "TC-1" in the title
      [2, 'Account help', 'passed', chromium], // @TC-2 tag
      [3, 'Sign-in prompt', 'passed', chromium], // testCaseId annotation
      [5, 'hides what is typed', 'passed', chromium], // "Password field › hides what is typed": no other test has that title
      [6, 'Sign-in page offers a password reset', 'failed', chromium],
      [7, 'Sign-in button is labelled', 'passed', chromium], // flaky: only the final attempt counts
      [8, 'Sign-in page welcomes returning users', 'failed', chromium], // timed out
      [9, 'Sign-in works in Safari', 'skipped', chromium],
      // One case, a result per project
      [10, 'Sign-in form takes at most half the screen width', 'passed', chromium],
      [10, 'Sign-in form takes at most half the screen width', 'failed', 'Playwright project: Mobile Chrome'],
      // The same title in two describe blocks: a case each, not TC-4
      [11, 'Email or username field › is required', 'passed', chromium],
      [12, 'Password field › is required', 'passed', chromium],
    ]);
    const failure = executions.find(e => e.testCaseNumber === 6)!;
    expect(failure.errorMessage).toContain("Locator: getByRole('link', { name: 'Reset your password' })");
    expect(failure.errorMessage).toContain('Expected: visible');
    expect(failure.errorMessage).not.toContain('\u001b');
    expect(executions.find(e => e.testCaseNumber === 8)!.errorMessage).toContain('Test timeout of 3000ms exceeded');
    expect(executions.every(e => e.executedBy === 'playwright-reporter' && e.duration !== null)).toBe(true);
    // Executed when each test started (the reporter's startTime), not when the results were uploaded
    const executedAt = executions.map(e => Date.parse(e.executedAt!));
    for (const time of executedAt) {
      expect(time).toBeGreaterThanOrEqual(sampleStartedAt);
      expect(time).toBeLessThanOrEqual(sampleEndedAt + 500);
    }
    expect(new Set(executedAt).size).toBeGreaterThan(1);
    // Completed when its last test ended (from rounded starts, so up to 1 s off either way)
    const lastEnd = Math.max(...executions.map(e => Date.parse(e.executedAt!) + e.duration!));
    const completedAt = Date.parse(run.completedAt!);
    expect(Math.abs(completedAt - lastEnd)).toBeLessThan(1000);
    expect(completedAt).toBeLessThanOrEqual(sampleEndedAt + 500);
    const cases = await utils.getTestCasesWithType(projectId);
    expect(cases).toHaveLength(12);
    // Every case that got a result is now automated; TC-4 got none
    expect(cases.filter(c => c.type !== 'automated').map(c => c.testCaseNumber)).toEqual([4]);

    // What the team sees in QualityLoom
    const runPage = new TestRunDetailPage(page);
    await runPage.goto(run.id);
    await expect(runPage.heading).toHaveText('TR-1 Sample suite');
    await expect(runPage.totalCount).toHaveText('12');
    await expect(runPage.passedCount).toHaveText('8');
    await expect(runPage.failedCount).toHaveText('3');
    await expect(runPage.executionCaseIds).toHaveText(executions.map(e => `TC-${e.testCaseNumber}`));
    await expect(runPage.executionTitles).toHaveText(executions.map(e => e.title));
    await expect(runPage.executionStatuses).toHaveText(executions.map(e => e.status));
    await expect(runPage.executionDurations).toHaveText(Array(12).fill(/\d/));
    await expect(await runPage.openExecutionError(6)).toContainText("Locator: getByRole('link', { name: 'Reset your password' })");
    await expect(await runPage.openExecutionError(8)).toContainText('Test timeout of 3000ms exceeded');
    // Which browser failed
    const tc10 = executions.filter(e => e.testCaseNumber === 10);
    const phoneRow = tc10.findIndex(e => e.comment === 'Playwright project: Mobile Chrome');
    await expect(await runPage.openExecutionDetails(10, 1 - phoneRow)).toHaveText(chromium);
    const onPhone = await runPage.openExecutionDetails(10, phoneRow);
    await expect(onPhone).toContainText('Playwright project: Mobile Chrome');
    await expect(onPhone).toContainText('toBeLessThanOrEqual');
  });

  test('should only print the matches when the reporter runs with QUALITYLOOM_DRY_RUN', async ({ utils }) => {
    test.setTimeout(150_000);
    await utils.createTestCase({ projectId, caseNumber: 1, title: 'Sign-in form', createdBy: userId });
    const token = await utils.createApiTokenForProject(projectId);

    const { output } = await runPlaywrightSample({ baseUrl, token, runName: 'Sample dry run', dryRun: true });

    expect(output).toContain('[QualityLoom] Dry run: 12 results, 10 new cases would be created');
    expect(output).toContain('[QualityLoom]   TC-1 ← TC-1 Sign-in page shows the sign-in form (passed)');
    expect(output).toContain('[QualityLoom]   new case ← Sign-in page offers a password reset (failed)');
    expect(output).toContain('[QualityLoom]   new case ← Password field › is required (passed)');
    expect(output).toContain('[QualityLoom] Warning: TC-2 (from "Sign-in page explains how to get an account") does not exist in this project');
    expect(await utils.getTestRunsByProject(projectId)).toHaveLength(0);
  });

  test("should offer the reporter for download, defaulting to this server's address", async ({ page }) => {
    const settings = new ReporterSettingsPage(page);
    await settings.goto();

    const { fileName, content } = await settings.downloadPlaywrightReporter();

    expect(fileName).toBe('qualityloom-reporter.ts');
    expect(content).toContain(`const DEFAULT_URL = "${baseUrl}";`);
    expect(content).toContain('export default class QualityLoomReporter');
    await expect(settings.playwrightReporterCode).toContainText(`const DEFAULT_URL = "${baseUrl}";`);
  });
});
