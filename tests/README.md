Playwright E2E tests

How to run locally

1. Start MySQL using docker-compose from project root (no other services are needed):

```bash
docker-compose up -d db
```

2. Install dependencies:

```bash
pnpm install
```

3. Install Playwright browsers:

```bash
npx playwright install --with-deps chromium
```

4. Run the tests:

```bash
pnpm test:e2e
```

Notes
- Global setup (`tests/e2e/global-setup.ts`) creates a fresh database for the run (connecting to MySQL as `root` with `DB_ROOT_PASSWORD`, default `root_password`), starts the app as a single process (`node --import tsx server/_core/index.ts`), which applies the migrations itself, and waits for `/health`. `global-teardown.ts` stops the app with SIGTERM, waits for it to exit and release its port (killing it if it has not stopped after 15s), then drops the database this run created, also when setup failed part way. If setup fails, or the test runner exits without running teardown, the app is killed too.
- The test app listens on port 3000 + `PW_WORKER_INDEX` (default 0, so 3000). If that port is busy, for example because `pnpm dev` is running, setup fails with a clear error instead of testing the wrong server, and leaves any run already in progress alone. Stop `pnpm dev`, or run `PW_WORKER_INDEX=10 pnpm test:e2e` to use port 3010. The app is only left running if the Playwright process alone was killed (e.g. `kill -9 <pid>`); `lsof -iTCP:3000 -sTCP:LISTEN` shows what holds the port.
- There is no auth bypass. Tests sign in with real session cookies via `utils.signInAs(page, userId)` from `tests/e2e/testUtils.ts`.
- Login and password change flows are covered in `tests/e2e/auth.spec.ts`; the admin panel in `tests/e2e/admin.spec.ts`; HTML run reports and public report links in `tests/e2e/sharing.spec.ts`.
- Automation results: `tests/e2e/reporter.spec.ts` (Playwright) and `tests/e2e/maestro.spec.ts` (Maestro). Besides calling the endpoints directly, they run what users run (`tests/e2e/reporterSamples.ts`), then check the run in the database and on its run page: `npx playwright test` on the browser tests in `tests/reporters/playwright` with the real reporter from `integrations/playwright/`, and `maestro test` on the web flows in `tests/reporters/maestro/flows` followed by the upload step of `integrations/maestro/github-actions.yml` (`bash` and `curl`). Both sample suites test the sign-in page of the E2E app itself, and fail one test on purpose. They need `npx` and `curl`, and the Maestro run needs the [Maestro CLI](https://docs.maestro.dev) (Java 17+, Google Chrome): `curl -fsSL "https://get.maestro.mobile.dev" | bash`. Without Maestro that one test is skipped locally; CI installs it, and with `CI` set the test fails instead. Maestro looks for `maestro` on the `PATH`, in `~/.maestro/bin`, or at `MAESTRO_BIN`, and writes its report and debug output (screenshots, logs) to `test-results/maestro-sample/`. Selenium, which Maestro uses to drive Chrome, takes the first `chromedriver` on the `PATH`: if one for another Chrome version is there, the flows fail with "This version of ChromeDriver only supports Chrome version ...".
- Unit tests run with `pnpm test` (vitest, no database or browser needed) and live next to the code as `server/**/*.test.ts`, e.g. the HTML report renderer in `server/reports/runReport.test.ts`.
- Add `data-testid` attributes to UI components as you write POM tests.

Trying the integrations against a running instance

`pnpm test:reporters` runs the same sample suites against any QualityLoom (default `http://localhost:3000`) and sends their results to it with a project API token; use a scratch project. The Playwright tests need Playwright's Chromium (`npx playwright install chromium`); the Maestro flows run when Maestro is installed, otherwise the hand-written `tests/reporters/maestro/report.xml` is uploaded instead:

```bash
QUALITYLOOM_URL=http://localhost:3000 QUALITYLOOM_TOKEN=qlt_... pnpm test:reporters
```

Options: `--playwright` or `--maestro [report.xml]` to send only one (the latter uploads your own Maestro report when given one, instead of running the flows), `--dry-run` to only show how results would be matched. It exits with an error if an upload fails.
