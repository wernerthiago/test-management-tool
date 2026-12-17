/**
 * Sends real automation results to a QualityLoom instance, through the same code users run:
 * - Playwright: runs the browser tests in tests/reporters/playwright (pass, fail, retry, timeout, skip, describe
 *   blocks, a second project) against the instance's sign-in page, with integrations/playwright/qualityloom-reporter.ts
 *   (needs Playwright's Chromium)
 * - Maestro: runs the web flows in tests/reporters/maestro/flows against the same page when Maestro is installed, and
 *   uploads the JUnit report it writes to /api/maestro/report. Without Maestro, or given a report file, it uploads
 *   that file instead (default: the hand-written tests/reporters/maestro/report.xml)
 *
 *   QUALITYLOOM_TOKEN=qlt_... pnpm test:reporters [--playwright | --maestro [report.xml]] [--dry-run]
 *
 * QUALITYLOOM_URL defaults to http://localhost:3000. Use a token of a scratch project: the samples link to TC-1..TC-3
 * when they exist and create cases for the others. Exits 1 if an upload fails.
 */
import { readFileSync } from "fs";
import path from "path";
import {
  MAESTRO_INSTALL_HINT,
  MAESTRO_SAMPLE_REPORT,
  findMaestro,
  runMaestroFlows,
  runPlaywrightSample,
} from "../e2e/reporterSamples";

const args = process.argv.slice(2).filter(a => a !== "--");
const dryRun = args.includes("--dry-run");
const onlyPlaywright = args.includes("--playwright");
const maestroIndex = args.indexOf("--maestro");
const onlyMaestro = maestroIndex >= 0;
const maestroArg = onlyMaestro ? args[maestroIndex + 1] : undefined;
const givenReport =
  maestroArg && !maestroArg.startsWith("--")
    ? path.resolve(process.cwd(), maestroArg)
    : null;

const url = (process.env.QUALITYLOOM_URL || "http://localhost:3000").replace(
  /\/+$/,
  ""
);
const token = process.env.QUALITYLOOM_TOKEN ?? "";
const stamp = new Date().toISOString();
const print = (chunk: string) => process.stdout.write(chunk);

async function sendPlaywrightSample(): Promise<boolean> {
  console.log(
    `\n▶ Playwright tests of ${url}/login → ${url}/api/playwright/report${dryRun ? " (dry run)" : ""}`
  );
  const { output } = await runPlaywrightSample({
    baseUrl: url,
    token,
    runName: `Reporter sample (Playwright) - ${stamp}`,
    dryRun,
    onOutput: print,
  });
  // The sample fails on purpose, so Playwright's exit code says nothing: the reporter's own log line does
  return /\[QualityLoom\] (Recorded|Dry run)/.test(output);
}

/** The report to upload: the one given, else one written by running the flows, else the hand-written sample. */
async function maestroReport(): Promise<{ file: string; source: string } | null> {
  if (givenReport) return { file: givenReport, source: "your report" };
  const maestro = findMaestro();
  if (!maestro) {
    console.log(
      `\nMaestro is not installed: uploading the hand-written sample report instead. ${MAESTRO_INSTALL_HINT}`
    );
    return { file: MAESTRO_SAMPLE_REPORT, source: "sample report" };
  }
  console.log(`\n▶ Maestro flows on ${url}/login (headless Chrome)`);
  const { report } = await runMaestroFlows({
    maestro,
    appUrl: url,
    onOutput: print,
  });
  if (!report) {
    console.error("Maestro wrote no report; see its output above.");
    return null;
  }
  return { file: report, source: "Maestro's report" };
}

async function sendMaestroReport(): Promise<boolean> {
  const report = await maestroReport();
  if (!report) return false;
  console.log(
    `\n▶ ${report.source} ${path.relative(process.cwd(), report.file)} → ${url}/api/maestro/report${dryRun ? " (dry run)" : ""}`
  );
  const query = new URLSearchParams({
    runName: `Reporter sample (Maestro) - ${stamp}`,
  });
  if (dryRun) query.set("dryRun", "true");
  try {
    const res = await fetch(`${url}/api/maestro/report?${query}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/xml",
      },
      body: readFileSync(report.file),
    });
    const body = await res.json().catch(() => ({}));
    console.log(`HTTP ${res.status}`, JSON.stringify(body, null, 2));
    return res.ok;
  } catch (error) {
    console.error(`Could not reach ${url}: ${(error as Error).message}`);
    return false;
  }
}

async function main() {
  if (!token) {
    console.error(
      "Set QUALITYLOOM_TOKEN to a project API token (Settings > Automation), preferably for a scratch project."
    );
    process.exit(2);
  }
  const outcomes: Array<[string, boolean]> = [];
  if (!onlyMaestro) outcomes.push(["Playwright", await sendPlaywrightSample()]);
  if (!onlyPlaywright) outcomes.push(["Maestro", await sendMaestroReport()]);

  console.log("\nSummary");
  for (const [name, ok] of outcomes)
    console.log(
      `  ${ok ? "✓" : "✗"} ${name} ${ok ? (dryRun ? "matched (nothing recorded)" : "recorded") : "upload failed"}`
    );
  if (!dryRun && outcomes.some(([, ok]) => ok))
    console.log(`  Open ${url}/test-runs to see the runs.`);
  process.exit(outcomes.every(([, ok]) => ok) ? 0 : 1);
}

main();
