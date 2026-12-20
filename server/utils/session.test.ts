import { describe, expect, it } from "vitest";
import {
  DEFAULT_SESSION_IDLE_TIMEOUT_HOURS,
  DEFAULT_SESSION_MAX_AGE_DAYS,
  generateSessionSecret,
  hashSessionSecret,
  isSessionActive,
  sessionPolicy,
  shouldTouchSession,
} from "./session";

const HOUR = 60 * 60 * 1000;
const policy = { idleTimeoutMs: 12 * HOUR, maxAgeMs: 30 * 24 * HOUR };
const now = new Date("2026-12-20T12:00:00Z");
const ago = (ms: number) => new Date(now.getTime() - ms);
const later = (ms: number) => new Date(now.getTime() + ms);

describe("session secrets", () => {
  it("generates distinct 256-bit secrets", () => {
    const a = generateSessionSecret();
    expect(a).not.toBe(generateSessionSecret());
    expect(Buffer.from(a, "base64url")).toHaveLength(32);
  });

  it("stores a hash, not the secret", () => {
    const secret = generateSessionSecret();
    expect(hashSessionSecret(secret)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionSecret(secret)).toBe(hashSessionSecret(secret));
    expect(hashSessionSecret(secret)).not.toContain(secret);
  });
});

describe("sessionPolicy", () => {
  it("defaults to 12 hours idle and 30 days at most", () => {
    expect(sessionPolicy({})).toEqual({
      idleTimeoutMs: DEFAULT_SESSION_IDLE_TIMEOUT_HOURS * HOUR,
      maxAgeMs: DEFAULT_SESSION_MAX_AGE_DAYS * 24 * HOUR,
    });
  });

  it("reads SESSION_IDLE_TIMEOUT_HOURS and SESSION_MAX_AGE_DAYS", () => {
    expect(sessionPolicy({ SESSION_IDLE_TIMEOUT_HOURS: "0.5", SESSION_MAX_AGE_DAYS: "7" })).toEqual({
      idleTimeoutMs: 0.5 * HOUR,
      maxAgeMs: 7 * 24 * HOUR,
    });
  });

  it("gives NaN for values that are not positive numbers", () => {
    for (const value of ["0", "-1", "abc", "Infinity"]) {
      expect(sessionPolicy({ SESSION_MAX_AGE_DAYS: value }).maxAgeMs).toBeNaN();
    }
  });
});

describe("isSessionActive", () => {
  it("accepts a session used recently and not past its maximum age", () => {
    expect(isSessionActive({ lastSeenAt: ago(HOUR), expiresAt: later(HOUR) }, policy, now)).toBe(true);
  });

  it("ends a session unused for the idle timeout", () => {
    expect(isSessionActive({ lastSeenAt: ago(12 * HOUR), expiresAt: later(HOUR) }, policy, now)).toBe(false);
  });

  it("ends a session at its maximum age even while it is in use", () => {
    expect(isSessionActive({ lastSeenAt: now, expiresAt: now }, policy, now)).toBe(false);
  });

  it("ends every session when the policy is invalid", () => {
    const invalid = { idleTimeoutMs: NaN, maxAgeMs: NaN };
    expect(isSessionActive({ lastSeenAt: now, expiresAt: later(HOUR) }, invalid, now)).toBe(false);
  });
});

describe("shouldTouchSession", () => {
  it("records use at most once a minute", () => {
    expect(shouldTouchSession({ lastSeenAt: ago(59_000) }, now)).toBe(false);
    expect(shouldTouchSession({ lastSeenAt: ago(60_000) }, now)).toBe(true);
  });
});
