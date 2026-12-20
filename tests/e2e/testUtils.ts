import mysql from 'mysql2/promise';
import { nanoid } from 'nanoid';
import path from 'path';
import fs from 'fs';
import { SignJWT } from 'jose';
import bcrypt from 'bcrypt';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function readGlobalState() {
  const statePath = path.resolve(__dirname, './global-state.json');
  if (!fs.existsSync(statePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(statePath, 'utf8')) as any;
  } catch (e) {
    return null;
  }
}

async function waitForGlobalState(timeoutMs = 20000) {
  const statePath = path.resolve(__dirname, './global-state.json');
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(statePath)) return statePath;
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}

async function resolveConnectionConfig(databaseUrl?: string) {
  let url = databaseUrl ?? process.env.DATABASE_URL;
  if (!url) {
    const statePath = await waitForGlobalState();
    if (statePath) {
      try {
        const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
        url = state.databaseUrl || state.databaseURL || url;
      } catch (e) {
        // ignore
      }
    }
  }
  if (!url) throw new Error('DATABASE_URL not set for testUtils');
  const m = url.match(/mysql:\/\/(.*?):(.*?)@(.*?):(\d+)\/([^?]*)/);
  if (!m) throw new Error('Invalid DATABASE_URL format');
  const parsed = {
    user: m[1],
    password: m[2],
    host: m[3],
    port: Number(m[4]),
    database: m[5],
  };
  if (process.env.DB_USER) parsed.user = process.env.DB_USER;
  if (process.env.DB_PASSWORD) parsed.password = process.env.DB_PASSWORD;
  return parsed;
}

// timezone 'Z': the app (drizzle) writes and reads TIMESTAMP columns as UTC wall-clock time, so Dates passed to or read
// from these connections must be too; mysql2's default ('local') would shift them by this machine's UTC offset.
// Every helper connects through here
async function connect() {
  const cfg = await resolveConnectionConfig();
  const conn = await mysql.createConnection({ host: cfg.host, port: cfg.port, user: cfg.user ?? 'root', password: cfg.password ?? process.env.DB_ROOT_PASSWORD ?? 'root_password', database: cfg.database, timezone: 'Z', allowPublicKeyRetrieval: true });
  // In UTC like the app's sessions, so NOW(), CURRENT_TIMESTAMP and the Dates passed here mean the same as there
  await conn.query("SET time_zone = '+00:00'");
  return conn;
}

/** Low bcrypt cost keeps tests fast; the app verifies any cost. */
export const hashTestPassword = (password: string) => bcrypt.hash(password, 4);

export async function createTestUser({ id, name, email, password, role, mustChangePassword }: { id?: string; name?: string; email?: string; password?: string; role?: 'admin' | 'user'; mustChangePassword?: boolean }) {
  const conn = await connect();
  const userId = id ?? nanoid();
  const userEmail = (email ?? `${userId}@example.com`).toLowerCase();
  const passwordHash = password ? await hashTestPassword(password) : '';
  await conn.query('INSERT INTO users (id, name, email, passwordHash, role, mustChangePassword) VALUES (?, ?, ?, ?, ?, ?)', [userId, name ?? 'Test User', userEmail, passwordHash, role ?? 'user', mustChangePassword ? 1 : 0]);
  await conn.end();
  return { id: userId, name: name ?? 'Test User', email: userEmail };
}

export async function createTestProject({ id, name, createdBy, teamId }: { id?: string; name?: string; createdBy?: string; teamId?: string }) {
  const conn = await connect();
  const projectId = id ?? nanoid();
  await conn.query('INSERT INTO projects (id, name, description, createdBy, teamId) VALUES (?, ?, ?, ?, ?)', [projectId, name ?? 'Test Project', '', createdBy ?? '', teamId ?? null]);
  await conn.end();
  return { id: projectId, name };
}

export async function createTestTeam({ name, description, createdBy }: { name: string; description?: string; createdBy: string }) {
  const id = nanoid();
  const conn = await connect();
  await conn.query('INSERT INTO teams (id, name, description, createdBy) VALUES (?, ?, ?, ?)', [id, name, description ?? null, createdBy]);
  await conn.end();
  return { id, name };
}

/** The teams with this name (tests use unique names, so normally one). */
export async function getTeamsByName(name: string) {
  const conn = await connect();
  const [rows] = await conn.query('SELECT id, name, description, createdBy FROM teams WHERE name = ?', [name]);
  await conn.end();
  return rows as Array<{ id: string; name: string; description: string | null; createdBy: string }>;
}

