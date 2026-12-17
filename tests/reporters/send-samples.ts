/**
 * Sends sample automation results to a QualityLoom instance, through the same code users run:
 * - Playwright: runs tests/reporters/playwright (pass, fail, retry, timeout, skip) with integrations/playwright/qualityloom-reporter.ts
 * - Maestro: uploads a Maestro JUnit report (tests/reporters/maestro/report.xml, or your own) to /api/maestro/report
 *
 *   QUALITYLOOM_TOKEN=qlt_... pnpm test:reporters [--playwright | --maestro [report.xml]] [--dry-run]
 *
 * QUALITYLOOM_URL defaults to http://localhost:3000. Use a token of a scratch project: the samples link to TC-1..TC-3
 * when they exist and create cases named "Sample: ...". Exits 1 if an upload fails.
 */
import { spawn } from "child_process";
import { readFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");

const args = process.argv.slice(2).filter(a => a !== "--");
const dryRun = args.includes("--dry-run");
const onlyPlaywright = args.includes("--playwright");
const maestroIndex = args.indexOf("--maestro");
const onlyMaestro = maestroIndex >= 0;
const maestroArg = onlyMaestro ? args[maestroIndex + 1] : undefined;
const maestroReport =
  maestroArg && !maestroArg.startsWith("--")
    ? path.resolve(process.cwd(), maestroArg)
    : path.join(here, "maestro/report.xml");

const url = (process.env.QUALITYLOOM_URL || "http://localhost:3000").replace(
  /\/+$/,
  ""
);
const token = process.env.QUALITYLOOM_TOKEN;
const stamp = new Date().toISOString();

function sendPlaywrightSample(): Promise<boolean> {
  console.log(
    `\n▶ Playwright sample → ${url}/api/playwright/report${dryRun ? " (dry run)" : ""}`
  );
  return new Promise(resolve => {
    const child = spawn(
      "npx",
      [
        "playwright",
        "test",
        "-c",
        path.join(here, "playwright/playwright.config.ts"),
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          QUALITYLOOM_URL: url,
          QUALITYLOOM_RUN_NAME: `Reporter sample (Playwright) - ${stamp}`,
          QUALITYLOOM_DRY_RUN: dryRun ? "true" : "",
        },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    let output = "";
    child.stdout.on("data", chunk => {
      output += chunk;
      process.stdout.write(chunk);
    });
    child.stderr.on("data", chunk => {
      output += chunk;
      process.stderr.write(chunk);
    });
    // The sample fails on purpose, so Playwright's exit code says nothing: the reporter's own log line does
    child.on("close", () =>
      resolve(/\[QualityLoom\] (Recorded|Dry run)/.test(output))
    );
  });
}

async function sendMaestroSample(): Promise<boolean> {
  console.log(
    `\n▶ Maestro report ${path.relative(process.cwd(), maestroReport)} → ${url}/api/maestro/report${dryRun ? " (dry run)" : ""}`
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
      body: readFileSync(maestroReport),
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
  if (!onlyPlaywright) outcomes.push(["Maestro", await sendMaestroSample()]);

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
