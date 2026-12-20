# QualityLoom

A modern, full-stack test management platform built with React, TypeScript, Node.js, and MySQL. Designed to help teams organize, execute, and track their test cases and test runs efficiently with powerful analytics and automation capabilities.

## 📚 Documentation

- **[Local Setup Guide](LOCAL_SETUP.md)** - Complete guide for running the application locally
- **[Deployment Guide](docs/DEPLOYMENT_GUIDE.md)** - Comprehensive hosting and production deployment instructions

## ✨ Features

### Core Functionality

**Project Management**
- Create and manage multiple test projects
- Project-based organization with isolated data
- Quick project switching
- Group projects into **teams** on the landing page (grouping only: every user still sees every project)

**Test Case Management**
- Create, read, update, and delete test cases with **TC-#** identifiers
- Hierarchical folder organization (sections/suites)
- Support for manual and automated test types
- Priority levels (low, medium, high, critical)
- Test steps and Gherkin scenario support
- Custom fields with multiple data types
- CSV bulk import for rapid test case creation
- Clickable TC-# links for easy navigation

**Test Run Execution**
- Create test runs with **TR-#** identifiers
- Select specific test cases for each run
- Track execution status (passed, failed, blocked, skipped, not run)
- Bulk status updates for selected executions
- Execution history and audit logs
- **PDF export** of test run results with professional formatting
- **HTML report** of a test run: a single self-contained page (summary, every test with its status, duration, error message and comment) to download or to **share through a public link** that opens without signing in
- Error messages and durations sent by automation are shown per execution
- Edit test runs (name, description, test case selection)

**Analytics & Reporting**
- Dedicated Analytics page with customizable widgets
- Widget types: Pie charts, Bar charts
- Metrics: Test execution status, test cases by folder, custom field distribution
- Download widgets as images
- Real-time pass rate calculation
- Dashboard with summary statistics

**Custom Fields System**
- Flexible custom field types:
  - Text, Number, Date, Checkbox
  - Dropdown (single-select)
  - Multi-select
- Project-specific custom fields
- Full CRUD operations for custom fields

**Automation Integrations (Playwright and Maestro)**
- Automatic test result reporting from Playwright (a reporter) and Maestro (its JUnit report, uploaded from CI)
- **TC-# linking** - Link tests and flows to existing test cases by tag, annotation, flow property or title
- Auto-create test cases for new tests
- Execution tracking with duration and error messages
- Dry runs that show how results would be matched without recording anything
- Sample suites to try both integrations against any instance (`pnpm test:reporters`)

**User Management**
- Password login (email or username) at `/login`; no external identity provider
- Admin panel at `/admin` for admins: add users with a temporary password, change roles, reset passwords, delete users
- Two roles: **Admin** (everything, including the admin panel) and **User** (everything except the admin panel)
- Every signed-in user can see and open every project
- Users must change a temporary password at first login; anyone can change their own password from the landing page

**User Experience**
- Responsive design for desktop and mobile
- Modern, intuitive UI with shadcn/ui components
- Toast notifications for user actions

## 🛠 Tech Stack

### Frontend
- **React 19** with TypeScript
- **Tailwind CSS 4** for styling
- **shadcn/ui** for UI components
- **tRPC** for type-safe API calls
- **Wouter** for client-side routing
- **Recharts** for data visualization
- **React Query** for data fetching and caching

### Backend
- **Node.js** with Express
- **TypeScript** for type safety
- **tRPC** for end-to-end type safety
- **Drizzle ORM** for database operations
- **Password login** (bcrypt) with server-side sessions (idle timeout, sign out everywhere)

### Database
- **MySQL 8.0 or 8.4** (both tested in CI)
- Drizzle ORM for migrations and queries

### PDF Generation
- **jsPDF** with **jspdf-autotable** for professional PDF exports

### Development Tools
- **Vite** for fast development and building
- **pnpm** for efficient package management
- **ESBuild** for production builds
- **Drizzle Kit** for generating database migrations

## 🚀 Quick Start

### Prerequisites

- **Node.js** 22.x or higher
- **pnpm** package manager
- **MySQL** 8.0 or 8.4 (or Docker, to run it with `docker-compose up -d db`)

### Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/wernerthiago/test-management-tool.git
   cd test-management-tool
   ```

2. **Install dependencies:**
   ```bash
   pnpm install
   ```

3. **Start MySQL** (skip if you already have a MySQL 8 server):
   ```bash
   docker-compose up -d db
   ```

4. **Set up environment variables:**
   ```bash
   cp .env.example .env
   ```

   The defaults match the `db` service from `docker-compose.yml`. If you use your own MySQL server, edit `DATABASE_URL`. `JWT_SECRET` must be at least 32 characters.

5. **Start the development server:**
   ```bash
   pnpm dev
   ```

   Database migrations are applied automatically at startup.

6. **Log in:**
   - Open http://localhost:3000
   - On first start the app creates an admin account: username `admin`, password `admin` (or the value of `INITIAL_ADMIN_PASSWORD` in `.env`)
   - You will be asked to choose a new password (at least 8 characters, with uppercase, lowercase, a number and a special character)

For detailed local setup instructions, see **[LOCAL_SETUP.md](LOCAL_SETUP.md)**.

## 📖 Usage Guide

### Creating a Project

1. On the landing page, click **Create New Project**
2. Enter project name and optional description
3. Click **Create Project**
4. Click **Open** to start working with your project

### Grouping Projects into Teams

1. On the landing page, click **Create Team** and enter a name and optional description
2. Click **Add project** in a team's section to create a project in it, or pick the team in the **Create New Project** dialog
3. To move a project to another team, or out of its team, use the move button on the project card
4. A team can only be deleted once it has no projects: delete its projects or move them to another team first

Teams only organize the landing page. They do not restrict access: every user can open every project.

### Managing Test Cases

#### Creating Test Cases Manually

1. Navigate to **Test Cases** page
2. Click **New Test Case**
3. Fill in the details:
   - **Title**: Test case name
   - **Folder**: Optional folder for organization
   - **Description**: Detailed description
   - **Test Type**: Manual or Automated
   - **Priority**: Low, Medium, High, or Critical
   - **Custom Fields**: Any project-specific fields
4. Click **Create Test Case**
5. The test case will be assigned a unique **TC-#** identifier

#### Bulk Import via CSV

1. Go to **Test Cases** page
2. Click **Import CSV**
3. Download the CSV template
4. Fill in your test cases following the template format:
   ```csv
   title,description,preconditions,testtype,priority
   Login Test,Test user login,User account exists,manual,high
   API Test,Test API endpoint,Server running,automated,medium
   ```
5. Upload the CSV file
6. Click **Import**

### Creating and Running Test Runs

1. Navigate to **Test Runs** page
2. Click **New Test Run**
3. Enter run name and description
4. Select test cases to include
5. Click **Create Test Run**
6. Click on the test run (e.g., **TR-1 Regression**) to open detail page
7. Update execution status for each test case:
   - Click the status dropdown in the Actions column
   - Select: Passed, Failed, Blocked, Skipped, or Not Run
8. **Export results** with **Export** > **PDF** or **HTML report**
9. **Share the report** with people who have no account: click **Share**, choose an expiry (or none) and **Create public link**. Anyone with the link sees the run's current results, including error messages and comments, without signing in. **Create new link** replaces it (the old URL stops working) and **Disable link** turns it off. Deleting the run or project also removes its link. Operators can turn public links off with `PUBLIC_SHARE_LINKS=false`.

### Using Analytics

1. Navigate to **Analytics** page
2. View default widgets (Test Execution Status, Test Cases by Folder)
3. Click **Add Widget** to create custom widgets:
   - Enter widget name
   - Select graph type (Pie Chart or Bar Chart)
   - Choose metric type (Custom Fields, Test Cases, or Test Runs)
   - Select specific metric option
4. Click **Download** button on any widget to export as image
5. Click **Delete** (X) button to remove widgets

### Managing Custom Fields

1. Go to **Settings** page
2. Navigate to **Custom Fields** tab
3. Click **Add Field**
4. Configure:
   - **Field Name**: Display name
   - **Field Type**: Text, Number, Date, Checkbox, Dropdown, or Multi-select
   - **Options**: For dropdown and multi-select types
5. Click **Create Field**
6. Custom fields will appear when creating/editing test cases

### Organizing with Folders

1. Go to **Settings** page
2. Navigate to **Folders** tab
3. Click **Add Folder**
4. Enter folder name (e.g., "Suite A", "Login Tests")
5. Click **Create Folder**
6. When creating test cases, assign them to folders for better organization

## 🔌 Automation Integrations

Send automated test results to QualityLoom from **Playwright** or **Maestro**. Each upload becomes one test run.
Both use a per-project API token: in QualityLoom open the project, go to **Settings** > **Automation** and click **New token**. Copy it (it is shown only once) and store it as a CI secret named `QUALITYLOOM_TOKEN`. The token decides which project the results go to; create one per pipeline so each can be revoked on its own.

Results are linked to existing test cases in this order: an explicit reference (a Playwright tag or annotation, a Maestro `testCaseId` property or `junitId`), a `TC-<n>` in the title, then a case with exactly the same title. Anything else creates a new automated test case. A reference to a case that does not exist falls back to the title and is reported as a warning.

### Playwright

1. **Add the reporter:** save [`integrations/playwright/qualityloom-reporter.ts`](integrations/playwright/qualityloom-reporter.ts) as `qualityloom-reporter.ts` in your Playwright project. The **Settings** > **Automation** tab shows the same file with your QualityLoom address filled in, and offers it for download.

2. **Configure Playwright** in `playwright.config.ts`:

   ```typescript
   import { defineConfig } from '@playwright/test';

   export default defineConfig({
     reporter: [
       ['list'],
       ['./qualityloom-reporter.ts'],
     ],
   });
   ```

3. **Link to existing test cases (optional):** tag the test with its **TC-#**, add a `testCaseId` annotation, or put the TC-# in the title.

   ```typescript
   test('should login successfully', { tag: '@TC-5' }, async ({ page }) => {
     // Linked to the existing TC-5
   });
   ```

4. **Run your tests** with the secret available:

   ```bash
   QUALITYLOOM_URL=https://qualityloom.example.internal QUALITYLOOM_TOKEN=qlt_... npx playwright test
   ```

   The reporter prints `[QualityLoom] Recorded 12 results as TR-7: <link>`. Set `QUALITYLOOM_RUN_NAME` to name the run (e.g. after the commit). To check a new setup without recording anything, run once with `QUALITYLOOM_DRY_RUN=true`: the reporter prints which case each test would be linked to.

### Maestro

Maestro writes a JUnit report (`maestro test --format junit --output report.xml`); CI uploads that file to `POST /api/maestro/report`.

1. **Name your flows**, and optionally link them to existing cases with a `testCaseId` property (or `junitId: TC-12`). A `priority` property is used when a case has to be created:

   ```yaml
   # .maestro/checkout.yaml
   appId: com.example.shop
   name: Checkout with saved card
   properties:
     testCaseId: TC-12
     priority: high
   ---
   - launchApp
   ```

2. **Upload the report after the flows ran**, also when they failed (`maestro test` exits with an error when a flow fails). [`integrations/maestro/github-actions.yml`](integrations/maestro/github-actions.yml) is a complete GitHub Actions example; the upload itself is:

   ```bash
   curl --fail-with-body -sS -X POST "$QUALITYLOOM_URL/api/maestro/report?runName=Nightly%20build&utcOffset=$(date +%z)" \
     -H "Authorization: Bearer $QUALITYLOOM_TOKEN" \
     -H "Content-Type: application/xml" \
     --data-binary @report.xml
   ```

| Maestro | QualityLoom |
|---|---|
| `SUCCESS` | passed |
| `WARNING` | passed, with the warning as a comment |
| `ERROR` (the `<failure>` text) | failed, with the failure as the error message |

   A flow's `timestamp` (its start) becomes the result's execution time. Maestro writes it in the runner's local time without a time zone: `utcOffset=$(date +%z)` tells QualityLoom which one (without it, the server's own time zone is assumed).
| `CANCELED`, `STOPPED` | not run |
| `time` (seconds) | duration |
| several devices in one report | one run; each result's comment names its device |

Reports from other JUnit producers are read too: `<failure>` and `<error>` become failed, `<skipped>` becomes skipped.

### Trying the integrations

`pnpm test:reporters` sends sample results through the same code your pipeline runs: it runs a small Playwright suite ([`tests/reporters/playwright`](tests/reporters/playwright): passing, failing, retried, timed-out and skipped tests) with the reporter above, and uploads a sample Maestro report ([`tests/reporters/maestro/report.xml`](tests/reporters/maestro/report.xml)). Use a token of a scratch project, since the samples link to TC-1 to TC-3 when they exist:

```bash
QUALITYLOOM_URL=http://localhost:3000 QUALITYLOOM_TOKEN=qlt_... pnpm test:reporters
pnpm test:reporters --playwright             # only the Playwright sample
pnpm test:reporters --maestro my-report.xml  # upload your own Maestro report
pnpm test:reporters --dry-run                # show the matches, record nothing
```

It exits with an error if an upload fails. The E2E suite runs the same samples ([`tests/e2e/reporter.spec.ts`](tests/e2e/reporter.spec.ts), [`tests/e2e/maestro.spec.ts`](tests/e2e/maestro.spec.ts)), including the GitHub Actions upload step exactly as written.

## 🗄 Database Schema

The application uses the following main tables:

- **users**: Accounts, roles and password hashes
- **teams**: Groups of projects on the landing page
- **projects**: Test projects (each in at most one team)
- **folders**: Test case organization (suites/sections)
- **testCases**: Test case definitions with TC-# identifiers
- **testSteps**: Manual test steps
- **gherkinScenarios**: BDD scenarios
- **customFields**: Custom field definitions
- **customFieldValues**: Custom field values for test cases
- **testRuns**: Test execution runs with TR-# identifiers
- **testExecutions**: Individual test executions within runs
- **apiTokens**: Per-project tokens for the Playwright reporter (hashed)
- **reportShares**: Public links to test run reports (one per run)

## 🏗 Development

### Database Migrations

Migrations in `drizzle/` are applied automatically when the app starts, so nobody needs to run them by hand to start or upgrade the app.

When you change `drizzle/schema.ts`, generate and apply a new migration:

```bash
pnpm db:push   # drizzle-kit generate + drizzle-kit migrate
```

### Running Tests

```bash
pnpm test             # unit tests (no database needed)
pnpm test:e2e         # end-to-end tests, see tests/README.md
pnpm test:reporters   # send sample Playwright and Maestro results to a running instance
```

### Code Quality

```bash
# Type checking
pnpm check

