import express, { Router } from "express";
import { z } from "zod";
import {
  authenticateReporter,
  ingestResponse,
  ingestRun,
  isTruthyParam,
  sendIngestError,
  WRONG_PROJECT_ERROR,
} from "./ingest/ingest";
import {
  EXECUTION_STATUSES,
  MAX_RESULTS,
  MAX_RUN_NAME_LENGTH,
  TEST_CASE_PRIORITIES,
  cleanText,
  parseTestCaseReference,
  parseTimestamp,
  truncate,
  type IngestResult,
} from "./ingest/plan";
import { playwrightToResults } from "./ingest/playwright";

const router = Router();

/** Playwright's own result statuses, accepted as well as QualityLoom's */
const PLAYWRIGHT_STATUSES: Record<string, IngestResult["status"]> = {
  timedOut: "failed",
  interrupted: "not_run",
};

const resultSchema = z.object({
  testCaseTitle: z
    .string({ error: "required (the test's title)" })
    .trim()
    .min(1, "must not be empty"),
  /** The test's describe blocks, outermost first; they prefix the case title ("Login › works") */
  suitePath: z.array(z.string()).nullish(),
  /** The Playwright project (browser, device) the test ran in */
  playwrightProject: z.string().nullish(),
  status: z
    .string()
    .nullish()
    .transform((value, ctx) => {
      if (!value) return "not_run" as const;
      const status = (EXECUTION_STATUSES as readonly string[]).includes(value)
        ? (value as IngestResult["status"])
        : PLAYWRIGHT_STATUSES[value];
      if (!status) {
        ctx.addIssue({
          code: "custom",
          message: `unknown status "${value}" (use ${EXECUTION_STATUSES.join(", ")})`,
        });
        return z.NEVER;
      }
      return status;
    }),
  /** When the test started: ISO 8601 with a zone, as Playwright's startTime.toISOString() writes it */
  startTime: z
    .string()
    .nullish()
    .refine(
      value =>
        value == null ||
        (/(Z|[+-]\d{2}:?\d{2})$/i.test(value.trim()) &&
          parseTimestamp(value) !== null),
      'must be an ISO 8601 time with a zone, e.g. "2026-12-18T22:39:25.123Z"'
    ),
  duration: z.number().nullish(),
  errorMessage: z.string().nullish(),
  comment: z.string().nullish(),
  /** Optional explicit link: "TC-12" or 12 */
  testCaseId: z
    .union([z.string(), z.number()])
    .nullish()
    .refine(
      value => value == null || parseTestCaseReference(value) != null,
      'testCaseId must look like "TC-12"'
    ),
  priority: z.enum(TEST_CASE_PRIORITIES).nullish(),
});

const bodySchema = z.object({
  projectId: z.string().nullish(),
  runName: z.string({ error: "required" }).trim().min(1, "must not be empty"),
  description: z.string().nullish(),
  results: z
    .array(resultSchema)
    .max(MAX_RESULTS, `at most ${MAX_RESULTS} results per upload`),
});

/** First validation problems as one line, e.g. "results.3.status: unknown status "weird"" */
function describeIssues(error: z.ZodError) {
  return error.issues
    .slice(0, 5)
    .map(issue =>
      issue.path.length
        ? `${issue.path.join(".")}: ${issue.message}`
        : issue.message
    )
    .join("; ");
}

/**
 * POST /api/playwright/report — JSON results from the QualityLoom Playwright reporter
 * (integrations/playwright/qualityloom-reporter.ts, also shown in Settings > Automation).
 * Body: { runName, description?, projectId?, results: [{ testCaseTitle, suitePath?, playwrightProject?, status?,
 * startTime?, duration?, errorMessage?, comment?, testCaseId?, priority? }] }. Add ?dryRun=true to see how results
 * would be matched without recording anything.
 */
router.post(
  "/report",
  // Check the token before reading a body of up to 50 MB (the app-wide JSON parser does not run here)
  async (req, res, next) => {
    try {
      const auth = await authenticateReporter(req);
      if (!auth.ok)
        return res
          .status(auth.status)
          .json({ success: false, error: auth.error });
      res.locals.projectId = auth.projectId;
      next();
    } catch (error) {
      sendIngestError(res, "playwright", error);
    }
  },
  express.json({ limit: "50mb" }),
  async (req, res) => {
    try {
      const projectId = res.locals.projectId as string;
      if (req.body?.projectId && req.body.projectId !== projectId) {
        return res
          .status(403)
          .json({ success: false, error: WRONG_PROJECT_ERROR });
      }

      if (!req.body?.runName || !Array.isArray(req.body?.results)) {
        return res.status(400).json({
          success: false,
          error: "Missing required fields: runName, results",
        });
      }
      const parsed = bodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          error: `Invalid report: ${describeIssues(parsed.error)}`,
        });
      }
      const body = parsed.data;

      const outcome = await ingestRun({
        projectId,
        source: "playwright",
        name: truncate(body.runName, MAX_RUN_NAME_LENGTH),
        description:
          cleanText(body.description) ??
          `Automated test run from Playwright - ${new Date().toISOString()}`,
        dryRun: isTruthyParam(req.query.dryRun),
        results: playwrightToResults(body.results),
      });
      return res.json(ingestResponse(req, outcome));
    } catch (error) {
      return sendIngestError(res, "playwright", error);
    }
  }
);

export default router;
