import { createHash } from "crypto";
import { eq, desc, and, asc, sql, inArray, isNotNull, lt, lte, ne, or, type SQL } from "drizzle-orm";
import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import type { PoolConnection as CallbackPoolConnection } from "mysql2";
import { nanoid } from "nanoid";
import { runCompletedAt } from "./ingest/plan";
import { afterFailedAttempt, UNLOCKED, type LockoutPolicy, type LockoutState } from "./utils/loginLockout";
import {
  InsertUser,
  users,
  sessions,
  InsertSession,
  teams,
  InsertTeam,
  projects,
  InsertProject,
  folders,
  InsertFolder,
  customFields,
  InsertCustomField,
  testCases,
  InsertTestCase,
  testSteps,
  InsertTestStep,
  gherkinScenarios,
  InsertGherkinScenario,
  testCaseCustomFieldValues,
  InsertTestCaseCustomFieldValue,
  testRuns,
  InsertTestRun,
  testExecutions,
  InsertTestExecution,
  testCaseAuditLog,
  InsertTestCaseAuditLog,
  apiTokens,
  InsertApiToken,
  reportShares,
  InsertReportShare,
} from "../drizzle/schema";

let _db: (MySql2Database & { $client: mysql.Pool }) | null = null;
type Transaction = Parameters<Parameters<ReturnType<typeof drizzle>["transaction"]>[0]>[0];

/**
 * Every session works in UTC. Drizzle writes and reads TIMESTAMP columns as UTC wall-clock time, so MySQL's NOW() and
 * its CURRENT_TIMESTAMP defaults must use UTC too, whatever time zone the MySQL server runs in.
 */
const UTC_SESSION = "SET time_zone = '+00:00'";

/** A connection of its own (named locks, the ingest transaction), in UTC like the pool's. */
export async function openConnection() {
  const connection = await mysql.createConnection(process.env.DATABASE_URL!);
  try {
    await connection.query(UTC_SESSION);
  } catch (error) {
    await connection.end().catch(() => {});
    throw error;
  }
  return connection;
}

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      const pool = mysql.createPool(process.env.DATABASE_URL);
      // Emitted with the underlying callback-style connection (despite the promise typings), before the pool hands it
      // out: the SET is queued ahead of every query that connection will run
      pool.on("connection", connection => {
        (connection as unknown as CallbackPoolConnection).query(UTC_SESSION, error => {
          if (error) console.error("[Database] Could not set the session time zone to UTC:", error);
        });
      });
      _db = drizzle({ client: pool });
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

/** Closes the connection pool (graceful shutdown). */
export async function closeDb() {
  if (!_db) return;
  await _db.$client.end();
  _db = null;
}

/** Cheap round trip used by the readiness probe; false if the database errors or takes longer than timeoutMs. */
export async function pingDb(timeoutMs = 2000): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<boolean>(resolve => {
    timer = setTimeout(() => resolve(false), timeoutMs);
  });
  const ping = db.execute(sql`SELECT 1`).then(() => true, () => false);
  try {
    return await Promise.race([ping, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// ===== Teams =====
// A team groups projects; it grants no permissions. A team can only be deleted once it has no projects, so creating
// a project in a team, or moving one into it, locks the team row (lockTeam) and cannot race with its deletion.

export async function createTeam(team: InsertTeam) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(teams).values(team);
  return team;
}

export async function getAllTeams() {
  const db = await getDb();
  if (!db) return [];
  return await db.select().from(teams).orderBy(asc(teams.name));
}

export async function getTeamById(id: string) {
  const db = await getDb();
  if (!db) return undefined;
  const [team] = await db.select().from(teams).where(eq(teams.id, id)).limit(1);
  return team;
}

export async function updateTeam(id: string, data: Partial<Pick<InsertTeam, "name" | "description">>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  if (!hasValues(data)) return;
  await db.update(teams).set(data).where(eq(teams.id, id));
}

/**
 * Deletes a team, only if it has no projects: they must be deleted or moved to another team first.
 * "not_found" also covers a team that was deleted meanwhile.
 */
export async function deleteTeam(id: string): Promise<"deleted" | "not_found" | "has_projects"> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return await db.transaction(async (tx) => {
    // Waits for projects being created in or moved into the team (they hold a shared lock on it) and blocks new ones
    const [team] = await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, id)).for("update");
    if (!team) return "not_found";
    // A locking read sees the latest committed rows, whatever the transaction's snapshot
    const [project] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.teamId, id))
      .limit(1)
      .for("share");
    if (project) return "has_projects";
    await tx.delete(teams).where(eq(teams.id, id));
    return "deleted";
  });
}

