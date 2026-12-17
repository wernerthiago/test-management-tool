import { spawn } from "child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

/**
 * Runs what users run, against the E2E app: the sample Playwright suite with the real reporter, and the upload step
 * of the example Maestro workflow (both shown in Settings > Automation, from integrations/).
 */
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../.."
);

export const PLAYWRIGHT_SAMPLE_CONFIG = path.join(
  root,
  "tests/reporters/playwright/playwright.config.ts"
);
export const MAESTRO_SAMPLE_REPORT = path.join(
  root,
  "tests/reporters/maestro/report.xml"
);
export const MAESTRO_WORKFLOW = path.join(
  root,
  "integrations/maestro/github-actions.yml"
);

type ProcessResult = { code: number | null; output: string };

function run(
  command: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }
) {
  return new Promise<ProcessResult>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", chunk => (output += chunk));
    child.stderr.on("data", chunk => (output += chunk));
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(
        new Error(
          `${command} ${args.join(" ")} did not finish in ${options.timeoutMs} ms:\n${output}`
        )
      );
    }, options.timeoutMs);
    child.on("error", reject);
    child.on("close", code => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

/** This process's environment without the variables Playwright sets for its own workers. */
function cleanEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(TEST_|PW_|PLAYWRIGHT_)/.test(key) || key === "NODE_OPTIONS")
      continue;
    env[key] = value;
  }
  return { ...env, ...extra };
}

/**
 * `playwright test` on tests/reporters/playwright, reporting with integrations/playwright/qualityloom-reporter.ts.
 * The sample fails on purpose, so only the output (the reporter's log lines) tells whether the upload worked.
 */
export function runPlaywrightSample(opts: {
  baseUrl: string;
  token: string;
  runName: string;
  dryRun?: boolean;
}) {
  return run("npx", ["playwright", "test", "-c", PLAYWRIGHT_SAMPLE_CONFIG], {
    cwd: root,
    timeoutMs: 120_000,
    env: cleanEnv({
      QUALITYLOOM_URL: opts.baseUrl,
      QUALITYLOOM_TOKEN: opts.token,
      QUALITYLOOM_RUN_NAME: opts.runName,
      QUALITYLOOM_DRY_RUN: opts.dryRun ? "true" : "",
      // Coloured assertion messages, which the reporter must strip
      FORCE_COLOR: "1",
    }),
  });
}

/** The `run:` script of a step in the example workflow, as a GitHub runner would execute it. */
export function workflowStepScript(stepName: string): string {
  const lines = readFileSync(MAESTRO_WORKFLOW, "utf8").split("\n");
  const start = lines.findIndex(line => line.trim() === `- name: ${stepName}`);
  if (start < 0)
    throw new Error(`No step "${stepName}" in ${MAESTRO_WORKFLOW}`);
  const runLine = lines.findIndex(
    (line, i) => i > start && line.trim() === "run: |"
  );
  const indent = lines[runLine].search(/\S/);
  const script: string[] = [];
  for (const line of lines.slice(runLine + 1)) {
    if (line.trim() && line.search(/\S/) <= indent) break;
    script.push(line.slice(indent + 2));
  }
  return script.join("\n").trim();
}

/**
 * Runs the example workflow's "Upload results to QualityLoom" step with bash and curl, in a directory holding
 * `report` as report.xml (the file `maestro test --format junit --output report.xml` writes).
 */
export async function runMaestroUploadStep(opts: {
  baseUrl: string;
  token: string;
  report?: string;
  refName?: string;
  runNumber?: string;
}) {
  const workspace = mkdtempSync(path.join(os.tmpdir(), "ql-maestro-"));
  try {
    copyFileSync(
      opts.report ?? MAESTRO_SAMPLE_REPORT,
      path.join(workspace, "report.xml")
    );
    const result = await run(
      "bash",
      [
        "-eo",
        "pipefail",
        "-c",
        workflowStepScript("Upload results to QualityLoom"),
      ],
      {
        cwd: workspace,
        timeoutMs: 30_000,
        env: cleanEnv({
          QUALITYLOOM_URL: opts.baseUrl,
          QUALITYLOOM_TOKEN: opts.token,
          GITHUB_REF_NAME: opts.refName ?? "main",
          GITHUB_RUN_NUMBER: opts.runNumber ?? "1",
        }),
      }
    );
    return { ...result, response: parseJson(result.output) };
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

function parseJson(text: string): any {
  const start = text.indexOf("{");
  try {
    return start >= 0 ? JSON.parse(text.slice(start)) : null;
  } catch {
    return null;
  }
}
