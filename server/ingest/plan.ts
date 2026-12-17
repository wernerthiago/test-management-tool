/**
 * Turns automation results (from any reporter) into the cases and executions of one test run.
 * Pure: no database access, so the matching rules are unit tested (plan.test.ts).
 */
import { nanoid } from "nanoid";
import type {
  AutomationRunPlan,
  ExecutionStatus,
  TestCasePriority,
  TestCaseRef,
} from "../db";

export const EXECUTION_STATUSES = [
  "not_run",
  "passed",
  "failed",
  "blocked",
  "skipped",
] as const;
export const TEST_CASE_PRIORITIES = [
  "low",
  "medium",
  "high",
  "critical",
] as const;

/** Most results accepted in one upload */
export const MAX_RESULTS = 10_000;
/** Column sizes: testCases.title is VARCHAR(500), testRuns.name VARCHAR(255) */
export const MAX_TITLE_LENGTH = 500;
export const MAX_RUN_NAME_LENGTH = 255;
/** TEXT columns hold 65,535 bytes; 16,000 characters fit even when every one takes 4 bytes in UTF-8 */
export const MAX_TEXT_LENGTH = 16_000;
/** Most warnings returned to the reporter */
export const MAX_WARNINGS = 50;
/** Most per-result lines returned by a dry run */
export const MAX_DRY_RUN_RESULTS = 1_000;

export type IngestResult = {
  /** The test's own title */
  title: string;
  /** Groups the test is in, outermost first (Playwright's describe blocks); they prefix the case title */
  suitePath?: string[] | null;
  status: ExecutionStatus;
  durationMs?: number | null;
  errorMessage?: string | null;
  comment?: string | null;
  /** Explicit link (Maestro's testCaseId property, a Playwright annotation); wins over a TC-n in the title */
  testCaseNumber?: number | null;
  /** Priority of the case if it has to be created */
  priority?: TestCasePriority | null;
};

export type ResultMatch = {
  title: string;
  status: ExecutionStatus;
  /** "TC-12" for an existing case, null when a new case is created for it */
  testCase: string | null;
  matchedBy: "reference" | "title" | "created";
};

export type RunPlan = AutomationRunPlan & {
  matches: ResultMatch[];
  warnings: string[];
};

const ANSI_ESCAPE = /\u001b\[[0-9;]*[A-Za-z]/g;
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const TITLE_REFERENCE = /TC-(\d+)/;
/** Between a test's describe blocks and its title in a case title, as Playwright prints them: "Login › works" */
export const SUITE_SEPARATOR = " › ";

/** Cuts text to `max` characters, marking the cut. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const marker = "… (truncated)";
  return text.slice(0, Math.max(0, max - marker.length)) + marker;
}

/** Trimmed text without terminal colour codes or control characters, cut to `max`; null when empty. */
export function cleanText(
  value: unknown,
  max = MAX_TEXT_LENGTH
): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(ANSI_ESCAPE, "").replace(CONTROL_CHARS, "").trim();
  return text ? truncate(text, max) : null;
}