/** Whether an update sets anything: Drizzle skips undefined values and throws when none are left. */
function hasValues(data: object) {
  return Object.values(data).some((value) => value !== undefined);
}

/** Locks a team against deletion until the transaction ends. False if it does not exist. */
async function lockTeam(tx: Transaction, teamId: string) {
  const [team] = await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)).for("share");
  return Boolean(team);
}

// ===== Projects =====
/** Creates a project. False, creating nothing, if its team does not exist (or was deleted meanwhile). */
export async function createProject(project: InsertProject): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  return await db.transaction(async (tx) => {
    if (project.teamId && !(await lockTeam(tx, project.teamId))) return false;
    await tx.insert(projects).values(project);
    return true;
  });
}

/** Every logged-in user can open every project. */
export async function getAllProjects() {
  const db = await getDb();
  if (!db) return [];
  return await db.select().from(projects).orderBy(desc(projects.createdAt));
}

export async function getProjectById(id: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
  return result[0];
}

/**
 * Updates a project's name, description or team (teamId null: no team). False, changing nothing, if the new team
 * does not exist (or was deleted meanwhile).
 */
export async function updateProject(
  id: string,
  data: Partial<Pick<InsertProject, "name" | "description" | "teamId">>
): Promise<boolean> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  if (!hasValues(data)) return true;
  return await db.transaction(async (tx) => {
    if (data.teamId && !(await lockTeam(tx, data.teamId))) return false;
    await tx.update(projects).set(data).where(eq(projects.id, id));
    return true;
  });
}

/** Deletes a project and everything in it: runs, test cases (with what hangs off them), folders, custom fields, reporter tokens and report links. */
export async function deleteProject(id: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.transaction(async (tx) => {
    await deleteTestRunsWhere(tx, eq(testRuns.projectId, id));
    await deleteTestCasesWhere(tx, eq(testCases.projectId, id));
    await tx.delete(folders).where(eq(folders.projectId, id));
    await tx.delete(customFields).where(eq(customFields.projectId, id));
    // A deleted project's reporter tokens and public report links must stop working
    await tx.delete(apiTokens).where(eq(apiTokens.projectId, id));
    await tx.delete(reportShares).where(eq(reportShares.projectId, id));
    await tx.delete(projects).where(eq(projects.id, id));
  });
}

// The schema has no foreign keys, so nothing cascades in MySQL: these helpers delete the dependent rows.
// A new table that points at a test case or a test run must be added here.
//
// They lock the parent rows (SELECT ... FOR UPDATE) and then delete the dependent rows by id, through their indexes.
// Don't write `DELETE ... WHERE x IN (SELECT ...)` instead: MySQL runs it as a scan of the whole child table, which
// locks every row of that table until commit, so it blocks all writes to it and deadlocks two deletes running at once.

/** Splits ids into lists short enough for one `IN (...)`. */
function idChunks(ids: string[], size = 1000) {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size));
  return chunks;
}

/** Deletes the test cases matching `where` with their steps, Gherkin scenarios, custom field values, audit log and executions. */
async function deleteTestCasesWhere(tx: Transaction, where: SQL) {
  const rows = await tx.select({ id: testCases.id }).from(testCases).where(where).for("update");
  for (const ids of idChunks(rows.map((row) => row.id))) {
    await tx.delete(testExecutions).where(inArray(testExecutions.testCaseId, ids));
    await tx.delete(testSteps).where(inArray(testSteps.testCaseId, ids));
    await tx.delete(gherkinScenarios).where(inArray(gherkinScenarios.testCaseId, ids));
    await tx.delete(testCaseCustomFieldValues).where(inArray(testCaseCustomFieldValues.testCaseId, ids));
    await tx.delete(testCaseAuditLog).where(inArray(testCaseAuditLog.testCaseId, ids));
    await tx.delete(testCases).where(inArray(testCases.id, ids));
  }
}

