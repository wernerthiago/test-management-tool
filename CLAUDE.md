# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Package manager is **pnpm** (Node 22+, pinned via `packageManager`). MySQL 8 is the only external dependency.

```bash
pnpm install
docker-compose up -d db          # local MySQL (docker-compose up -d also builds/runs the app image)
pnpm dev                          # tsx watch server/_core/index.ts — Express + Vite middleware on :3000 (exits if the port is busy)
pnpm check                        # tsc --noEmit (the only static check; there is no linter)
pnpm format                       # prettier --write .
pnpm build                        # vite build -> dist/public, esbuild server -> dist/index.js
pnpm start                        # run production build
pnpm db:push                      # after editing drizzle/schema.ts: drizzle-kit generate && migrate (needs DATABASE_URL)
```

Tests:

```bash
pnpm test                                        # vitest — unit tests, only server/**/*.test.ts|*.spec.ts (no DB needed)
npx playwright install --with-deps chromium      # once
pnpm test:e2e                                    # Playwright E2E (headless chromium)
pnpm test:e2e tests/e2e/testcases.spec.ts        # single spec file
pnpm test:e2e -g "test title substring"          # single test by name
pnpm test:e2e:headed
QUALITYLOOM_TOKEN=qlt_... pnpm test:reporters   # run the sample Playwright tests + Maestro flows against a running instance (QUALITYLOOM_URL, default :3000) and send it their results
```

E2E needs MySQL reachable as **root** (`DB_ROOT_PASSWORD`, default `root_password`; `DB_HOST`/`DB_PORT`/`DB_USER`/`DB_PASSWORD` also read). `tests/e2e/global-setup.ts` creates a fresh uniquely-named database, spawns the app itself (`node --import tsx server/_core/index.ts`, `NODE_ENV=development`; the app migrates the DB on start) on port `3000 + PW_WORKER_INDEX` and waits on `/health`. It refuses to start if that port is busy, so stop `pnpm dev` first or run `PW_WORKER_INDEX=10 pnpm test:e2e`. Setup hands teardown the app's PID and the database name in memory (`process.env.E2E_APP_PID` / `E2E_DB_NAME`: Playwright runs both hooks in its runner process, and runs teardown even when setup fails), not through files in the checkout that another run may own. Teardown drops only that database and SIGTERMs that PID, then waits for the port to free, so the PID must be the server itself: don't spawn it through `npx tsx` or the tsx CLI, whose wrapper process would be killed while the server kept the port. There is no auth bypass: tests create users with `utils.createTestUser(...)` and sign in with `utils.signInAs(page, userId)` (session cookie). Root `playwright.config.ts` just re-exports `tests/playwright.config.ts`.

## Architecture

Single-process full-stack TypeScript app: one Express server (`server/_core/index.ts`) serves the API and the React SPA (Vite middleware in dev, static `dist/public` in prod).

