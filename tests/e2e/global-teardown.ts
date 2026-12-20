import path from 'path';
import fs from 'fs';
import mysql from 'mysql2/promise';
import { fileURLToPath } from 'url';
import { APP_PID_ENV, DB_NAME_ENV, appPort, isPortFree, signalApp } from './global-setup';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// The app itself gives up draining requests and exits after 10s (SHUTDOWN_TIMEOUT_MS in server/_core/index.ts)
const GRACEFUL_STOP_MS = 15_000;
const FORCED_STOP_MS = 5_000;
const PORT_RELEASE_MS = 2_000;

function isRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(condition: () => boolean | Promise<boolean>, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

/** Stops the app started by global setup and waits until its port can be bound again. */
async function stopApp() {
  const pid = Number(process.env[APP_PID_ENV]);
  delete process.env[APP_PID_ENV];
  if (!pid) return;

  // On SIGTERM the server shuts down gracefully: it closes the HTTP server and the DB pool, then exits
  if (!signalApp(pid, 'SIGTERM')) return;
  // The server is this process's child, so once it has exited it is reaped and no longer counts as running
  if (!(await waitFor(() => !isRunning(pid), GRACEFUL_STOP_MS))) {
    console.warn(`App (pid ${pid}) did not stop within ${GRACEFUL_STOP_MS / 1000}s of SIGTERM, killing it`);
    signalApp(pid, 'SIGKILL');
    await waitFor(() => !isRunning(pid), FORCED_STOP_MS);
  }

  const port = appPort();
  if (!(await waitFor(() => isPortFree(port), PORT_RELEASE_MS))) {
    console.warn(`Port ${port} is still in use after stopping the app (pid ${pid})`);
  }
}

export default async function globalTeardown() {
  // Global setup hands over the PID as soon as it spawns the app, so this also stops an app whose setup was
  // interrupted (Ctrl+C) before it became healthy
  await stopApp();
  await dropDatabase();
}

/** Drops the database this run's setup created, even if setup failed after creating it. */
async function dropDatabase() {
  const dbName = process.env[DB_NAME_ENV];
  delete process.env[DB_NAME_ENV];
  if (!dbName) return;

  try {
    const root = process.env.DB_ROOT_PASSWORD || 'root_password';
    const host = process.env.DB_HOST || '127.0.0.1';
    const port = Number(process.env.DB_PORT || 3306);
    const conn = await mysql.createConnection({ host, port, user: 'root', password: root, allowPublicKeyRetrieval: true });
    await conn.query(`DROP DATABASE IF EXISTS \`${dbName}\`;`);
    await conn.end();
  } catch (e) {
    console.warn('Failed to drop test database', e);
  }

  // Remove the state file only if this run wrote it, not one written by another run still in progress
  const statePath = path.resolve(__dirname, './global-state.json');
  try {
    const state = JSON.parse(fs.readFileSync(statePath, 'utf-8')) as { dbName?: string };
    if (state.dbName === dbName) fs.unlinkSync(statePath);
  } catch (e) {
    // no state file (setup failed before writing it), or unreadable
  }
}
