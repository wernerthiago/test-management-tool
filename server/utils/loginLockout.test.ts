import { describe, expect, it } from "vitest";
import { UNLOCKED, afterFailedAttempt, isLocked, lockoutPolicy, loginFailedMessage } from "./loginLockout";

const policy = { maxFailedAttempts: 3, lockoutMs: 15 * 60_000 };
const now = new Date("2026-12-20T12:00:00Z");
const at = (ms: number) => new Date(now.getTime() + ms);

describe("lockoutPolicy", () => {
  it("defaults to 10 attempts and 15 minutes", () => {
    expect(lockoutPolicy({})).toEqual({ maxFailedAttempts: 10, lockoutMs: 15 * 60_000 });
  });

  it("reads LOGIN_MAX_FAILED_ATTEMPTS and LOGIN_LOCKOUT_MINUTES", () => {
    expect(lockoutPolicy({ LOGIN_MAX_FAILED_ATTEMPTS: "5", LOGIN_LOCKOUT_MINUTES: "30" })).toEqual({
      maxFailedAttempts: 5,
      lockoutMs: 30 * 60_000,
    });
  });

  it("gives NaN for invalid values", () => {
    expect(lockoutPolicy({ LOGIN_MAX_FAILED_ATTEMPTS: "2.5" }).maxFailedAttempts).toBeNaN();
    expect(lockoutPolicy({ LOGIN_MAX_FAILED_ATTEMPTS: "0" }).maxFailedAttempts).toBeNaN();
    expect(lockoutPolicy({ LOGIN_LOCKOUT_MINUTES: "-1" }).lockoutMs).toBeNaN();
  });
});

describe("afterFailedAttempt", () => {
  it("starts counting at the first wrong password", () => {
    expect(afterFailedAttempt(UNLOCKED, policy, now)).toEqual({
      failedLoginCount: 1,
      failedLoginWindowStart: now,
      lockedUntil: null,
    });
  });

  it("locks the account when the limit is reached within the window, and starts over", () => {
    let state = afterFailedAttempt(UNLOCKED, policy, now);
    state = afterFailedAttempt(state, policy, at(60_000));
    expect(isLocked(state, at(60_000))).toBe(false);

    state = afterFailedAttempt(state, policy, at(120_000));

    expect(state).toEqual({ failedLoginCount: 0, failedLoginWindowStart: null, lockedUntil: at(120_000 + 15 * 60_000) });
    expect(isLocked(state, at(120_000))).toBe(true);
  });

  it("forgets wrong passwords older than the window", () => {
    let state = afterFailedAttempt(UNLOCKED, policy, now);
    state = afterFailedAttempt(state, policy, at(60_000));

    state = afterFailedAttempt(state, policy, at(15 * 60_000));

    expect(state).toEqual({ failedLoginCount: 1, failedLoginWindowStart: at(15 * 60_000), lockedUntil: null });
  });
});

describe("isLocked", () => {
  it("lifts the lock by itself when it ends", () => {
    const state = { ...UNLOCKED, lockedUntil: at(1000) };
    expect(isLocked(state, now)).toBe(true);
    expect(isLocked(state, at(1000))).toBe(false);
    expect(isLocked(UNLOCKED, now)).toBe(false);
  });
});

describe("loginFailedMessage", () => {
  it("names the limit and the lockout time, whatever the reason", () => {
    expect(loginFailedMessage({ maxFailedAttempts: 10, lockoutMs: 15 * 60_000 })).toBe(
      "Invalid email/username or password. After 10 failed attempts the account is locked for 15 minutes."
    );
  });
});