/** Deletes the test runs matching `where` with their executions and public report links. */
async function deleteTestRunsWhere(tx: Transaction, where: SQL) {
  const rows = await tx.select({ id: testRuns.id }).from(testRuns).where(where).for("update");
  for (const ids of idChunks(rows.map((row) => row.id))) {
    await tx.delete(testExecutions).where(inArray(testExecutions.testRunId, ids));
    // Its public report link must stop working
    await tx.delete(reportShares).where(inArray(reportShares.testRunId, ids));
    await tx.delete(testRuns).where(inArray(testRuns.id, ids));
  }
}

// ===== Folders =====
export async function createFolder(folder: InsertFolder) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(folders).values(folder);
  return folder;
}

export async function getFoldersByProject(projectId: string) {
  const db = await getDb();
  if (!db) return [];
  return await db.select().from(folders).where(eq(folders.projectId, projectId));
}

/** Counts the test cases in each folder of a project (folders without test cases are left out). */
export async function countTestCasesByFolder(projectId: string) {
  const db = await getDb();
  if (!db) return new Map<string, number>();
  const rows = await db
    .select({ folderId: testCases.folderId, count: sql<number>`COUNT(*)` })
    .from(testCases)
    .where(and(eq(testCases.projectId, projectId), isNotNull(testCases.folderId)))
    .groupBy(testCases.folderId);
  return new Map(rows.map((row) => [row.folderId!, Number(row.count)]));
}

/**
 * Deletes a folder. Its test cases and subfolders move up to its parent folder, or to the root if it has none
 * (or its parent no longer exists).
 */
export async function deleteFolder(id: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.transaction(async (tx) => {
    const [folder] = await tx.select().from(folders).where(eq(folders.id, id)).for("update");
    if (!folder) return;
    // folders.create does not check parentId, so make sure the parent is a folder of the same project
    const [parent] = folder.parentId
      ? await tx
          .select({ id: folders.id })
          .from(folders)
          .where(and(eq(folders.id, folder.parentId), eq(folders.projectId, folder.projectId)))
      : [];
    const newParentId = parent?.id ?? null;

    await tx.update(testCases).set({ folderId: newParentId }).where(eq(testCases.folderId, id));
    await tx.update(folders).set({ parentId: newParentId }).where(eq(folders.parentId, id));
    await tx.delete(folders).where(eq(folders.id, id));
  });
}

// ===== Custom Fields =====
export async function createCustomField(field: InsertCustomField) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(customFields).values(field);
  return field;
}

export async function updateCustomField(id: string, updates: Partial<Omit<InsertCustomField, 'id' | 'projectId'>>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(customFields).set(updates).where(eq(customFields.id, id));
}

export async function getCustomFieldsByProject(projectId: string) {
  const db = await getDb();
  if (!db) return [];
  return await db.select().from(customFields).where(eq(customFields.projectId, projectId));
}

/** Deletes a custom field with its values on every test case. */
export async function deleteCustomField(id: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.transaction(async (tx) => {
    await tx.delete(testCaseCustomFieldValues).where(eq(testCaseCustomFieldValues.customFieldId, id));
    await tx.delete(customFields).where(eq(customFields.id, id));
  });
}

// ===== Test Cases =====
export async function getNextTestCaseNumber(projectId: string): Promise<number> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  
  const result = await db
    .select({ maxNumber: sql<number>`MAX(${testCases.testCaseNumber})` })
    .from(testCases)
    .where(eq(testCases.projectId, projectId));
  
  const maxNumber = result[0]?.maxNumber || 0;
  return maxNumber + 1;
}

export async function createTestCase(testCase: InsertTestCase) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(testCases).values(testCase);
  return testCase;
}

export async function getTestCasesByProject(projectId: string) {
  const db = await getDb();
  if (!db) return [];
  return await db.select().from(testCases).where(eq(testCases.projectId, projectId)).orderBy(desc(testCases.createdAt));
}

export async function getTestCasesByFolder(folderId: string) {
  const db = await getDb();
  if (!db) return [];
  return await db.select().from(testCases).where(eq(testCases.folderId, folderId));
}

