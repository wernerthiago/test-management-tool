import { spawn } from "child_process";
import {
  accessSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

/**
 * Runs what users run, against the E2E app: real Playwright tests with the real reporter, real Maestro flows, and
 * the upload step of the example Maestro workflow (the reporter and the workflow are shown in Settings > Automation,
 * from integrations/). Both sample suites test the sign-in page of the QualityLoom they report to, so they need no
 * other app. Also used by `pnpm test:reporters` (tests/reporters/send-samples.ts).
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
export const MAESTRO_FLOWS = path.join(root, "tests/reporters/maestro/flows");
/** Where runMaestroFlows writes the report and Maestro's debug output (CI keeps test-results/ as an artifact) */
export const MAESTRO_OUTPUT = path.join(root, "test-results/maestro-sample");
export const MAESTRO_INSTALL_HINT =
  'Install Maestro (needs Java 17+ and Chrome): curl -fsSL "https://get.maestro.mobile.dev" | bash';

type ProcessResult = { code: number | null; output: string };

function run(
  command: string,
  args: string[],
  options: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    timeoutMs: number;
    onOutput?: (chunk: string) => void;
  }
) {
  return new Promise<ProcessResult>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const collect = (chunk: Buffer) => {
      output += chunk;
      options.onOutput?.(chunk.toString());
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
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

/**
 * This process's environment without the variables Playwright sets for its own workers (TEST_WORKER_INDEX,
 * PLAYWRIGHT_TEST, ...) and this suite's PW_WORKER_INDEX. Other PLAYWRIGHT_* variables are the user's settings, such
 * as PLAYWRIGHT_BROWSERS_PATH (set in Playwright's Docker images), which the sample run needs to find its browser.
 */
function cleanEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (
      /^(TEST_|PW_)/.test(key) ||
      key === "PLAYWRIGHT_TEST" ||
      key === "NODE_OPTIONS"
    )
      continue;
    env[key] = value;
  }
  return { ...env, ...extra };
}

/**
 * `playwright test` on tests/reporters/playwright, reporting with integrations/playwright/qualityloom-reporter.ts:
 * browser tests of the sign-in page at `baseUrl`, which is also where the results go. The sample fails on purpose,
 * so only the output (the reporter's log lines) tells whether the upload worked.
 */
export function runPlaywrightSample(opts: {
  baseUrl: string;
  token: string;
  runName: string;
  dryRun?: boolean;
  onOutput?: (chunk: string) => void;
}) {
  return run("npx", ["playwright", "test", "-c", PLAYWRIGHT_SAMPLE_CONFIG], {
    cwd: root,
    timeoutMs: 120_000,
    onOutput: opts.onOutput,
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

/** The Maestro CLI: $MAESTRO_BIN, `maestro` on the PATH, or where its installer puts it (~/.maestro/bin); null if none. */
export function findMaestro(): string | null {
  const candidates = [
    process.env.MAESTRO_BIN,
    ...(process.env.PATH ?? "")
      .split(path.delimiter)
      .filter(Boolean)
      .map(dir => path.join(dir, "maestro")),
    path.join(os.homedir(), ".maestro", "bin", "maestro"),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // not there, or not executable
    }
  }
  return null;
}

/**
 * `maestro test` on tests/reporters/maestro/flows: web flows that test the sign-in page at `appUrl` in headless Chrome.
 * Writes the JUnit report (`report`, null if Maestro wrote none) and Maestro's debug output (logs, screenshots of the
 * failure) to MAESTRO_OUTPUT. One flow fails on purpose, so Maestro exits with 1 when everything worked.
 */
export async function runMaestroFlows(opts: {
  maestro: string;
  appUrl: string;
  onOutput?: (chunk: string) => void;
}) {
  rmSync(MAESTRO_OUTPUT, { recursive: true, force: true });
  mkdirSync(MAESTRO_OUTPUT, { recursive: true });
  const report = path.join(MAESTRO_OUTPUT, "report.xml");
  const result = await run(
    opts.maestro,
    [
      "test",
      "--headless",
      "--no-ansi",
      "-e",
      `QUALITYLOOM_URL=${opts.appUrl.replace(/\/+$/, "")}`,
      "--format",
      "junit",
      "--output",
      report,
      "--debug-output",
      path.join(MAESTRO_OUTPUT, "debug"),
      "--flatten-debug-output",
      MAESTRO_FLOWS,
    ],
    {
      cwd: root,
      timeoutMs: 240_000,
      onOutput: opts.onOutput,
      env: cleanEnv({
        MAESTRO_CLI_NO_ANALYTICS: "1",
        MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: "true",
      }),
    }
  );
  return { ...result, report: existsSync(report) ? report : null };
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
  /** TZ of the runner (what `date +%z` in the step prints); default: this machine's */
  timeZone?: string;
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
          ...(opts.timeZone ? { TZ: opts.timeZone } : {}),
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
