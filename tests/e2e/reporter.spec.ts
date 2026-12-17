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
    await utils.createCustomField({ projectId, name: 'Type', fieldType: 'dropdown', options: 'manual,automated' });
    const token = await utils.createApiTokenForProject(projectId);

    // Browser tests of this server's sign-in page (tests/reporters/playwright), reported by the real reporter
    const { output } = await runPlaywrightSample({ baseUrl, token, runName: 'Sample suite' });

    expect(output).toContain(`[QualityLoom] Recorded 7 results as TR-1: ${baseUrl}/test-runs/`);
    expect(output).not.toContain('[QualityLoom] Warning');
    const [run] = await utils.getTestRunsByProject(projectId);
    expect(run).toMatchObject({ runNumber: 1, name: 'Sample suite', createdBy: 'playwright-reporter', executions: 7 });
    const executions = await utils.getExecutionsByRun(run.id);
    expect(executions.map(e => [e.testCaseNumber, e.title, e.status])).toEqual([
      [1, 'Sign-in form', 'passed'], // "TC-1" in the title
      [2, 'Account help', 'passed'], // @TC-2 tag
      [3, 'Sign-in prompt', 'passed'], // testCaseId annotation
      [4, 'Sign-in page offers a password reset', 'failed'],
      [5, 'Sign-in button is labelled', 'passed'], // flaky: only the final attempt counts
      [6, 'Sign-in page welcomes returning users', 'failed'], // timed out
      [7, 'Sign-in works in Safari', 'skipped'],
    ]);
    const failure = executions.find(e => e.testCaseNumber === 4)!;
    expect(failure.errorMessage).toContain("Locator: getByRole('link', { name: 'Reset your password' })");
    expect(failure.errorMessage).toContain('Expected: visible');
    expect(failure.errorMessage).not.toContain('\u001b');
    expect(executions.find(e => e.testCaseNumber === 6)!.errorMessage).toContain('Test timeout of 3000ms exceeded');
    expect(executions.every(e => e.executedBy === 'playwright-reporter' && e.duration !== null)).toBe(true);
    expect((await utils.getTestCasesWithType(projectId)).map(c => c.type)).toEqual(Array(7).fill('automated'));

    // What the team sees in QualityLoom
    const runPage = new TestRunDetailPage(page);
    await runPage.goto(run.id);
    await expect(runPage.heading).toHaveText('TR-1 Sample suite');
    await expect(runPage.totalCount).toHaveText('7');
    await expect(runPage.passedCount).toHaveText('4');
    await expect(runPage.failedCount).toHaveText('2');
    await expect(runPage.executionCaseIds).toHaveText(executions.map(e => `TC-${e.testCaseNumber}`));
    await expect(runPage.executionTitles).toHaveText(executions.map(e => e.title));
    await expect(runPage.executionStatuses).toHaveText(['passed', 'passed', 'passed', 'failed', 'passed', 'failed', 'skipped']);
    await expect(runPage.executionDurations).toHaveText(Array(7).fill(/\d/));
    await expect(await runPage.openExecutionError(4)).toContainText("Locator: getByRole('link', { name: 'Reset your password' })");
    await expect(await runPage.openExecutionError(6)).toContainText('Test timeout of 3000ms exceeded');
  });

  test('should only print the matches when the reporter runs with QUALITYLOOM_DRY_RUN', async ({ utils }) => {
    test.setTimeout(150_000);
    await utils.createTestCase({ projectId, caseNumber: 1, title: 'Sign-in form', createdBy: userId });
    const token = await utils.createApiTokenForProject(projectId);

    const { output } = await runPlaywrightSample({ baseUrl, token, runName: 'Sample dry run', dryRun: true });

    expect(output).toContain('[QualityLoom] Dry run: 7 results, 6 new cases would be created');
    expect(output).toContain('[QualityLoom]   TC-1 ← TC-1 Sign-in page shows the sign-in form (passed)');
    expect(output).toContain('[QualityLoom]   new case ← Sign-in page offers a password reset (failed)');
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