export async function getTestCaseById(id: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(testCases).where(eq(testCases.id, id)).limit(1);
  return result[0];
}

export async function updateTestCase(id: string, data: Partial<InsertTestCase>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(testCases).set(data).where(eq(testCases.id, id));
}

/** Deletes a test case with its steps, Gherkin scenario, custom field values, audit log and its executions in every run. */
export async function deleteTestCase(id: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.transaction((tx) => deleteTestCasesWhere(tx, eq(testCases.id, id)));
}

// ===== Test Steps =====
export async function createTestStep(step: InsertTestStep) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(testSteps).values(step);
  return step;
}

export async function getTestStepsByTestCase(testCaseId: string) {
  const db = await getDb();
  if (!db) return [];
  return await db.select().from(testSteps).where(eq(testSteps.testCaseId, testCaseId)).orderBy(testSteps.stepNumber);
}

// ===== Gherkin Scenarios =====
export async function createGherkinScenario(scenario: InsertGherkinScenario) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(gherkinScenarios).values(scenario);
  return scenario;
}

export async function getGherkinScenarioByTestCase(testCaseId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(gherkinScenarios).where(eq(gherkinScenarios.testCaseId, testCaseId)).limit(1);
  return result[0];
}

// ===== Test Case Custom Field Values =====
export async function createCustomFieldValue(value: InsertTestCaseCustomFieldValue) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(testCaseCustomFieldValues).values(value);
  return value;
}

export async function getCustomFieldValuesByTestCase(testCaseId: string) {
  const db = await getDb();
  if (!db) return [];
  return await db.select().from(testCaseCustomFieldValues).where(eq(testCaseCustomFieldValues.testCaseId, testCaseId));
}

export async function deleteCustomFieldValuesByTestCase(testCaseId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.delete(testCaseCustomFieldValues).where(eq(testCaseCustomFieldValues.testCaseId, testCaseId));
}

// ===== Test Runs =====
export async function createTestRun(run: InsertTestRun) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  
  // Auto-generate runNumber if not provided
  if (!run.runNumber) {
    try {
      const existingRuns = await db
        .select({ runNumber: testRuns.runNumber })
        .from(testRuns)
        .where(eq(testRuns.projectId, run.projectId))
        .orderBy(desc(testRuns.runNumber))
        .limit(1);
      
      run.runNumber = existingRuns.length > 0 && existingRuns[0].runNumber ? existingRuns[0].runNumber + 1 : 1;
    } catch (error) {
      console.error("Failed to get existing run numbers, defaulting to 1:", error);
      run.runNumber = 1;
    }
  }
  
  await db.insert(testRuns).values(run);
  return run;
}

export async function getTestRunsByProject(projectId: string) {
  const db = await getDb();
  if (!db) return [];
  return await db.select().from(testRuns).where(eq(testRuns.projectId, projectId)).orderBy(desc(testRuns.createdAt));
}

export async function getTestRunById(id: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(testRuns).where(eq(testRuns.id, id)).limit(1);
  return result[0];
}

export async function updateTestRun(id: string, data: Partial<InsertTestRun>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(testRuns).set(data).where(eq(testRuns.id, id));
}

/** Deletes a test run with its executions and public report link. */
export async function deleteTestRun(id: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.transaction((tx) => deleteTestRunsWhere(tx, eq(testRuns.id, id)));
}

// ===== Test Executions =====
export async function createTestExecution(execution: InsertTestExecution) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(testExecutions).values(execution);
  return execution;
}

export async function getTestExecutionsByRun(testRunId: string) {
  const db = await getDb();
  if (!db) return [];
  const results = await db
    .select({
      id: testExecutions.id,
      testRunId: testExecutions.testRunId,
      testCaseId: testExecutions.testCaseId,
      testCaseNumber: testCases.testCaseNumber,
      testCaseTitle: testCases.title,
      status: testExecutions.status,
      executedBy: testExecutions.executedBy,
      executedAt: testExecutions.executedAt,
      duration: testExecutions.duration,
      comment: testExecutions.comment,
      errorMessage: testExecutions.errorMessage,
    })
    .from(testExecutions)
    .leftJoin(testCases, eq(testExecutions.testCaseId, testCases.id))
    .where(eq(testExecutions.testRunId, testRunId))
    // In case order, as the HTML report lists them (ids are random, so the table order alone would be arbitrary).
    // A case with several results in one upload (browsers, devices) lists them in the order they started, then by their
    // comment, which names the browser or device, and the id keeps even that order stable
    .orderBy(
      asc(testCases.testCaseNumber),
      asc(testExecutions.executedAt),
      asc(testExecutions.comment),
      asc(testExecutions.id)
    );
  return results;
}

