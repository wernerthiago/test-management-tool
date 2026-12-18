/**
 * Results posted to /api/playwright/report → results to ingest. Pure: unit tested in playwright.test.ts.
 */
import type { ExecutionStatus, TestCasePriority } from "../db";
import {
  parseTestCaseReference,
  parseTimestamp,
  startTimeBefore,
  type IngestResult,
} from "./plan";

/** One result as the QualityLoom Playwright reporter sends it (validated by the router) */
export type PlaywrightResult = {
  /** The test's own title */
  testCaseTitle: string;
  /** Its describe blocks, outermost first */
  suitePath?: string[] | null;
  /** The Playwright project it ran in, e.g. "chromium" */
  playwrightProject?: string | null;
  status: ExecutionStatus;
  /** When the test started, ISO 8601 with a zone ("2026-12-18T22:39:25.123Z"); without it, the upload time */
  startTime?: string | null;
  duration?: number | null;
  errorMessage?: string | null;
  comment?: string | null;
  testCaseId?: string | number | null;
  priority?: TestCasePriority | null;
};

/**
 * A test that runs in several Playwright projects (browsers, devices) gives one result per project, all recorded
 * against its one case. When the upload covers more than one project, each result's comment starts with the
 * project it ran in, so the run shows which browser failed; with a single project that would only repeat itself.
 */
export function playwrightToResults(
  results: PlaywrightResult[],
  now: Date = new Date()
): IngestResult[] {
  const projects = new Set(results.map(r => r.playwrightProject?.trim() ?? ""));
  return results.map(r => {
    const project = r.playwrightProject?.trim();
    const location =
      projects.size > 1 && project ? `Playwright project: ${project}` : null;
    return {
      title: r.testCaseTitle,
      suitePath: r.suitePath,
      status: r.status,
      durationMs: r.duration,
      executedAt: startTimeBefore(parseTimestamp(r.startTime ?? null), now),
      errorMessage: r.errorMessage,
      comment: [location, r.comment].filter(Boolean).join("\n") || null,
      testCaseNumber: parseTestCaseReference(r.testCaseId),
      priority: r.priority,
    };
  });
}