export async function getTeamById(id: string) {
  const conn = await connect();
  const [rows] = await conn.query('SELECT id, name, description FROM teams WHERE id = ?', [id]);
  await conn.end();
  return (rows as Array<{ id: string; name: string; description: string | null }>)[0] ?? null;
}

export async function deleteTeamById(id: string) {
  const conn = await connect();
  await conn.query('DELETE FROM teams WHERE id = ?', [id]);
  await conn.end();
}

/** A project looked up by its (unique in tests) name, with its team (teamId null: no team). */
export async function getProjectByName(name: string) {
  const conn = await connect();
  const [rows] = await conn.query('SELECT id, teamId FROM projects WHERE name = ?', [name]);
  await conn.end();
  return (rows as Array<{ id: string; teamId: string | null }>)[0] ?? null;
}

/**
 * Starts a session for the user the way the app does at login: a row in `sessions` named by the SHA-256 of a random
 * secret, and an HS256 JWT carrying that secret, to be used as the session cookie.
 */
export async function createSessionCookieForUser(userId: string, opts?: { name?: string; expiresInMs?: number }) {
  const crypto = await import('crypto');
  const state = await readGlobalState();
  const secret = process.env.JWT_SECRET || state?.jwtSecret || 'test_jwt_secret';
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (opts?.expiresInMs ?? 1000 * 60 * 60 * 24 * 30));
  const sid = crypto.randomBytes(32).toString('base64url');

  const conn = await connect();
  await conn.query('INSERT INTO sessions (id, userId, createdAt, lastSeenAt, expiresAt) VALUES (?, ?, ?, ?, ?)', [
    crypto.createHash('sha256').update(sid).digest('hex'),
    userId,
    now,
    now,
    expiresAt,
  ]);
  await conn.end();

  return new SignJWT({ sid })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(new TextEncoder().encode(secret));
}