/**
 * Everything the HTML report of a run shows. Null when the run or its project no longer exists
 * (deleting a project deletes its runs too; checking the project as well keeps a stray run unreachable through a report link).
 */
export async function getRunReportData(testRunId: string) {
  const db = await getDb();
  if (!db) return null;
  const run = await getTestRunById(testRunId);
  if (!run) return null;
  const project = await getProjectById(run.projectId);
  if (!project) return null;
  const executions = await db
    .select({
      testCaseNumber: testCases.testCaseNumber,
      title: testCases.title,
      folderId: testCases.folderId,
      status: testExecutions.status,
      executedAt: testExecutions.executedAt,
      duration: testExecutions.duration,
      comment: testExecutions.comment,
      errorMessage: testExecutions.errorMessage,
    })
    .from(testExecutions)
    .leftJoin(testCases, eq(testExecutions.testCaseId, testCases.id))
    .where(eq(testExecutions.testRunId, testRunId))
    .orderBy(asc(testCases.testCaseNumber), asc(testExecutions.comment), asc(testExecutions.id));
  const projectFolders = await getFoldersByProject(run.projectId);
  return { project, run, executions, folders: projectFolders };
}

export async function getTestExecutionsByTestCase(testCaseId: string) {
  const db = await getDb();
  if (!db) return [];
  return await db.select().from(testExecutions).where(eq(testExecutions.testCaseId, testCaseId)).orderBy(desc(testExecutions.executedAt));
}

export async function updateTestExecution(id: string, data: Partial<InsertTestExecution>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(testExecutions).set(data).where(eq(testExecutions.id, id));
}

export async function deleteTestExecution(id: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.delete(testExecutions).where(eq(testExecutions.id, id));
}

// ===== Dashboard & Analytics =====
export async function getTestExecutionStats(projectId: string) {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select({
      status: testExecutions.status,
      count: sql<number>`count(*)`,
    })
    .from(testExecutions)
    .innerJoin(testRuns, eq(testExecutions.testRunId, testRuns.id))
    .where(eq(testRuns.projectId, projectId))
    .groupBy(testExecutions.status);

  return result;
}

export async function getTestCaseCountByFolder(projectId: string) {
  const db = await getDb();
  if (!db) return [];

  const result = await db
    .select({
      folderId: testCases.folderId,
      count: sql<number>`count(*)`,
    })
    .from(testCases)
    .where(eq(testCases.projectId, projectId))
    .groupBy(testCases.folderId);

  return result;
}

// ===== Test Case Audit Log =====
export async function createAuditLog(log: InsertTestCaseAuditLog) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(testCaseAuditLog).values(log);
  return log;
}

export async function getAuditLogByTestCase(testCaseId: string) {
  const db = await getDb();
  if (!db) return [];
  return await db.select().from(testCaseAuditLog).where(eq(testCaseAuditLog.testCaseId, testCaseId)).orderBy(desc(testCaseAuditLog.timestamp));
}

// ===== Invites =====
// ==================== Users ====================

export async function getAllUsers() {
  const db = await getDb();
  if (!db) return [];
  return await db.select().from(users).orderBy(desc(users.createdAt));
}

export async function getUserById(userId: string) {
  const db = await getDb();
  if (!db) return null;
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return user || null;
}

/** Looks up a user by login identifier (an email, or "admin" for the seeded account). */
export async function getUserByEmail(email: string) {
  const db = await getDb();
  if (!db) return null;
  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  return user || null;
}

export async function createUser(user: InsertUser) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(users).values(user);
  return user;
}

export async function updateUserPassword(userId: string, passwordHash: string, mustChangePassword: boolean) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(users).set({ passwordHash, mustChangePassword }).where(eq(users.id, userId));
}

export async function updateUserRole(userId: string, role: "admin" | "user") {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(users).set({ role }).where(eq(users.id, userId));
}

