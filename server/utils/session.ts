import crypto from "crypto";

/**
 * Session rules, kept free of the database so they can be unit tested (session.test.ts).
 * A session lasts until it has not been used for the idle timeout, or until its maximum age, whichever comes first.
 */
export type SessionPolicy = { idleTimeoutMs: number; maxAgeMs: number };

const HOUR_MS = 60 * 60 * 1000;
export const DEFAULT_SESSION_IDLE_TIMEOUT_HOURS = 12;
export const DEFAULT_SESSION_MAX_AGE_DAYS = 30;
/** lastSeenAt is written at most this often, so an active user does not cost a write per request. */
export const SESSION_TOUCH_INTERVAL_MS = 60 * 1000;

/**
 * A positive number of hours or days from the environment; the default when unset or empty, NaN when invalid
 * (env-validation refuses to start then).
 */
function positiveNumber(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : NaN;
}

/** SESSION_IDLE_TIMEOUT_HOURS (default 12) and SESSION_MAX_AGE_DAYS (default 30). */
export function sessionPolicy(env: NodeJS.ProcessEnv = process.env): SessionPolicy {
  return {
    idleTimeoutMs: positiveNumber(env.SESSION_IDLE_TIMEOUT_HOURS, DEFAULT_SESSION_IDLE_TIMEOUT_HOURS) * HOUR_MS,
    maxAgeMs: positiveNumber(env.SESSION_MAX_AGE_DAYS, DEFAULT_SESSION_MAX_AGE_DAYS) * 24 * HOUR_MS,
  };
}

/** The random secret a session cookie carries (256 bits). Only its hash is stored. */
export function generateSessionSecret(): string {
  return crypto.randomBytes(32).toString("base64url");
}

/** The session's id in the database. */
export function hashSessionSecret(secret: string): string {
  return crypto.createHash("sha256").update(secret).digest("hex");
}

type SessionTimes = { lastSeenAt: Date; expiresAt: Date };

/** False once the session reached its maximum age or went unused for the idle timeout. */
export function isSessionActive(session: SessionTimes, policy: SessionPolicy, now = new Date()): boolean {
  return (
    session.expiresAt.getTime() > now.getTime() &&
    now.getTime() - session.lastSeenAt.getTime() < policy.idleTimeoutMs
  );
}

/** Whether this request should record that the session was used. */
export function shouldTouchSession(session: Pick<SessionTimes, "lastSeenAt">, now = new Date()): boolean {
  return now.getTime() - session.lastSeenAt.getTime() >= SESSION_TOUCH_INTERVAL_MS;
}