/** A session cookie in the format used before sessions were stored (a JWT naming the user), still validly signed. */
export async function createLegacySessionCookieForUser(userId: string) {
  const state = await readGlobalState();
  const secret = process.env.JWT_SECRET || state?.jwtSecret || 'test_jwt_secret';
  return new SignJWT({ userId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setExpirationTime(Math.floor(Date.now() / 1000) + 60 * 60)
    .sign(new TextEncoder().encode(secret));
}

/** The user a session cookie signs in as (`auth.me`), or null when the app does not accept it. */
export async function whoAmI(request: import('@playwright/test').APIRequestContext, sessionCookie: string) {
  const res = await request.get(new URL('/api/trpc/auth.me', await resolveBaseUrl()).toString(), {
    headers: { Cookie: `app_session_id=${sessionCookie}` },
  });
  const body = await res.json();
  return (body?.result?.data?.json ?? null) as { id: string; email: string } | null;
}

/** The user's stored sessions, oldest first. */
export async function getSessionsByUser(userId: string) {
  const conn = await connect();
  const [rows] = await conn.query('SELECT id, lastSeenAt, expiresAt FROM sessions WHERE userId = ? ORDER BY createdAt', [userId]);
  await conn.end();
  return rows as Array<{ id: string; lastSeenAt: Date; expiresAt: Date }>;
}

/** Moves every session of the user back in time, as if it had last been used (or would expire) at the given times. */
export async function ageUserSessions(userId: string, times: { lastSeenAt?: Date; expiresAt?: Date }) {
  const conn = await connect();
  if (times.lastSeenAt) await conn.query('UPDATE sessions SET lastSeenAt = ? WHERE userId = ?', [times.lastSeenAt, userId]);
  if (times.expiresAt) await conn.query('UPDATE sessions SET expiresAt = ? WHERE userId = ?', [times.expiresAt, userId]);
  await conn.end();
}

export async function createCustomField({
  id,
  projectId,
  name,
  fieldType,
  options,
  isRequired,
}: {
  id?: string;
  projectId: string;
  name: string;
  fieldType: 'text' | 'number' | 'dropdown' | 'multiselect' | 'date' | 'checkbox';
  options?: string;
  isRequired?: boolean;
}) {
  const conn = await connect();
  const fieldId = id ?? nanoid();
  await conn.query('INSERT INTO customFields (id, projectId, name, fieldType, options, isRequired) VALUES (?, ?, ?, ?, ?, ?)', [fieldId, projectId, name, fieldType, options ?? null, isRequired ?? false]);
  await conn.end();
  return { id: fieldId, projectId, name, fieldType, options };
}

export async function clearAllTables() {
  const conn = await connect();
  const tables = ['reportShares','testExecutions','testRuns','testCaseCustomFieldValues','gherkinScenarios','testSteps','testCases','folders','projects','teams','users','customFields'];
  for (const t of tables) {
    try { await conn.query(`DELETE FROM ${t}`); } catch (e) { /* ignore */ }
  }
  await conn.end();
}

export async function createTestRun({
  id,
  projectId,
  runNumber,
  name,
  description,
  createdBy,
}: {
  id?: string;
  projectId: string;
  runNumber?: number;
  name: string;
  description?: string;
  createdBy: string;
}) {
  const conn = await connect();
  
  const testRunId = id ?? nanoid();
  const runNum = runNumber ?? 1;
  
  await conn.query(
    'INSERT INTO testRuns (id, projectId, runNumber, name, description, createdBy) VALUES (?, ?, ?, ?, ?, ?)',
    [testRunId, projectId, runNum, name, description ?? null, createdBy]
  );
  
  await conn.end();
  return { id: testRunId, projectId, runNumber: runNum, name };
}

export async function createTestCase({
  id,
  projectId,
  caseNumber,
  title,
  description,
  preconditions,
  createdBy,
  folderId,
}: {
  id?: string;
  projectId: string;
  caseNumber?: number;
  title: string;
  description?: string;
  preconditions?: string;
  createdBy: string;
  folderId?: string | null;
}) {
  const conn = await connect();
  
  const testCaseId = id ?? nanoid();
  const caseNum = caseNumber ?? 1;
  
  await conn.query(
    'INSERT INTO testCases (id, projectId, testCaseNumber, title, description, preconditions, createdBy, folderId) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [testCaseId, projectId, caseNum, title, description ?? null, preconditions ?? null, createdBy, folderId ?? null]
  );
  
  await conn.end();
  return { id: testCaseId, projectId, caseNumber: caseNum, title };
}

export async function createTestExecution({
  id,
  testRunId,
  testCaseId,
  status,
  executedBy,
  executedAt,
  duration,
  comment,
  errorMessage,
}: {
  id?: string;
  testRunId: string;
  testCaseId: string;
  status?: 'not_run' | 'passed' | 'failed' | 'blocked' | 'skipped';
  executedBy?: string;
  executedAt?: Date;
  duration?: number;
  comment?: string;
  errorMessage?: string;
}) {
  const conn = await connect();
  
  const executionId = id ?? nanoid();
  const execStatus = status ?? 'not_run';
  
  await conn.query(
    'INSERT INTO testExecutions (id, testRunId, testCaseId, status, executedBy, executedAt, duration, comment, errorMessage) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [executionId, testRunId, testCaseId, execStatus, executedBy ?? null, executedAt ?? null, duration ?? null, comment ?? null, errorMessage ?? null]
  );
  
  await conn.end();
  return { id: executionId, testRunId, testCaseId, status: execStatus };
}


/** Sets a user's password (and whether it must be changed at next login), looked up by login identifier. */
export async function setUserPassword(login: string, password: string, mustChangePassword: boolean) {
  const conn = await connect();
  await conn.query('UPDATE users SET passwordHash = ?, mustChangePassword = ?, failedLoginCount = 0, failedLoginWindowStart = NULL, lockedUntil = NULL WHERE email = ?', [await hashTestPassword(password), mustChangePassword ? 1 : 0, login]);
  await conn.end();
}

export async function getUserByLogin(login: string) {
  const conn = await connect();
  const [rows] = await conn.query('SELECT id, name, email, role, mustChangePassword FROM users WHERE email = ?', [login]);
  await conn.end();
  return (rows as any[])[0] ?? null;
}

type LoginLockout = { failedLoginCount: number; failedLoginWindowStart: Date | null; lockedUntil: Date | null };

/** Sets the user's wrong-password count and lock directly, e.g. to start one attempt short of the limit. */
export async function setLoginLockout(userId: string, state: Partial<LoginLockout>) {
  const conn = await connect();
  const full: LoginLockout = { failedLoginCount: 0, failedLoginWindowStart: null, lockedUntil: null, ...state };
  await conn.query('UPDATE users SET failedLoginCount = ?, failedLoginWindowStart = ?, lockedUntil = ? WHERE id = ?', [full.failedLoginCount, full.failedLoginWindowStart, full.lockedUntil, userId]);
  await conn.end();
}

export async function getLoginLockout(userId: string) {
  const conn = await connect();
  const [rows] = await conn.query('SELECT failedLoginCount, failedLoginWindowStart, lockedUntil FROM users WHERE id = ?', [userId]);
  await conn.end();
  return (rows as LoginLockout[])[0] ?? null;
}

export async function deleteUserById(id: string) {
  const conn = await connect();
  await conn.query('DELETE FROM sessions WHERE userId = ?', [id]);
  await conn.query('DELETE FROM users WHERE id = ?', [id]);
  await conn.end();
}

export async function deleteUserByLogin(login: string) {
  const conn = await connect();
  await conn.query('DELETE s FROM sessions s JOIN users u ON u.id = s.userId WHERE u.email = ?', [login]);
  await conn.query('DELETE FROM users WHERE email = ?', [login]);
  await conn.end();
}

/** Base URL of the app started by global setup. */
export async function resolveBaseUrl() {
  if (process.env.BASE_URL) return process.env.BASE_URL;
  const state = await readGlobalState();
  return state?.baseUrl || 'http://localhost:3000';
}

/** Signs the browser context in as the given user by setting a session cookie; returns the cookie's value. */
export async function signInAs(page: import('@playwright/test').Page, userId: string) {
  const token = await createSessionCookieForUser(userId);
  await page.context().addCookies([
    { name: 'app_session_id', value: token, domain: 'localhost', path: '/', httpOnly: true, secure: false },
  ]);
  return token;
}

/** Inserts a reporter API token for a project and returns the plain token (as the UI would show once). */
export async function createApiTokenForProject(projectId: string, name = 'e2e token') {
  const crypto = await import('crypto');
  const token = 'qlt_' + crypto.randomBytes(32).toString('base64url');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const conn = await connect();
  await conn.query('INSERT INTO apiTokens (id, projectId, name, tokenHash, tokenPrefix, createdBy) VALUES (?, ?, ?, ?, ?, ?)', [nanoid(), projectId, name, hash, token.slice(0, 9), 'e2e']);
  await conn.end();
  return token;
}

export async function getTestRunsByProject(projectId: string) {
  const conn = await connect();
  const [rows] = await conn.query(
    // completedAt as an ISO UTC string, as in getExecutionsByRun
    "SELECT id, runNumber, name, description, createdBy, DATE_FORMAT(completedAt, '%Y-%m-%dT%H:%i:%sZ') AS completedAt, (SELECT COUNT(*) FROM testExecutions e WHERE e.testRunId = r.id) AS executions FROM testRuns r WHERE projectId = ? ORDER BY runNumber",
    [projectId]
  );
  await conn.end();
  return rows as Array<{ id: string; runNumber: number; name: string; description: string | null; createdBy: string; completedAt: string | null; executions: number }>;
}

/** A run's results with their cases, as an upload recorded them, in the run page's order (TC number, start time, comment). */
export async function getExecutionsByRun(testRunId: string) {
  const conn = await connect();
  const [rows] = await conn.query(
    // executedAt as an ISO UTC string (the session is in UTC), so tests can compare it as text
    `SELECT c.testCaseNumber, c.title, e.status, e.duration, e.errorMessage, e.comment, e.executedBy,
            DATE_FORMAT(e.executedAt, '%Y-%m-%dT%H:%i:%sZ') AS executedAt
       FROM testExecutions e JOIN testCases c ON c.id = e.testCaseId
      WHERE e.testRunId = ? ORDER BY c.testCaseNumber, e.executedAt, e.comment, e.id`,
    [testRunId]
  );
  await conn.end();
  return rows as Array<{
    testCaseNumber: number;
    title: string;
    status: string;
    duration: number | null;
    errorMessage: string | null;
    comment: string | null;
    executedBy: string | null;
    executedAt: string | null;
  }>;
}

/** A project's cases with the value of their "Type" custom field (null when unset). */
export async function getTestCasesWithType(projectId: string) {
  const conn = await connect();
  const [rows] = await conn.query(
    `SELECT c.testCaseNumber, c.title, c.testType, c.priority, c.createdBy,
            (SELECT v.value FROM testCaseCustomFieldValues v JOIN customFields f ON f.id = v.customFieldId
              WHERE v.testCaseId = c.id AND f.name = 'Type' LIMIT 1) AS type
       FROM testCases c WHERE c.projectId = ? ORDER BY c.testCaseNumber`,
    [projectId]
  );
  await conn.end();
  return rows as Array<{ testCaseNumber: number; title: string; testType: string; priority: string; createdBy: string; type: string | null }>;
}

/** Removes a project and everything the tests may have created in it. */
export async function deleteProjectData(projectId: string) {
  const conn = await connect();
  await conn.query('DELETE e FROM testExecutions e JOIN testRuns r ON e.testRunId = r.id WHERE r.projectId = ?', [projectId]);
  for (const table of ['testExecutions', 'testSteps', 'gherkinScenarios', 'testCaseCustomFieldValues', 'testCaseAuditLog']) {
    await conn.query(`DELETE x FROM ${table} x JOIN testCases c ON x.testCaseId = c.id WHERE c.projectId = ?`, [projectId]);
  }
  for (const table of ['testRuns', 'testCases', 'customFields', 'folders', 'apiTokens', 'reportShares']) {
    await conn.query(`DELETE FROM ${table} WHERE projectId = ?`, [projectId]);
  }
  await conn.query('DELETE FROM projects WHERE id = ?', [projectId]);
  await conn.end();
}

/**
 * Fills a project with one row in every table that belongs to it: a folder, a custom field, a reporter token,
 * a test case (in no folder) with a step, a Gherkin scenario, a value for the custom field and an audit log entry,
 * and a test run with an execution of that test case and a public report link.
 */
export async function seedProjectContent(projectId: string, userId: string) {
  const ids = { folderId: nanoid(), customFieldId: nanoid(), testCaseId: nanoid(), testRunId: nanoid() };
  const testCaseTitle = `Seeded case ${ids.testCaseId}`;
  const testRunName = `Seeded run ${ids.testRunId}`;
  const conn = await connect();
  await conn.query('INSERT INTO folders (id, projectId, name) VALUES (?, ?, ?)', [ids.folderId, projectId, 'Seeded folder']);
  await conn.query('INSERT INTO customFields (id, projectId, name, fieldType) VALUES (?, ?, ?, ?)', [ids.customFieldId, projectId, 'Seeded field', 'text']);
  await conn.query('INSERT INTO testCases (id, projectId, testCaseNumber, title, createdBy) VALUES (?, ?, 1, ?, ?)', [ids.testCaseId, projectId, testCaseTitle, userId]);
  await conn.query('INSERT INTO testSteps (id, testCaseId, stepNumber, action) VALUES (?, ?, 1, ?)', [nanoid(), ids.testCaseId, 'Do something']);
  await conn.query('INSERT INTO gherkinScenarios (id, testCaseId, scenario) VALUES (?, ?, ?)', [nanoid(), ids.testCaseId, 'Seeded scenario']);
  await conn.query('INSERT INTO testCaseCustomFieldValues (id, testCaseId, customFieldId, value) VALUES (?, ?, ?, ?)', [nanoid(), ids.testCaseId, ids.customFieldId, 'value']);
  await conn.query('INSERT INTO testCaseAuditLog (id, testCaseId, userId, action) VALUES (?, ?, ?, ?)', [nanoid(), ids.testCaseId, userId, 'updated']);
  await conn.query('INSERT INTO testRuns (id, projectId, runNumber, name, createdBy) VALUES (?, ?, 1, ?, ?)', [ids.testRunId, projectId, testRunName, userId]);
  await conn.query('INSERT INTO testExecutions (id, testRunId, testCaseId) VALUES (?, ?, ?)', [nanoid(), ids.testRunId, ids.testCaseId]);
  await conn.end();
  await createApiTokenForProject(projectId);
  await createReportShare({ testRunId: ids.testRunId, projectId });
  return { ...ids, testCaseTitle, testRunName };
}

/**
 * For each owner kind, the tables holding its rows and the column that holds the owner's id. A [table, column]
 * pair counts a table under another name, e.g. a folder's subfolders.
 */
const OWNED_ROWS = {
  project: { projects: 'id', folders: 'projectId', customFields: 'projectId', apiTokens: 'projectId', reportShares: 'projectId', testCases: 'projectId', testRuns: 'projectId' },
  testCase: { testCases: 'id', testSteps: 'testCaseId', gherkinScenarios: 'testCaseId', testCaseCustomFieldValues: 'testCaseId', testCaseAuditLog: 'testCaseId', testExecutions: 'testCaseId' },
  testRun: { testRuns: 'id', testExecutions: 'testRunId', reportShares: 'testRunId' },
  folder: { folders: 'id', subfolders: ['folders', 'parentId'], testCases: 'folderId' },
  customField: { customFields: 'id', testCaseCustomFieldValues: 'customFieldId' },
  team: { teams: 'id', projects: 'teamId' },
} as const;
type Owner = keyof typeof OWNED_ROWS;

/**
 * Counts, per table, the rows that belong to a project, test case, test run, folder, custom field or team. Rows are matched on the owner's id
 * directly, not through a join, so rows a delete left behind are counted too.
 */
export async function countOwnedRows(owner: Owner, id: string) {
  const conn = await connect();
  const counts: Record<string, number> = {};
  for (const [name, spec] of Object.entries(OWNED_ROWS[owner]) as Array<[string, string | readonly [string, string]]>) {
    const [table, column] = typeof spec === 'string' ? [name, spec] : spec;
    const [rows] = await conn.query(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`, [id]);
    counts[name] = Number((rows as Array<{ n: number }>)[0].n);
  }
  await conn.end();
  return counts;
}

/** The countOwnedRows result with n rows in every table (seedProjectContent leaves 1 of each). */
export function ownedRowCounts(owner: Owner, n: number) {
  return Object.fromEntries(Object.keys(OWNED_ROWS[owner]).map((table) => [table, n]));
}

/** Inserts a public report link for a run (as the Share dialog would) and returns its path, e.g. /share/runs/qls_... */
export async function createReportShare({ testRunId, projectId, expiresAt }: { testRunId: string; projectId: string; expiresAt?: Date }) {
  const crypto = await import('crypto');
  const token = 'qls_' + crypto.randomBytes(32).toString('base64url');
  const conn = await connect();
  await conn.query('INSERT INTO reportShares (id, testRunId, projectId, token, createdBy, expiresAt) VALUES (?, ?, ?, ?, ?, ?)', [nanoid(), testRunId, projectId, token, 'e2e', expiresAt ?? null]);
  await conn.end();
  return `/share/runs/${token}`;
}

/** Sets when a run's public link was last viewed. */
export async function setReportShareLastViewedAt(testRunId: string, lastViewedAt: Date) {
  const conn = await connect();
  await conn.query('UPDATE reportShares SET lastViewedAt = ? WHERE testRunId = ?', [lastViewedAt, testRunId]);
  await conn.end();
}

export async function getReportShareByRun(testRunId: string) {
  const conn = await connect();
  const [rows] = await conn.query('SELECT token, expiresAt, lastViewedAt FROM reportShares WHERE testRunId = ?', [testRunId]);
  await conn.end();
  return (rows as Array<{ token: string; expiresAt: Date | null; lastViewedAt: Date | null }>)[0] ?? null;
}

export async function createFolder({ projectId, name, parentId }: { projectId: string; name: string; parentId?: string }) {
  const id = nanoid();
  const conn = await connect();
  await conn.query('INSERT INTO folders (id, projectId, name, parentId) VALUES (?, ?, ?, ?)', [id, projectId, name, parentId ?? null]);
  await conn.end();
  return { id, projectId, name, parentId: parentId ?? null };
}

export async function setCustomFieldValue({ testCaseId, customFieldId, value }: { testCaseId: string; customFieldId: string; value: string }) {
  const conn = await connect();
  await conn.query('INSERT INTO testCaseCustomFieldValues (id, testCaseId, customFieldId, value) VALUES (?, ?, ?, ?)', [nanoid(), testCaseId, customFieldId, value]);
  await conn.end();
}

/** The folder a test case is in (null: the root). */
export async function getTestCaseFolderId(testCaseId: string) {
  const conn = await connect();
  const [rows] = await conn.query('SELECT folderId FROM testCases WHERE id = ?', [testCaseId]);
  await conn.end();
  return (rows as Array<{ folderId: string | null }>)[0].folderId;
}

/** The parent of a folder (null: a top-level folder). */
export async function getFolderParentId(folderId: string) {
  const conn = await connect();
  const [rows] = await conn.query('SELECT parentId FROM folders WHERE id = ?', [folderId]);
  await conn.end();
  return (rows as Array<{ parentId: string | null }>)[0].parentId;
}