/** A successful sign-in: records when, and forgets earlier wrong passwords. */
export async function recordSuccessfulLogin(userId: string) {
  const db = await getDb();
  if (!db) return;
  await db.update(users).set({ lastSignedIn: new Date(), ...UNLOCKED }).where(eq(users.id, userId));
}

/**
 * Counts a wrong password for the account and locks it when that reaches the limit. The user row is locked for the
 * read-modify-write (by primary key, so only that row), so simultaneous attempts all count.
 */
export async function recordFailedLogin(userId: string, policy: LockoutPolicy): Promise<LockoutState | null> {
  const db = await getDb();
  if (!db) return null;
  return db.transaction(async tx => {
    const [current] = await tx
      .select({
        failedLoginCount: users.failedLoginCount,
        failedLoginWindowStart: users.failedLoginWindowStart,
        lockedUntil: users.lockedUntil,
      })
      .from(users)
      .where(eq(users.id, userId))
      .for("update");
    if (!current) return null;
    const next = afterFailedAttempt(current, policy);
    await tx.update(users).set(next).where(eq(users.id, userId));
    return next;
  });
}

/** Lifts a lockout and forgets earlier wrong passwords (admin unlock, password reset or change). */
export async function clearLoginLockout(userId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(users).set(UNLOCKED).where(eq(users.id, userId));
}

export async function countAdmins() {
  const db = await getDb();
  if (!db) return 0;
  const [row] = await db.select({ count: sql<number>`count(*)` }).from(users).where(eq(users.role, "admin"));
  return Number(row?.count ?? 0);
}

export async function deleteUser(userId: string): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.transaction(async tx => {
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    await tx.delete(users).where(eq(users.id, userId));
  });
}

// ==================== Sessions ====================

export async function createSession(session: InsertSession) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(sessions).values(session);
}

/** The session with this id (the hash of its secret) and its user, or null when either no longer exists. */
export async function getSessionWithUser(id: string) {
  const db = await getDb();
  if (!db) return null;
  const [row] = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, id))
    .limit(1);
  return row ?? null;
}

export async function touchSession(id: string, at: Date) {
  const db = await getDb();
  if (!db) return;
  await db.update(sessions).set({ lastSeenAt: at }).where(eq(sessions.id, id));
}

export async function deleteSession(id: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.delete(sessions).where(eq(sessions.id, id));
}

/** Ends every session of the user, or every one but exceptId (the session making the change). */
export async function deleteUserSessions(userId: string, exceptId?: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .delete(sessions)
    .where(exceptId ? and(eq(sessions.userId, userId), ne(sessions.id, exceptId)) : eq(sessions.userId, userId));
}

/**
 * Removes sessions past their maximum age or idle since before idleSince; they can no longer be used anyway.
 * Reads the ids first (a plain read takes no locks) and deletes by id: a DELETE filtered on unindexed columns would
 * lock every row it scans and deadlock with sign-ins running at the same time.
 */
export async function deleteExpiredSessions(now: Date, idleSince: Date) {
  const db = await getDb();
  if (!db) return;
  const expired = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(or(lte(sessions.expiresAt, now), lt(sessions.lastSeenAt, idleSince)))
    .limit(1000);
  if (expired.length) await db.delete(sessions).where(inArray(sessions.id, expired.map(row => row.id)));
}

// ==================== API tokens (Playwright reporter) ====================

export async function createApiToken(token: InsertApiToken) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(apiTokens).values(token);
}

export async function getApiTokensByProject(projectId: string) {
  const db = await getDb();
  if (!db) return [];
  return await db
    .select({
      id: apiTokens.id,
      name: apiTokens.name,
      tokenPrefix: apiTokens.tokenPrefix,
      createdBy: apiTokens.createdBy,
      createdAt: apiTokens.createdAt,
      lastUsedAt: apiTokens.lastUsedAt,
    })
    .from(apiTokens)
    .where(eq(apiTokens.projectId, projectId))
    .orderBy(desc(apiTokens.createdAt));
}

export async function getApiTokenByHash(tokenHash: string) {
  const db = await getDb();
  if (!db) return null;
  const [token] = await db.select().from(apiTokens).where(eq(apiTokens.tokenHash, tokenHash)).limit(1);
  return token || null;
}

