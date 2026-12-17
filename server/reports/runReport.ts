// Relative, not "@shared/...": vitest runs this module without the path aliases
import { formatDuration } from "../../shared/format";

/**
 * The HTML report of a test run: one self-contained page (inline CSS, no scripts, no external requests),
 * used both for the "Download HTML" export and for public report links. Every value from the database is
 * escaped, because the page is shown to people who are not signed in.
 */

export const REPORT_STATUSES = [
  "passed",
  "failed",
  "blocked",
  "skipped",
  "not_run",
] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

const STATUS_LABELS: Record<ReportStatus, string> = {
  passed: "Passed",
  failed: "Failed",
  blocked: "Blocked",
  skipped: "Skipped",
  not_run: "Not run",
};

/** Runs created by an automation endpoint carry its name in createdBy; anything else was created by a person. */
const AUTOMATION_SOURCES: Record<string, string> = {
  "playwright-reporter": "Playwright",
  "maestro-reporter": "Maestro",
};

/** Longest error message or comment shown in full; the rest is cut so one huge stack trace cannot bloat the page. */
const MAX_TEXT_LENGTH = 20_000;

export interface RunReportInput {
  project: { name: string };
  run: {
    runNumber: number;
    name: string;
    description: string | null;
    createdBy: string;
    createdAt: Date | null;
    completedAt: Date | null;
  };
  executions: Array<{
    testCaseNumber: number | null;
    title: string | null;
    folderId: string | null;
    status: ReportStatus;
    executedAt: Date | null;
    duration: number | null;
    comment: string | null;
    errorMessage: string | null;
  }>;
  folders: Array<{ id: string; name: string; parentId: string | null }>;
}

export interface RenderOptions {
  /** Product name shown in the page title and footer (VITE_APP_TITLE when rebranded). */
  appTitle: string;
  generatedAt: Date;
}

export interface ReportRow {
  testCaseNumber: number | null;
  title: string;
  folderPath: string | null;
  status: ReportStatus;
  executedAt: Date | null;
  duration: number | null;
  comment: string | null;
  errorMessage: string | null;
}

