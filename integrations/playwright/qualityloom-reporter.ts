// qualityloom-reporter.ts — sends Playwright results to QualityLoom (one test run per `playwright test`).
//
// Env: QUALITYLOOM_TOKEN     required, a project API token (Settings > Automation)
//      QUALITYLOOM_URL       QualityLoom address (default below)
//      QUALITYLOOM_RUN_NAME  optional run name, e.g. "Nightly - $GITHUB_SHA"
//      QUALITYLOOM_DRY_RUN   "true" to only check how tests would be matched; nothing is recorded
//
// Linking tests to existing cases, first match wins:
//   test('checkout', { tag: '@TC-12' }, ...)  or  { annotation: { type: 'testCaseId', description: 'TC-12' } }
//   a "TC-12" anywhere in the test's own title, then a case with exactly the same title; otherwise a new case is created.
// A test in describe blocks is titled with them, as Playwright prints it: "Login › works". A case named just "works"
// (as earlier versions of this reporter created it) still matches, unless other tests in the run are titled "works" too.
// Tests with the same title at the top level of different files share one case: give them a describe block or a tag.
// A test that runs in several projects (browsers) is one case; each result notes its project when there are several.
import type {
  FullConfig,
  Reporter,
  Suite,
  TestCase,
  TestResult,
} from "@playwright/test/reporter";

const DEFAULT_URL = "http://localhost:3000";

const STATUS: Record<TestResult["status"], string> = {
  passed: "passed",
  failed: "failed",
  timedOut: "failed",
  skipped: "skipped",
  interrupted: "not_run",
};
const ANSI = /\u001b\[[0-9;]*m/g;
const TEST_CASE_TAG = /^@(TC-\d+)$/i;

function testCaseId(test: TestCase): string | undefined {
  const annotation = test.annotations.find(
    a => a.type === "testCaseId" && a.description
  );
  if (annotation) return annotation.description;
  for (const tag of test.tags ?? []) {
    const match = TEST_CASE_TAG.exec(tag);
    if (match) return match[1];
  }
  return undefined;
}

export default class QualityLoomReporter implements Reporter {
  private suite?: Suite;
  // Keyed by test id: a retried test reports only its final attempt
  private results = new Map<string, object>();

  onBegin(_config: FullConfig, suite: Suite) {
    this.suite = suite;
  }

  onTestEnd(test: TestCase, result: TestResult) {
    // ["", project, file, ...describe blocks, title]
    const [, project, , ...suitePath] = test.titlePath();
    suitePath.pop();
    this.results.set(test.id, {
      testCaseTitle: test.title,
      suitePath: suitePath.filter(Boolean),
      playwrightProject: project || undefined,
      testCaseId: testCaseId(test),
      status: STATUS[result.status] ?? "not_run",
      startTime: result.startTime.toISOString(),
      duration: result.duration,
      errorMessage: result.error?.message?.replace(ANSI, ""),
    });
  }

  async onEnd() {
    const url = (process.env.QUALITYLOOM_URL || DEFAULT_URL).replace(
      /\/+$/,
      ""
    );
    const token = process.env.QUALITYLOOM_TOKEN;
    if (!token) {
      console.error(
        "[QualityLoom] QUALITYLOOM_TOKEN is not set; results not uploaded"
      );
      return;
    }
    if (this.results.size === 0) {
      console.log("[QualityLoom] No test results to upload");
      return;
    }
    // In the order the tests are declared, not the order parallel workers finished them, so new cases are numbered
    // the same way on every run
    const order = new Map(
      (this.suite?.allTests() ?? []).map((test, i) => [test.id, i])
    );
    const results = Array.from(this.results)
      .sort(
        ([a], [b]) =>
          (order.get(a) ?? order.size) - (order.get(b) ?? order.size)
      )
      .map(([, result]) => result);
    const dryRun = ["true", "1", "yes"].includes(
      (process.env.QUALITYLOOM_DRY_RUN || "").toLowerCase()
    );
    try {
      const res = await fetch(
        `${url}/api/playwright/report${dryRun ? "?dryRun=true" : ""}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            runName:
              process.env.QUALITYLOOM_RUN_NAME ||
              `Automated Run - ${new Date().toISOString()}`,
            results,
          }),
        }
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        console.error(
          `[QualityLoom] Upload failed (${res.status}): ${body.error ?? res.statusText}`
        );
      } else if (body.dryRun) {
        console.log(
          `[QualityLoom] Dry run: ${body.executionCount} results, ${body.createdTestCases} new cases would be created`
        );
        for (const r of body.results ?? [])
          console.log(
            `[QualityLoom]   ${r.testCase ?? "new case"} ← ${r.title} (${r.status})`
          );
      } else {
        console.log(
          `[QualityLoom] Recorded ${body.executionCount} results as TR-${body.runNumber}: ${body.runUrl}`
        );
      }
      for (const warning of body.warnings ?? [])
        console.warn(`[QualityLoom] Warning: ${warning}`);
    } catch (error) {
      console.error(
        `[QualityLoom] Could not reach ${url}: ${(error as Error).message}`
      );
    }
  }
}