export async function touchApiToken(id: string) {
  const db = await getDb();
  if (!db) return;
  await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, id));
}

/** Revokes a token; scoped by project so a token id from another project cannot be deleted by mistake. */
export async function deleteApiToken(id: string, projectId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.delete(apiTokens).where(and(eq(apiTokens.id, id), eq(apiTokens.projectId, projectId)));
}

// ==================== Public report links ====================

export async function getReportShareByRun(testRunId: string) {
  const db = await getDb();
  if (!db) return null;
  const [share] = await db.select().from(reportShares).where(eq(reportShares.testRunId, testRunId)).limit(1);
  return share || null;
}

export async function getReportShareByToken(token: string) {
  const db = await getDb();
  if (!db) return null;
  const [share] = await db.select().from(reportShares).where(eq(reportShares.token, token)).limit(1);
  return share || null;
}

/** Creates the run's link, or replaces the existing one (its old URL stops working). */
export async function upsertReportShare(share: InsertReportShare) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db
    .insert(reportShares)
    .values(share)
    .onDuplicateKeyUpdate({
      set: {
        token: share.token,
        createdBy: share.createdBy,
        createdAt: new Date(),
        expiresAt: share.expiresAt ?? null,
        lastViewedAt: null,
      },
    });
}

export async function deleteReportShareByRun(testRunId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.delete(reportShares).where(eq(reportShares.testRunId, testRunId));
}

/** Records a view; at most one write a minute per link, so a busy link does not turn every view into a write. */
export async function touchReportShare(id: string) {
  const db = await getDb();
  if (!db) return;
  await db
    .update(reportShares)
    .set({ lastViewedAt: new Date() })
    .where(
      and(
        eq(reportShares.id, id),
        sql`(${reportShares.lastViewedAt} IS NULL OR ${reportShares.lastViewedAt} < NOW() - INTERVAL 1 MINUTE)`
      )
    );
}

// ==================== Automation result ingestion ====================

export type TestCaseRef = { id: string; testCaseNumber: number; title: string };
export type ExecutionStatus = InsertTestExecution["status"] & string;
export type TestCasePriority = NonNullable<InsertTestCase["priority"]>;

/** What one upload adds: the cases to create (ids chosen by the caller) and one execution per result. */
export type AutomationRunPlan = {
  newCases: Array<{ id: string; title: string; priority: TestCasePriority }>;
  executions: Array<{
    testCaseId: string;
    status: ExecutionStatus;
    duration: number | null;
    /** When the test ran, from the report; null: the upload time */
    executedAt: Date | null;
    comment: string | null;
    errorMessage: string | null;
  }>;
};

/** Another upload to the same project held the numbering lock for too long. */
export class ProjectBusyError extends Error {}

const INGEST_LOCK_TIMEOUT_S = 60;
const INSERT_CHUNK = 500;

/** Id, number and title of a project's cases, newest first (what result matching needs, without the text columns). */
export async function getTestCaseRefsByProject(projectId: string): Promise<TestCaseRef[]> {
  const db = await getDb();
  if (!db) return [];
  return await db
    .select({ id: testCases.id, testCaseNumber: testCases.testCaseNumber, title: testCases.title })
    .from(testCases)
    .where(eq(testCases.projectId, projectId))
    .orderBy(desc(testCases.createdAt));
}

/**
 * Records an automated run atomically. The project's cases are read and `plan` is applied while a per-project MySQL
 * named lock is held, so concurrent uploads (sharded CI jobs, or Playwright and Maestro at once) cannot hand out the
 * same TC-/TR- numbers. GET_LOCK belongs to a session, so the whole upload runs on one dedicated connection that is
 * outside the pool: uploads waiting for the lock never starve the rest of the app of connections.
 */
