/**
 * Shared server side of the automation reporters (/api/playwright/report, /api/maestro/report):
 * token authentication, then one test run per upload, recorded atomically.
 */
import type { Request, Response } from "express";
import * as db from "../db";
import { hashApiToken } from "../utils/apiToken";
import {
  MAX_DRY_RUN_RESULTS,
  planRun,
  type IngestResult,
  type ResultMatch,
} from "./plan";

/** Value of createdBy / executedBy for what each reporter records; also how reports name the source */
export const REPORTER_ACTORS = {
  playwright: "playwright-reporter",
  maestro: "maestro-reporter",
} as const;
export type ReporterSource = keyof typeof REPORTER_ACTORS;

const TOKEN_HELP =
  "Send 'Authorization: Bearer <token>'; create a token in the project's Settings > Automation tab.";

/** Answer when a reporter names a project other than its token's. */
export const WRONG_PROJECT_ERROR = "This API token belongs to a different project";

type AuthResult =
  | { ok: true; projectId: string }
  | { ok: false; status: 401 | 403; error: string };

/**
 * The project API token decides the project. A projectId sent by the reporter is optional, but must match the
 * token's project, so a pipeline configured for one project cannot write into another by mistake.
 */
export async function authenticateReporter(
  req: Request,
  claimedProjectId?: unknown
): Promise<AuthResult> {
  const header = req.headers.authorization ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const token = presented
    ? await db.getApiTokenByHash(hashApiToken(presented))
    : null;
  if (!token)
    return {
      ok: false,
      status: 401,
      error: `Missing or invalid API token. ${TOKEN_HELP}`,
    };
  if (claimedProjectId && claimedProjectId !== token.projectId) {
    return {
      ok: false,
      status: 403,
      error: WRONG_PROJECT_ERROR,
    };
  }
  if (!(await db.getProjectById(token.projectId))) {
    return {
      ok: false,
      status: 403,
      error: "The project for this API token no longer exists",
    };
  }
  await db.touchApiToken(token.id);
  return { ok: true, projectId: token.projectId };
}

/** The project's "Type" custom field, if it offers an "automated" option (that is how the UI shows a case's type). */
async function findAutomatedTypeFieldId(
  projectId: string
): Promise<string | null> {
  const fields = await db.getCustomFieldsByProject(projectId);
  const field = fields.find(
    f =>
      f.name.toLowerCase() === "type" &&
      (f.options ?? "")
        .split(",")
        .map(o => o.trim())
        .includes("automated")
  );
  return field?.id ?? null;
}

export type IngestOutcome =
  | {
      dryRun: false;
      runId: string;
      runNumber: number;
      executionCount: number;
      createdTestCases: number;
      warnings: string[];
    }
  | {
      dryRun: true;
      executionCount: number;
      createdTestCases: number;
      warnings: string[];
      results: ResultMatch[];
    };

/**
 * Records one run with an execution per result. With dryRun, only reports what would happen (which results link to
 * which cases, how many cases would be created), writing nothing: a safe way to try a pipeline against a real project.
 */
export async function ingestRun(input: {
  projectId: string;
  source: ReporterSource;
  name: string;
  description: string | null;
  results: IngestResult[];
  dryRun?: boolean;
}): Promise<IngestOutcome> {
  if (input.dryRun) {
    const plan = planRun(
      await db.getTestCaseRefsByProject(input.projectId),
      input.results
    );
    return {
      dryRun: true,
      executionCount: plan.executions.length,
      createdTestCases: plan.newCases.length,
      warnings: plan.warnings,
      results: plan.matches.slice(0, MAX_DRY_RUN_RESULTS),
    };
  }

  let warnings: string[] = [];
  const recorded = await db.recordAutomationRun({
    projectId: input.projectId,
    name: input.name,
    description: input.description,
    actor: REPORTER_ACTORS[input.source],
    typeFieldId: await findAutomatedTypeFieldId(input.projectId),
    plan: cases => {
      const plan = planRun(cases, input.results);
      warnings = plan.warnings;
      return plan;
    },
  });
  return { dryRun: false, ...recorded, warnings };
}

/** The JSON both report endpoints answer with. */
export function ingestResponse(req: Request, outcome: IngestOutcome) {
  if (outcome.dryRun) return { success: true, ...outcome };
  return {
    success: true,
    ...outcome,
    runUrl: `${req.protocol}://${req.get("host")}/test-runs/${outcome.runId}`,
  };
}

/** Logs an unexpected failure and answers 503 (lock timeout, worth retrying) or 500. */
export function sendIngestError(
  res: Response,
  source: ReporterSource,
  error: unknown
) {
  if (error instanceof db.ProjectBusyError) {
    res.setHeader("Retry-After", "10");
    return res.status(503).json({ success: false, error: error.message });
  }
  console.error(`[${source} reporter] Error processing results:`, error);
  return res
    .status(500)
    .json({ success: false, error: "Internal server error" });
}

/** "true", "1", "yes" (query strings) → true */
export function isTruthyParam(value: unknown): boolean {
  return (
    typeof value === "string" &&
    ["true", "1", "yes"].includes(value.toLowerCase())
  );
}