- **`client/`** — React 19 + Wouter routing (`client/src/App.tsx`) + Tailwind 4 + shadcn/ui (`client/src/components/ui/` is generated shadcn code). Pages live in `client/src/pages/`. Data access is via tRPC React Query hooks (`client/src/lib/trpc.ts`), which imports the `AppRouter` **type** directly from `server/routers.ts` — so server procedure changes are type-checked against the client by `pnpm check`. The currently selected project is kept client-side in `localStorage["selectedProjectId"]` and passed as `projectId` input to procedures.
- **`server/routers.ts`** — the tRPC `appRouter` (namespaces: `auth`, `admin`, `apiTokens`, `teams`, `projects`, `folders`, `customFields`, `testCases`, `testRuns`, `reportShares`, `analytics`). Procedures use `publicProcedure` / `authedProcedure` / `protectedProcedure` / `adminProcedure` from `server/_core/trpc.ts` (superjson transformer). Inputs are validated with zod.
- **`server/db.ts`** — all Drizzle queries as plain exported functions; routers call `db.*`, not Drizzle directly. Per-project sequential identifiers (`testCaseNumber` → `TC-#`, `runNumber` → `TR-#`) are computed here on insert. There are no foreign keys, so deletes cascade in code: `deleteProject` / `deleteTestRun` / `deleteTestCase` remove the dependent rows in one transaction through `deleteTestRunsWhere` / `deleteTestCasesWhere`; `deleteCustomField` deletes the field's values; `deleteUser` deletes the user's sessions; `deleteFolder` moves the folder's test cases and subfolders to its parent folder (or the root). A new table that belongs to a project, run, test case, folder or custom field must be handled there too (`reportShares` is, by run and by project). Teams are the exception: `deleteTeam` refuses while the team has projects (`projects.teamId`, nullable: null = no team), and creating a project in a team or moving one into it takes a shared lock on the team row (`lockTeam`) so it cannot race with that delete. Delete dependent rows by id lists, not `WHERE x IN (SELECT ...)`, which MySQL runs as a locking scan of the whole child table (deadlocks).
- **Plain Express routers** (not tRPC) mounted in `server/_core/index.ts`. The app-wide body parser is JSON only, 1 MB; the two report endpoints are mounted before it and read their own bodies (up to 50 MB) only after the API token is checked:
  - `/api/playwright/report` (`server/playwrightReporter.ts`, JSON) and `/api/maestro/report` (`server/maestroReporter.ts`, raw JUnit XML body parsed by `server/ingest/junit.ts`; the Playwright body is mapped by `server/ingest/playwright.ts`) — ingest automation results. Both require `Authorization: Bearer <token>`: per-project API tokens (`apiTokens` table, SHA-256 hash only, `server/utils/apiToken.ts`) managed through the `apiTokens` tRPC router and Settings > Automation. The token determines the project. Shared core in `server/ingest/`: `plan.ts` (pure, unit tested) matches results to cases (explicit reference → `TC-<n>` in the test's own title → exact title, describe blocks included (`Login › works`) → for tests in describe blocks, a case named by the own title alone, as older reporters created them, unless another test of the upload shares that own title → auto-create, Type custom field = automated; the same test in several Playwright projects or devices is one case with a result each, its comment naming the project/device) and `db.recordAutomationRun` writes the run in one transaction under a per-project MySQL `GET_LOCK` on its own connection, so TC/TR numbers stay unique. `?dryRun=true` returns the matches without writing.
  - The code users copy lives in `integrations/` (the Playwright reporter, an example Maestro GitHub Actions workflow); Settings imports those files with `?raw`, and E2E runs them for real through `tests/e2e/reporterSamples.ts` with the sample suites in `tests/reporters/`: Playwright browser tests and Maestro web flows (real `maestro test`, headless Chrome) of the app's own sign-in page, each failing one test on purpose, then checks the recorded run in the DB and on its run page. The Maestro test needs the Maestro CLI (Java 17+, Chrome); it is skipped locally without it, and CI installs it (with `CI` set it fails instead of skipping). `pnpm test:reporters` runs the same samples against any instance.
  - `/api/auth/login` (`server/authRouter.ts`) — password login (rate limited per IP; per-account lockout in `users.failedLoginCount`/`lockedUntil`, rules in `server/utils/loginLockout.ts`, also counting wrong current passwords in `auth.changePassword`; one message for wrong, locked and unknown; an unknown login is still compared against a dummy bcrypt hash so timing does not reveal accounts), starts a session. Also holds `ensureDefaultAdmin()`.
  - `/share/runs/:token` (`server/shareRouter.ts`) — public, read-only HTML report of a test run (no login; rate limited; strict CSP, `noindex`). Links live in the `reportShares` table (one per run, token stored as is so it can be copied again) and are managed through the `reportShares` tRPC router and the Share dialog on the run page. `PUBLIC_SHARE_LINKS=false` turns them off. The page is built by `server/reports/runReport.ts` (pure, unit tested; escape every interpolated value with `escapeHtml`), which also backs `testRuns.reportHtml` (Export > HTML report).
  - `/health`.
- **`drizzle/schema.ts`** — the MySQL schema (source of truth); migrations generated into `drizzle/` with `drizzle/meta/_journal.json`. IDs are `nanoid` strings, not auto-increment.
- **`shared/`** — constants/types/errors imported by both sides via the `@shared/*` alias (`@/*` → `client/src/*`).
- **`server/_core/`** — server plumbing: `index.ts` (startup: env validation → MySQL `GET_LOCK('qualityloom_startup')` → `migrate()` from `./drizzle` → `ensureDefaultAdmin()` → release lock → Express; SIGTERM/SIGINT graceful shutdown; `/health` liveness, `/health/ready` DB readiness), `auth.ts` (sessions: `startSession`, `authenticateRequest`, `toPublicUser`), `securityHeaders.ts` (helmet: CSP, HSTS, …; the CSP allows inline scripts only in development, for Vite), `trpc.ts`, `context.ts`, `cookies.ts`, `vite.ts` (Vite is imported lazily, dev only — the production bundle must not import dev dependencies).

### Auth

Local accounts only (no OAuth, no dev bypass). Session = `app_session_id` cookie holding an HS256 JWT `{ sid }` signed with `JWT_SECRET`; `sid` is a random secret whose SHA-256 is the `sessions` row id. `server/_core/context.ts` resolves it to the `users` row and `ctx.sessionId`; a session ends when its row is deleted (sign out, `auth.logoutEverywhere`, password change: the others, admin reset or user delete: all), after `SESSION_IDLE_TIMEOUT_HOURS` (12) without use or `SESSION_MAX_AGE_DAYS` (30) after sign-in (rules in `server/utils/session.ts`, unit tested). E2E sessions come from `utils.createSessionCookieForUser`, which inserts the row too. Users log in with `users.email` as the identifier — the seeded account's identifier is literally `admin`.

- On startup, if no admin exists, `ensureDefaultAdmin()` creates `admin` with `INITIAL_ADMIN_PASSWORD` (or `admin`) and `mustChangePassword = true`. The admin panel refuses to delete/demote the last admin, so this only runs on an empty install.
- `authedProcedure` = logged in (used only by `auth.changePassword`); `protectedProcedure` additionally rejects users with `mustChangePassword` (message `PASSWORD_CHANGE_REQUIRED_MSG`, which the client turns into a redirect to `/change-password`); `adminProcedure` additionally requires `role === "admin"`. Use `protectedProcedure` for every app feature.
- Roles: `admin` (everything + `/admin` panel) and `user` (everything else). Every user sees every project; the `projectMembers` table is no longer used, and teams only group projects on the landing page (no permissions).
- Password rules (`server/utils/password.ts`, unit tested): at least 12 characters, at most 72 bytes, not the login; they apply to temporary passwords too, and only when a password is set.
- Admins create users with a temporary password (`mustChangePassword = true`); never return `passwordHash` to the client — use `toPublicUser`.

## E2E test conventions (from `.github/instructions/test.instructions.md`)

Applies to `tests/e2e/**`:
- One spec file per feature; don't split a feature across multiple spec files.
- Page Object Model: all locators and page helper methods belong in the page object under `tests/e2e/pages/`. Use the `test`/`expect` exported from `tests/e2e/fixtures.ts`.
- Tests must be independent and atomic, one behavior per test, DRY.
- Tests that need data must create it and delete it in teardown (helpers in `tests/e2e/testUtils.ts`, which talk to the DB directly via `DATABASE_URL`).
- Adding `data-testid` attributes to application components for better locators is encouraged.
- Keep `tests/e2e/TEST_COVERAGE.md` updated for every new/changed test; update `tests/README.md` if the test execution process changes. Don't create new documentation files without asking.

`.github/chatmodes/` holds Playwright planner/generator/healer agent prompts.

## Gotchas

- `pnpm db:push` runs `drizzle-kit generate` first, so schema edits produce new migration SQL files in `drizzle/` — commit them alongside `schema.ts`. The journal contains two `0006_*` migrations (no `0005`); check ordering in `_journal.json` before adding more. The migrator only applies migrations whose journal `when` is later than the newest one the database has applied, so a migration generated on a branch that merges after a newer one is silently skipped on upgraded databases: regenerate it (new number and `when`) after rebasing.
- Migrations run automatically at app startup under a MySQL named lock, so several replicas can start at once (`drizzle-orm` migrator, folder `./drizzle` relative to the working directory). They are forward-only; don't write a migration that breaks the previous release's queries without noting it. `drizzle-kit` is a dev dependency and is not in the production image.
- Every database session runs in UTC (`SET time_zone = '+00:00'` in `getDb()`'s pool and in `openConnection()`, `server/db.ts`): drizzle stores TIMESTAMPs as UTC wall-clock time, so SQL may use `NOW()` and `CURRENT_TIMESTAMP` defaults read back right whatever zone MySQL runs in. A connection of its own must come from `openConnection()`, not `mysql.createConnection`. The E2E helpers' connections do the same (`timezone: 'Z'` plus the UTC session), and CI runs MySQL in `Asia/Kathmandu` to catch a mismatch.
- `VITE_*` variables (branding) are compiled into the client at build time; the Dockerfile takes them as `--build-arg`.
- The `Dockerfile` builds the production image (`node dist/index.js`, `NODE_ENV=production`, non-root). `server/` and `client/` sources are not in it, only `dist/`, prod deps and `drizzle/`.
- CI (`.github/workflows/playwright-e2e.yml`) runs only the E2E suite on PRs/pushes to `main`, with a MySQL service container, on both MySQL 8.0 and 8.4 (matrix).