export interface ReportSummary {
  total: number;
  counts: Record<ReportStatus, number>;
  /** Share of all tests that passed, 0-100 (0 for an empty run). */
  passRate: number;
  /** Tests with a result other than "not run". */
  executed: number;
  /** Sum of recorded durations in ms, or null when no test has one. */
  totalDuration: number | null;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** "Parent / Child" for a folder id; null for cases outside any folder. Guards against parent cycles. */
export function folderPath(
  folderId: string | null,
  folders: RunReportInput["folders"]
): string | null {
  if (!folderId) return null;
  const byId = new Map(folders.map(f => [f.id, f]));
  const names: string[] = [];
  const seen = new Set<string>();
  let current = byId.get(folderId);
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    names.unshift(current.name);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return names.length ? names.join(" / ") : null;
}

/** Failures first, then blocked, then everything else; by test case number within each group. */
const STATUS_RANK: Record<ReportStatus, number> = {
  failed: 0,
  blocked: 1,
  not_run: 2,
  skipped: 2,
  passed: 2,
};

export function buildReportRows(input: RunReportInput): ReportRow[] {
  return input.executions
    .map(e => ({
      testCaseNumber: e.testCaseNumber,
      title: e.title ?? "(deleted test case)",
      folderPath: folderPath(e.folderId, input.folders),
      status: e.status,
      executedAt: e.executedAt,
      duration: e.duration,
      comment: e.comment,
      errorMessage: e.errorMessage,
    }))
    .sort(
      (a, b) =>
        STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
        (a.testCaseNumber ?? Number.MAX_SAFE_INTEGER) -
          (b.testCaseNumber ?? Number.MAX_SAFE_INTEGER)
    );
}

export function summarize(rows: ReportRow[]): ReportSummary {
  const counts = Object.fromEntries(REPORT_STATUSES.map(s => [s, 0])) as Record<
    ReportStatus,
    number
  >;
  let totalDuration: number | null = null;
  for (const row of rows) {
    counts[row.status]++;
    if (row.duration != null)
      totalDuration = (totalDuration ?? 0) + row.duration;
  }
  const total = rows.length;
  return {
    total,
    counts,
    passRate: total ? Math.round((counts.passed / total) * 1000) / 10 : 0,
    executed: total - counts.not_run,
    totalDuration,
  };
}

/** The page has no scripts, so times are shown in UTC rather than the viewer's zone. */
export function formatUtc(date: Date): string {
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function timeTag(date: Date | null): string {
  if (!date) return "—";
  return `<time datetime="${escapeHtml(date.toISOString())}">${escapeHtml(formatUtc(date))}</time>`;
}

function limitText(text: string): string {
  return text.length > MAX_TEXT_LENGTH
    ? `${text.slice(0, MAX_TEXT_LENGTH)}\n… (truncated)`
    : text;
}

export function reportSourceLabel(createdBy: string): string {
  return AUTOMATION_SOURCES[createdBy] ?? "Manual";
}

/** Download name, e.g. "TR-12_Nightly_regression.html". */
export function reportFileName(run: {
  runNumber: number;
  name: string;
}): string {
  const safeName = run.name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // "Regressão" -> "Regressao"
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
  return `TR-${run.runNumber}${safeName ? `_${safeName}` : ""}.html`;
}

function renderRow(row: ReportRow): string {
  const details: string[] = [];
  // Failures are what a reader came for, so their details start open
  const open =
    row.status === "failed" || row.status === "blocked" ? " open" : "";
  if (row.errorMessage) {
    details.push(
      `<details class="detail"${open}><summary>Error</summary><pre>${escapeHtml(limitText(row.errorMessage))}</pre></details>`
    );
  }
  if (row.comment) {
    details.push(
      `<details class="detail"${open}><summary>Comment</summary><pre>${escapeHtml(limitText(row.comment))}</pre></details>`
    );
  }
  const id = row.testCaseNumber != null ? `TC-${row.testCaseNumber}` : "—";
  return `<tr data-status="${row.status}" data-testid="report-row">
<td class="id">${escapeHtml(id)}</td>
<td class="case"><div class="title">${escapeHtml(row.title)}</div>${row.folderPath ? `<div class="folder">${escapeHtml(row.folderPath)}</div>` : ""}${details.join("")}</td>
<td class="status"><span class="badge s-${row.status}" data-testid="report-status">${STATUS_LABELS[row.status]}</span></td>
<td class="num">${row.duration != null ? escapeHtml(formatDuration(row.duration)) : "—"}</td>
<td class="when">${timeTag(row.executedAt)}</td>
</tr>`;
}

export function renderRunReportHtml(
  input: RunReportInput,
  options: RenderOptions
): string {
  const rows = buildReportRows(input);
  const summary = summarize(rows);
  const { run, project } = input;
  const runLabel = `TR-${run.runNumber} ${run.name}`;
  const present = REPORT_STATUSES.filter(s => summary.counts[s] > 0);

  const tiles = [
    `<div class="tile"><div class="label">Total</div><div class="value" data-testid="report-total">${summary.total}</div></div>`,
    ...REPORT_STATUSES.map(
      s =>
        `<div class="tile"><div class="label">${STATUS_LABELS[s]}</div><div class="value s-${s}" data-testid="report-count-${s}">${summary.counts[s]}</div></div>`
    ),
    `<div class="tile"><div class="label">Pass rate</div><div class="value">${summary.passRate}%</div></div>`,
  ].join("");

  const bar = summary.total
    ? `<div class="bar" role="img" aria-label="${escapeHtml(
        present.map(s => `${STATUS_LABELS[s]}: ${summary.counts[s]}`).join(", ")
      )}">${present
        .map(
          s =>
            `<span class="fill-${s}" style="width:${((summary.counts[s] / summary.total) * 100).toFixed(2)}%" title="${STATUS_LABELS[s]}: ${summary.counts[s]}"></span>`
        )
        .join("")}</div>`
    : "";

  // Status filter without JavaScript: radio buttons plus :has(); older browsers simply show every row
  const filters =
    present.length > 1
      ? `<div class="filters" role="radiogroup" aria-label="Filter by status">
<input type="radio" name="status-filter" id="filter-all" checked><label for="filter-all">All (${summary.total})</label>
${present
  .map(
    s =>
      `<input type="radio" name="status-filter" id="filter-${s}"><label for="filter-${s}">${STATUS_LABELS[s]} (${summary.counts[s]})</label>`
  )
  .join("\n")}
</div>`
      : "";
  const filterCss = present
    .map(
      s =>
        `body:has(#filter-${s}:checked) tr[data-status]:not([data-status="${s}"]){display:none}`
    )
    .join("\n");

  const meta = [
    `<span>Project: <strong>${escapeHtml(project.name)}</strong></span>`,
    `<span>Source: ${escapeHtml(reportSourceLabel(run.createdBy))}</span>`,
    `<span>Created ${timeTag(run.createdAt)}</span>`,
    run.completedAt
      ? `<span>Completed ${timeTag(run.completedAt)}</span>`
      : `<span>In progress</span>`,
    `<span>${summary.executed} of ${summary.total} executed</span>`,
    summary.totalDuration != null
      ? `<span>Total duration ${escapeHtml(formatDuration(summary.totalDuration))}</span>`
      : "",
  ]
    .filter(Boolean)
    .join("");

  const table = rows.length
    ? `<div class="table-wrap"><table>
<thead><tr><th scope="col">ID</th><th scope="col">Test case</th><th scope="col">Status</th><th scope="col" class="num">Duration</th><th scope="col">Executed</th></tr></thead>
<tbody>
${rows.map(renderRow).join("\n")}
</tbody>
</table></div>`
    : `<p class="empty">This run has no test cases.</p>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(runLabel)} · ${escapeHtml(options.appTitle)}</title>
<style>
:root{color-scheme:light dark;--bg:#f8fafc;--card:#fff;--text:#0f172a;--muted:#64748b;--border:#e2e8f0;--passed:#15803d;--failed:#dc2626;--blocked:#c2410c;--skipped:#64748b;--not_run:#94a3b8}
@media (prefers-color-scheme:dark){:root{--bg:#0b1120;--card:#111827;--text:#e5e7eb;--muted:#9ca3af;--border:#1f2937;--passed:#4ade80;--failed:#f87171;--blocked:#fb923c;--skipped:#94a3b8;--not_run:#6b7280}}
*{box-sizing:border-box}
body{margin:0;font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--text)}
main{max-width:1120px;margin:0 auto;padding:32px 20px 48px}
.eyebrow{color:var(--muted);font-size:13px}
h1{font-size:26px;line-height:1.25;margin:4px 0 8px;overflow-wrap:anywhere}
.meta{display:flex;flex-wrap:wrap;gap:4px 18px;color:var(--muted);font-size:13px}
.meta strong{color:var(--text);font-weight:600}
.description{white-space:pre-wrap;margin:12px 0 0;overflow-wrap:anywhere}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:12px;margin:24px 0 14px}
.tile{background:var(--card);border:1px solid var(--border);border-radius:10px;padding:12px 14px}
.tile .label{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.tile .value{font-size:24px;font-weight:650;font-variant-numeric:tabular-nums}
.bar{display:flex;gap:2px;height:10px;border-radius:999px;overflow:hidden;background:var(--border)}
.bar span{display:block;height:100%}
.fill-passed{background:var(--passed)}.fill-failed{background:var(--failed)}.fill-blocked{background:var(--blocked)}.fill-skipped{background:var(--skipped)}.fill-not_run{background:var(--not_run)}
.s-passed{color:var(--passed)}.s-failed{color:var(--failed)}.s-blocked{color:var(--blocked)}.s-skipped{color:var(--skipped)}.s-not_run{color:var(--not_run)}
.filters{display:flex;flex-wrap:wrap;gap:8px;margin:28px 0 12px}
.filters input{position:absolute;opacity:0;pointer-events:none}
.filters label{border:1px solid var(--border);border-radius:999px;padding:4px 12px;cursor:pointer;background:var(--card);font-size:13px}
.filters input:checked+label{background:var(--text);color:var(--bg);border-color:var(--text)}
.filters input:focus-visible+label{outline:2px solid #3b82f6;outline-offset:2px}
.table-wrap{overflow-x:auto;background:var(--card);border:1px solid var(--border);border-radius:10px;margin-top:16px}
.filters+.table-wrap{margin-top:0}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--border);vertical-align:top}
tbody tr:last-child td{border-bottom:0}
th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);font-weight:600}
.id{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap}
.title{overflow-wrap:anywhere}
.folder{color:var(--muted);font-size:12px}
.badge{display:inline-flex;align-items:center;gap:6px;font-weight:600;font-size:12px;white-space:nowrap}
.badge::before{content:"";width:8px;height:8px;border-radius:50%;background:currentColor}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.when{white-space:nowrap;color:var(--muted);font-size:13px}
.detail{margin-top:6px}
.detail summary{cursor:pointer;color:var(--muted);font-size:12px}
pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:8px 10px;font:12px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;margin:6px 0 0;max-height:320px;overflow:auto}
.empty{color:var(--muted);margin-top:24px}
footer{color:var(--muted);font-size:12px;margin-top:24px}
${filterCss}
@media (max-width:640px){
thead{display:none}
table,tbody,td{display:block;width:100%}
tbody tr{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;padding:12px 14px;border-bottom:1px solid var(--border)}
tbody tr:last-child{border-bottom:0}
td{padding:0;border:0}
td.id{grid-row:1;grid-column:1}
td.status{grid-row:1;grid-column:2;text-align:right}
td.case{grid-row:2;grid-column:1/-1}
td.num{grid-row:3;grid-column:1;text-align:left;color:var(--muted);font-size:13px}
td.when{grid-row:3;grid-column:2;text-align:right}
}
@media print{:root{--bg:#fff;--card:#fff;--text:#000;--border:#ccc}.filters{display:none}pre{max-height:none}tr{break-inside:avoid}main{padding:0}}
</style>
</head>
<body>
<main>
<header>
<div class="eyebrow">Test run report</div>
<h1 data-testid="report-title">${escapeHtml(runLabel)}</h1>
<div class="meta">${meta}</div>
${run.description ? `<p class="description">${escapeHtml(run.description)}</p>` : ""}
</header>
<section aria-label="Summary">
<div class="tiles">${tiles}</div>
${bar}
</section>
<section aria-label="Results">
${filters}
${table}
</section>
<footer>Generated by ${escapeHtml(options.appTitle)} on ${timeTag(options.generatedAt)}. Times are in UTC.</footer>
</main>
</body>
</html>
`;
}