# Format code
pnpm format
```

### Building for Production

```bash
pnpm build
```

The built files will be in the `dist` directory.

### Starting Production Server

```bash
pnpm start
```

## 🚀 Self-hosting at a glance

- **What runs:** one stateless app container (port 3000, built from the `Dockerfile`; there is no published image) plus a MySQL database. MySQL 8.0 and 8.4 are supported and tested. No other services (no S3, email, identity provider or cache).
- **Health:** `GET /health` (liveness, does not touch the DB) and `GET /health/ready` (readiness, `SELECT 1` against MySQL; 503 when the DB is unreachable).
- **Required config:** `DATABASE_URL` (`mysql://user:pass@host:3306/db`), `JWT_SECRET` (≥ 32 chars, stable across deploys) and `TRUST_PROXY` (number of proxy hops, usually `1`). `INITIAL_ADMIN_PASSWORD` is recommended for any non-local deployment.
- **Startup:** each instance applies pending migrations and creates the `admin` account if none exists, serialized by a MySQL lock, so multiple replicas are safe. Without `INITIAL_ADMIN_PASSWORD` the password is `admin`: set it, or sign in and change it before exposing the URL.
- **Branding** (`VITE_APP_TITLE`, `VITE_APP_LOGO`) is compiled in at build time (`docker build --build-arg ...`); setting it at runtime has no effect.
- **Know up front:**
  - Migrations are forward-only and some are destructive; rollback means restoring the pre-upgrade database backup and running the previous image.
  - The Playwright reporter endpoint `POST /api/playwright/report` requires a per-project API token (created in the project's Settings).
  - The login rate limiter is in memory per instance (effective limit up to N × 10 with N replicas).
- `docker-compose.yml` is for local development and evaluation only.

Full operator guide (configuration, scaling, health checks, upgrades, backups, reverse proxy, Kubernetes example): **[Hosting QualityLoom internally — what DevOps needs](docs/DEPLOYMENT_GUIDE.md#hosting-qualityloom-internally--what-devops-needs)**.

## 🔒 Security

- Password login with bcrypt hashing; sessions are signed JWTs in an httpOnly cookie
- Default `admin`/`admin` account must change its password at first login
- Login rate limiting (10 failed attempts per IP per 15 minutes, per app instance)
- SQL injection prevention (Drizzle ORM)
- Public report links use 256-bit random tokens; the page has no scripts, a strict Content Security Policy, `noindex` and `no-store`, and can be turned off server-wide with `PUBLIC_SHARE_LINKS=false`
- Input validation with Zod
- Uploaded XML (Maestro) is parsed without DTD or entity support; reports with a DOCTYPE are refused

## 📊 API Documentation

### tRPC Routers

The application uses tRPC for type-safe API communication. Main routers:

- **auth**: Current user, logout, change own password
- **admin**: User management (admins only)
- **teams**: Team CRUD operations (a team with projects cannot be deleted)
- **projects**: Project CRUD operations, including moving a project between teams
- **testCases**: Test case management
- **testRuns**: Test run management and execution, HTML report export
- **reportShares**: Public report links of test runs (get, create/replace, revoke)
- **folders**: Folder organization
- **customFields**: Custom field configuration
- **testSteps**: Test step management
- **gherkinScenarios**: Gherkin scenario support
- **analytics**: Analytics data endpoints

Login itself is a REST endpoint: `POST /api/auth/login`.

Public report links are served at `GET /share/runs/<token>`: a server-rendered HTML page, no login, `404` for unknown, disabled or expired links.

### Automation Endpoints

Both take a project API token (`Authorization: Bearer qlt_...`) and accept `?dryRun=true`, which answers with how each result would be matched (`results`, `warnings`, `createdTestCases`) and records nothing.

```
POST /api/playwright/report
Authorization: Bearer <project API token>
Content-Type: application/json

{
  "runName": "string",
  "description": "string (optional)",
  "projectId": "string (optional; must match the token's project)",
  "results": [
    {
      "testCaseTitle": "string (can include TC-# identifier)",
      "status": "passed" | "failed" | "blocked" | "skipped" | "not_run" (also Playwright's "timedOut", "interrupted"),
      "startTime": "ISO 8601 time with a zone, e.g. 2026-12-18T22:39:25.123Z (optional; when the test started)",
      "duration": "number (optional, in ms)",
      "errorMessage": "string (optional)",
      "comment": "string (optional)",
      "testCaseId": "TC-12 (optional; links to that case)",
      "priority": "low" | "medium" | "high" | "critical" (optional; for a case that gets created)
    }
  ]
}
```

```
POST /api/maestro/report?runName=...&description=...&projectId=...&utcOffset=+01:00
Authorization: Bearer <project API token>
Content-Type: application/xml

<JUnit XML written by maestro test --format junit>
```

**Response:**
```json
{
  "success": true,
  "runId": "string",
  "runNumber": 7,
  "runUrl": "https://qualityloom.example/test-runs/<runId>",
  "executionCount": 12,
  "createdTestCases": 2,
  "warnings": []
}
```

Each result is recorded as executed when it started: a Playwright result's `startTime` (the QualityLoom reporter sends it), a Maestro flow's JUnit `timestamp` (with `utcOffset`, `+01:00`, `-0500` or `Z`, as the zone of timestamps written without one; default: the server's time zone). A result without one, or with one more than 5 minutes after the upload, is recorded at the upload time. The run is completed when its last result ended (start + duration), and never after the upload.

Errors: `401` missing or invalid token (including revoked tokens), `403` the token belongs to another project or its project was deleted, `400` an invalid report (the message says what is wrong; nothing is recorded), `415` (Maestro) the body was not sent as XML, `503` another upload to the same project held the numbering lock for over a minute (retry). At most 10,000 results per upload; error messages and comments longer than 16,000 characters are cut.

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

### Development Workflow

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## 📝 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 💬 Support

For issues, questions, or contributions:

- **GitHub Issues**: [Report bugs or request features](https://github.com/wernerthiago/test-management-tool/issues)
- **GitHub Repository**: [View source code](https://github.com/wernerthiago/test-management-tool)
- **Documentation**: See `docs/` folder for detailed guides

## 🗺 Roadmap

### Completed Features ✅
- ✅ Test case and test run management with TC-# and TR-# identifiers
- ✅ Custom fields system
- ✅ CSV bulk import
- ✅ Playwright reporter integration with TC-# detection
- ✅ Maestro results upload (JUnit)
- ✅ Analytics page with customizable widgets
- ✅ PDF export for test runs
- ✅ HTML run reports with public share links
- ✅ Folder organization
- ✅ Teams grouping projects
- ✅ Dashboard with statistics
- ✅ Password login with admin panel and Admin/User roles

### Future Enhancements 🚀
- Excel export for test results
- Email notifications for test run completion
- Test case versioning and history
- Test case templates
- Advanced reporting with custom date ranges
- Enhanced CI/CD pipeline integration
- Finer-grained roles (e.g. viewer, tester) and per-project access
- Test case cloning functionality
- Bulk edit for test cases
- Attachments support
- Comments and collaboration features
- Real-time collaboration
- Test case dependencies
- Scheduled test runs

---

**Built with ❤️ using modern web technologies**

React • TypeScript • Node.js • MySQL • Tailwind CSS • tRPC • Drizzle ORM

