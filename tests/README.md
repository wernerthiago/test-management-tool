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
- Unit tests run with `pnpm test` (vitest, no database or browser needed) and live next to the code as `server/**/*.test.ts`, e.g. the HTML report renderer in `server/reports/runReport.test.ts`.
- Add `data-testid` attributes to UI components as you write POM tests.