function singleLine(value: string): string {
  return value
    .replace(ANSI_ESCAPE, "")
    .replace(CONTROL_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A single-line title: whitespace collapsed, cut to the column size. */
export function cleanTitle(value: string): string {
  return truncate(singleLine(value) || "(untitled)", MAX_TITLE_LENGTH);
}

/** The case title of a test: its describe blocks, then its own title ("Login › works"), cut to the column size. */
export function caseTitle(title: string, suitePath?: string[] | null): string {
  const parts = (suitePath ?? []).map(singleLine).filter(Boolean);
  return truncate(
    [...parts, singleLine(title) || "(untitled)"].join(SUITE_SEPARATOR),
    MAX_TITLE_LENGTH
  );
}

/** "TC-12", "tc-12" or "12" → 12; anything else → null. */
export function parseTestCaseReference(value: unknown): number | null {
  if (typeof value === "number")
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  if (typeof value !== "string") return null;
  const match = /^\s*(?:TC-)?(\d{1,9})\s*$/i.exec(value);
  const number = match ? Number(match[1]) : 0;
  return number > 0 ? number : null;
}

/** The first "TC-<n>" anywhere in a title (the rule the Playwright reporter has always used). */
export function findTestCaseReferenceInTitle(title: string): number | null {
  const match = TITLE_REFERENCE.exec(title);
  return match ? parseTestCaseReference(match[1]) : null;
}

/** Milliseconds as a non-negative integer that fits the INT column, or null. */
export function cleanDuration(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
    return null;
  return Math.min(Math.round(value), 2_147_483_647);
}

/**
 * Links each result to a case of the project, in this order:
 * 1. its explicit reference (testCaseNumber), 2. a "TC-<n>" in its own title (not in its describe blocks), 3. a case
 * with exactly its case title, describe blocks included (the newest, if several), 4. for a test in describe blocks, a
 * case with just its own title, as reporters named cases before they sent describe blocks; but not when another test
 * of this upload that is matched by title has the same own title in other describe blocks (or none): then nobody can
 * tell whose history that case holds, so this one gets a new case and a warning, 5. a new automated case, shared by
 * every result with that case title in this upload (the same test in several browsers or on several devices).
 * A reference to a case that does not exist falls through to the title rules and adds a warning.
 */
export function planRun(
  cases: TestCaseRef[],
  results: IngestResult[],
  newId: () => string = nanoid
): RunPlan {
  const byNumber = new Map<number, TestCaseRef>();
  const byTitle = new Map<string, TestCaseRef>();
  for (const c of cases) {
    byNumber.set(c.testCaseNumber, c);
    if (!byTitle.has(c.title)) byTitle.set(c.title, c);
  }

  const created = new Map<string, AutomationRunPlan["newCases"][number]>();
  const plan: RunPlan = {
    newCases: [],
    executions: [],
    matches: [],
    warnings: [],
  };
  const warn = (message: string) => {
    if (plan.warnings.length < MAX_WARNINGS && !plan.warnings.includes(message))
      plan.warnings.push(message);
  };

  const resolved = results.map(result => {
    const ownTitle = cleanTitle(result.title);
    const reference =
      result.testCaseNumber ?? findTestCaseReferenceInTitle(ownTitle);
    return {
      result,
      ownTitle,
      title: caseTitle(result.title, result.suitePath),
      reference,
      referenced: reference != null ? byNumber.get(reference) : undefined,
    };
  });
  // Case titles of the tests matched by title, per own title: when "works" is both "Login › works" and
  // "Search › works", neither may take over a case named just "works"
  const titlesByOwnTitle = new Map<string, Set<string>>();
  for (const r of resolved) {
    if (r.referenced) continue;
    const titles = titlesByOwnTitle.get(r.ownTitle) ?? new Set<string>();
    titles.add(r.title);
    titlesByOwnTitle.set(r.ownTitle, titles);
  }

  for (const { result, ownTitle, title, reference, referenced } of resolved) {
    let testCase = referenced;
    let matchedBy: ResultMatch["matchedBy"] = "reference";

    if (reference != null && !testCase)
      warn(
        `TC-${reference} (from "${title}") does not exist in this project; matched by title instead`
      );
    if (!testCase) {
      matchedBy = "title";
      testCase = byTitle.get(title);
      const ownTitleCase = byTitle.get(ownTitle);
      if (!testCase && title !== ownTitle && ownTitleCase) {
        const sharing = titlesByOwnTitle.get(ownTitle)!.size;
        if (sharing === 1) testCase = ownTitleCase;
        else
          warn(
            `"${title}" gets a new case rather than TC-${ownTitleCase.testCaseNumber} "${ownTitle}": ${sharing} tests in this upload are titled "${ownTitle}". Link the right one to TC-${ownTitleCase.testCaseNumber} to keep its history there`
          );
      }
    }

    let testCaseId: string;
    if (testCase) {
      testCaseId = testCase.id;
    } else {
      matchedBy = "created";
      let newCase = created.get(title);
      if (!newCase) {
        newCase = { id: newId(), title, priority: result.priority ?? "medium" };
        created.set(title, newCase);
        plan.newCases.push(newCase);
      }
      testCaseId = newCase.id;
    }

    plan.executions.push({
      testCaseId,
      status: result.status,
      duration: cleanDuration(result.durationMs),
      comment: cleanText(result.comment),
      errorMessage: cleanText(result.errorMessage),
    });
    plan.matches.push({
      title,
      status: result.status,
      testCase: testCase ? `TC-${testCase.testCaseNumber}` : null,
      matchedBy,
    });
  }
  return plan;
}
