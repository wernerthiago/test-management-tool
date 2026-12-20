import { FullConfig } from '@playwright/test';
import { spawn, ChildProcess } from 'child_process';
import fs from 'fs';
import mysql from 'mysql2/promise';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Where setup hands teardown the app's PID and the database it created. Playwright runs both hooks in its
 * runner process, so these are passed in memory: a file in the checkout could be left behind by a killed run,
 * or belong to another run still in progress, and make teardown stop the wrong process or drop its database.
 */
export const APP_PID_ENV = 'E2E_APP_PID';
export const DB_NAME_ENV = 'E2E_DB_NAME';

/** Port of the app under test: 3000 + PW_WORKER_INDEX, so several runs can share a host. */
export function appPort() {
  return 3000 + Number(process.env.PW_WORKER_INDEX || 0);
}

/** Sends a signal to the app process; returns false if it no longer exists. */
export function signalApp(pid: number, signal: NodeJS.Signals) {
  try {
    process.kill(pid, signal);
    return true;
  } catch {
    return false;
  }
}

export function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, () => server.close(() => resolve(true)));
  });
}

async function waitForHealth(url: string, timeout = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const res = await fetch(url + '/health');
      if (res.ok) return;
    } catch (e) {
      // ignore
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('App did not become healthy in time: ' + url);
}

export default async function globalSetup(config: FullConfig) {
  // Teardown runs even if this setup fails: only act on what this setup goes on to create, never on values
  // inherited from the environment Playwright was started in
  delete process.env[APP_PID_ENV];
  delete process.env[DB_NAME_ENV];

  // The app runs on a worker-specific port to allow parallelism on the same host. Checked first, so that a
  // busy port fails the run before anything is created.
  const port = appPort();
  if (!(await isPortFree(port))) {
    throw new Error(`Port ${port} is already in use (is \`pnpm dev\` running?). Stop it, or run with PW_WORKER_INDEX=<n> to use port 3000+n.`);
  }

  // Create unique DB name per worker/process using timestamp
  const dbName = `test_db_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const root = process.env.DB_ROOT_PASSWORD || 'root_password';
  const user = process.env.DB_USER || 'test_user';
  const password = process.env.DB_PASSWORD || 'test_password';
  const host = process.env.DB_HOST || '127.0.0.1';
  const dbPort = Number(process.env.DB_PORT || 3306);

  // Connect to MySQL as root and create the database and user
  // allowPublicKeyRetrieval: a fresh MySQL 8 (CI) needs the server's RSA key for caching_sha2_password before it has
  // cached the account, and mysql2 only fetches it over a connection without TLS when allowed. Fine for a local test server
  const conn = await mysql.createConnection({ host, port: dbPort, user: 'root', password: root, allowPublicKeyRetrieval: true });
  await conn.query(`CREATE DATABASE \`${dbName}\`;`);
  // Set right away so that teardown drops the database even if the rest of setup fails (e.g. the app can't start)
  process.env[DB_NAME_ENV] = dbName;
  try {
    await conn.query(`CREATE USER IF NOT EXISTS '${user}'@'%' IDENTIFIED BY '${password}';`);
  } catch (e) {
    // ignore
  }
  await conn.query(`GRANT ALL PRIVILEGES ON \`${dbName}\`.* TO '${user}'@'%';`);
  await conn.end();

  // Set DATABASE_URL for the app and drizzle
  const databaseUrl = `mysql://${user}:${password}@${host}:${dbPort}/${dbName}?allowPublicKeyRetrieval=true`;
  process.env.DATABASE_URL = databaseUrl;

  // Ensure a JWT_SECRET is set for signing session cookies in tests
  if (!process.env.JWT_SECRET || (process.env.JWT_SECRET || '').length < 32) {
    // Use a secure random-ish secret for tests
    process.env.JWT_SECRET = (process.env.JWT_SECRET || '') + 'test_secret_'.padEnd(32, 'x');
  }

  // The app applies migrations itself at startup (server/_core/index.ts)

  // Run the server itself under node with tsx's loader, so that the PID teardown signals is the server's.
  // Don't go through `npx tsx` or the tsx CLI: both are wrapper processes, and killing a wrapper left the
  // real server running on the port. Not detached, so a Ctrl+C or hangup from the terminal still reaches it.
  const appProcess: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server/_core/index.ts'], {
    cwd: path.resolve(__dirname, '../../'),
    // Run in development to serve the client through Vite dev middleware
    env: { ...process.env, NODE_ENV: 'development', PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const pid = appProcess.pid!;
  // Set right away so that teardown can stop the app even if setup is interrupted before it is healthy
  process.env[APP_PID_ENV] = String(pid);

  // If the runner exits without running teardown (e.g. teardown interrupted, or a crash), don't leave the app behind
  const killAppOnExit = () => signalApp(pid, 'SIGKILL');
  process.on('exit', killAppOnExit);
  appProcess.once('exit', () => process.off('exit', killAppOnExit));

  // Capture stdout/stderr for diagnostics
  let appUrl = `http://localhost:${port}`;
  appProcess.stdout?.on('data', (chunk) => {
    const text = chunk.toString();
    process.stdout.write(text);
  });
  appProcess.stderr?.on('data', (d) => process.stderr.write(d));

  // Wait for health, failing fast if the app exits (e.g. a migration error)
  try {
    await Promise.race([
      waitForHealth(appUrl, 60000),
      new Promise<never>((_, reject) => appProcess.once('exit', (code) => reject(new Error(`App exited with code ${code} before becoming healthy`)))),
    ]);
  } catch (e) {
    // Don't leave a half-started app holding the port for the next run
    signalApp(pid, 'SIGKILL');
    delete process.env[APP_PID_ENV];
    throw e;
  }

  // Save state for teardown and for tests
  const state = { dbName, databaseUrl, baseUrl: appUrl, jwtSecret: process.env.JWT_SECRET };
  // Write to file for globalTeardown to read
  fs.writeFileSync(path.resolve(__dirname, './global-state.json'), JSON.stringify(state));

  // Expose baseURL to tests via environment variable
  process.env.BASE_URL = appUrl;
}