export async function recordAutomationRun(input: {
  projectId: string;
  name: string;
  description: string | null;
  actor: string;
  /** Custom field to set to "automated" on cases that have no value for it yet */
  typeFieldId: string | null;
  plan: (cases: TestCaseRef[]) => AutomationRunPlan;
}) {
  if (!process.env.DATABASE_URL) throw new Error("Database not available");
  const connection = await openConnection();
  const lockName = "qualityloom_ingest_" + createHash("sha256").update(input.projectId).digest("hex").slice(0, 40);
  try {
    const [rows] = await connection.query("SELECT GET_LOCK(?, ?) AS acquired", [lockName, INGEST_LOCK_TIMEOUT_S]);
    if ((rows as Array<{ acquired: number | null }>)[0]?.acquired !== 1) {
      throw new ProjectBusyError(`Timed out after ${INGEST_LOCK_TIMEOUT_S}s waiting for another upload to this project`);
    }
    const db = drizzle({ client: connection });
    return await db.transaction(async tx => {
      const cases = await tx
        .select({ id: testCases.id, testCaseNumber: testCases.testCaseNumber, title: testCases.title })
        .from(testCases)
        .where(eq(testCases.projectId, input.projectId))
        .orderBy(desc(testCases.createdAt));
      const plan = input.plan(cases);
      const now = new Date();

      let nextCaseNumber = cases.reduce((max, c) => Math.max(max, c.testCaseNumber), 0) + 1;
      const newCases: InsertTestCase[] = plan.newCases.map(c => ({
        id: c.id,
        projectId: input.projectId,
        testCaseNumber: nextCaseNumber++,
        folderId: null,
        title: c.title,
        description: `Auto-created from ${input.actor}`,
        preconditions: null,
        testType: "automated",
        priority: c.priority,
        createdBy: input.actor,
      }));
      for (let i = 0; i < newCases.length; i += INSERT_CHUNK) {
        await tx.insert(testCases).values(newCases.slice(i, i + INSERT_CHUNK));
      }

      // Mark every reported case as automated unless its Type is already set (never overwrite e.g. "manual")
      if (input.typeFieldId) {
        const caseIds = Array.from(new Set(plan.executions.map(e => e.testCaseId)));
        const alreadySet = new Set<string>();
        for (let i = 0; i < caseIds.length; i += INSERT_CHUNK) {
          const existing = await tx
            .select({ testCaseId: testCaseCustomFieldValues.testCaseId })
            .from(testCaseCustomFieldValues)
            .where(
              and(
                eq(testCaseCustomFieldValues.customFieldId, input.typeFieldId),
                inArray(testCaseCustomFieldValues.testCaseId, caseIds.slice(i, i + INSERT_CHUNK))
              )
            );
          existing.forEach(v => alreadySet.add(v.testCaseId));
        }
        const values = caseIds
          .filter(id => !alreadySet.has(id))
          .map(testCaseId => ({ id: nanoid(), testCaseId, customFieldId: input.typeFieldId!, value: "automated" }));
        for (let i = 0; i < values.length; i += INSERT_CHUNK) {
          await tx.insert(testCaseCustomFieldValues).values(values.slice(i, i + INSERT_CHUNK));
        }
      }

      const [{ maxRun }] = await tx
        .select({ maxRun: sql<number | null>`MAX(${testRuns.runNumber})` })
        .from(testRuns)
        .where(eq(testRuns.projectId, input.projectId));
      const run = {
        id: nanoid(),
        projectId: input.projectId,
        runNumber: Number(maxRun ?? 0) + 1,
        name: input.name,
        description: input.description,
        createdBy: input.actor,
        completedAt: runCompletedAt(plan.executions, now),
      };
      await tx.insert(testRuns).values(run);

      const executions: InsertTestExecution[] = plan.executions.map(e => ({
        id: nanoid(),
        testRunId: run.id,
        testCaseId: e.testCaseId,
        status: e.status,
        executedBy: input.actor,
        executedAt: e.executedAt ?? now,
        duration: e.duration,
        comment: e.comment,
        errorMessage: e.errorMessage,
      }));
      for (let i = 0; i < executions.length; i += INSERT_CHUNK) {
        await tx.insert(testExecutions).values(executions.slice(i, i + INSERT_CHUNK));
      }
      return { runId: run.id, runNumber: run.runNumber, executionCount: executions.length, createdTestCases: newCases.length };
    });
  } finally {
    // Closing the session releases the lock too; the explicit release just makes it immediate
    await connection.query("SELECT RELEASE_LOCK(?)", [lockName]).catch(() => {});
    await connection.end().catch(() => {});
  }
}
