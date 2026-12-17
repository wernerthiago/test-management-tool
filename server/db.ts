import { eq, desc, and, asc, sql, inArray, isNotNull, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { nanoid } from "nanoid";
import {
  InsertUser,
  users,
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

let _db: ReturnType<typeof drizzle> | null = null;
type Transaction = Parameters<Parameters<ReturnType<typeof drizzle>["transaction"]>[0]>[0];

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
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

// ===== Projects =====
export async function createProject(project: InsertProject) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.insert(projects).values(project);
  return project;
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

export async function updateProject(id: string, data: Partial<InsertProject>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.update(projects).set(data).where(eq(projects.id, id));
}

/** Deletes a project and everything in it: runs, test cases (with what hangs off them), folders, custom fields and reporter tokens. */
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

/** Deletes a test run with its executions. */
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
    .where(eq(testExecutions.testRunId, testRunId));
  return results;
}

/**
 * Everything the HTML report of a run shows. Null when the run or its project no longer exists
 * (deleting a project leaves its runs behind, and those must not be reachable through a report link).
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
    .orderBy(asc(testCases.testCaseNumber));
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

export async function touchLastSignedIn(userId: string) {
  const db = await getDb();
  if (!db) return;
  await db.update(users).set({ lastSignedIn: new Date() }).where(eq(users.id, userId));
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
  await db.delete(users).where(eq(users.id, userId));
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
