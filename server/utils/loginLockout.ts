/**
 * Per-account lockout after repeated wrong passwords, kept free of the database so it can be unit tested
 * (loginLockout.test.ts). Stored on the user row, so it holds across replicas and restarts, unlike the per-IP
 * rate limiter. A lock is timed: it lifts by itself, or an admin unlocks the account (or resets its password).
 */
export type LockoutPolicy = { maxFailedAttempts: number; lockoutMs: number };

export type LockoutState = {
  failedLoginCount: number;
  failedLoginWindowStart: Date | null;
  lockedUntil: Date | null;
};

export const DEFAULT_LOGIN_MAX_FAILED_ATTEMPTS = 10;
export const DEFAULT_LOGIN_LOCKOUT_MINUTES = 15;

export const UNLOCKED: LockoutState = { failedLoginCount: 0, failedLoginWindowStart: null, lockedUntil: null };

/** NaN for values that are not positive numbers (whole ones for attempts); env-validation refuses to start then. */
function setting(value: string | undefined, fallback: number, integer: boolean): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 && (!integer || Number.isInteger(parsed)) ? parsed : NaN;
}

/**
 * LOGIN_MAX_FAILED_ATTEMPTS (default 10) wrong passwords within LOGIN_LOCKOUT_MINUTES (default 15) lock the account
 * for LOGIN_LOCKOUT_MINUTES.
 */
export function lockoutPolicy(env: NodeJS.ProcessEnv = process.env): LockoutPolicy {
  return {
    maxFailedAttempts: setting(env.LOGIN_MAX_FAILED_ATTEMPTS, DEFAULT_LOGIN_MAX_FAILED_ATTEMPTS, true),
    lockoutMs: setting(env.LOGIN_LOCKOUT_MINUTES, DEFAULT_LOGIN_LOCKOUT_MINUTES, false) * 60_000,
  };
}

export function isLocked(state: Pick<LockoutState, "lockedUntil">, now = new Date()): boolean {
  return state.lockedUntil != null && state.lockedUntil.getTime() > now.getTime();
}

/**
 * The state after one more wrong password. Failures count within a window as long as the lockout; reaching the limit
 * locks the account and starts the count over.
 */
export function afterFailedAttempt(state: LockoutState, policy: LockoutPolicy, now = new Date()): LockoutState {
  const windowOpen =
    state.failedLoginWindowStart != null && now.getTime() - state.failedLoginWindowStart.getTime() < policy.lockoutMs;
  const count = windowOpen ? state.failedLoginCount + 1 : 1;
  if (count >= policy.maxFailedAttempts) {
    return { failedLoginCount: 0, failedLoginWindowStart: null, lockedUntil: new Date(now.getTime() + policy.lockoutMs) };
  }
  return {
    failedLoginCount: count,
    failedLoginWindowStart: windowOpen ? state.failedLoginWindowStart : now,
    lockedUntil: state.lockedUntil,
  };
}

/**
 * What a failed sign-in answers, whether the password was wrong, the account is locked or does not exist, so the
 * answer reveals neither which accounts exist nor which are locked.
 */
export function loginFailedMessage(policy: LockoutPolicy): string {
  const minutes = Math.round(policy.lockoutMs / 60_000);
  return (
    `Invalid email/username or password. After ${policy.maxFailedAttempts} failed attempts the account is locked ` +
    `for ${minutes} minute${minutes === 1 ? "" : "s"}.`
  );
}
