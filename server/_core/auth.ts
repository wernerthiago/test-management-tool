import { COOKIE_NAME } from "@shared/const";
import { parse as parseCookieHeader } from "cookie";
import type { Request, Response } from "express";
import { SignJWT, jwtVerify } from "jose";
import type { User } from "../../drizzle/schema";
import * as db from "../db";
import {
  generateSessionSecret,
  hashSessionSecret,
  isSessionActive,
  sessionPolicy,
  shouldTouchSession,
} from "../utils/session";
import { getSessionCookieOptions } from "./cookies";
import { isLocked } from "../utils/loginLockout";
import { ENV } from "./env";

const sessionSecret = () => new TextEncoder().encode(ENV.cookieSecret);

export type AuthenticatedSession = { user: User; sessionId: string };

/**
 * Starts a session for the user and sets its cookie: an HS256 JWT carrying the session's random secret, whose hash
 * names the session row. Expired sessions are cleaned up on the way.
 */
export async function startSession(req: Request, res: Response, userId: string) {
  const policy = sessionPolicy();
  const now = new Date();
  await db
    .deleteExpiredSessions(now, new Date(now.getTime() - policy.idleTimeoutMs))
    .catch(error => console.warn("[Auth] Could not clean up expired sessions:", error));

  const secret = generateSessionSecret();
  const expiresAt = new Date(now.getTime() + policy.maxAgeMs);
  await db.createSession({ id: hashSessionSecret(secret), userId, createdAt: now, lastSeenAt: now, expiresAt });
  const token = await new SignJWT({ sid: secret })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(sessionSecret());
  res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(req), maxAge: policy.maxAgeMs });
}

/** Removes the session cookie from the browser (the session itself is ended in the database by the caller). */
export function clearSessionCookie(req: Request, res: Response) {
  res.clearCookie(COOKIE_NAME, getSessionCookieOptions(req));
}

/**
 * Resolves the signed-in user from the session cookie, or null when the cookie is absent or invalid, or its session
 * was ended, idle for too long, or past its maximum age. Cookies from before sessions were stored (which carry a
 * userId instead of a session) are refused, so those users sign in once more.
 */
export async function authenticateRequest(req: Request): Promise<AuthenticatedSession | null> {
  const token = parseCookieHeader(req.headers.cookie ?? "")[COOKIE_NAME];
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, sessionSecret(), { algorithms: ["HS256"] });
    if (typeof payload.sid !== "string") return null;
    const sessionId = hashSessionSecret(payload.sid);
    const found = await db.getSessionWithUser(sessionId);
    if (!found) return null;
    const now = new Date();
    if (!isSessionActive(found.session, sessionPolicy(), now)) return null;
    if (shouldTouchSession(found.session, now)) {
      await db.touchSession(sessionId, now).catch(error => console.warn("[Auth] Could not record session use:", error));
    }
    return { user: found.user, sessionId };
  } catch {
    return null;
  }
}

/** The user fields safe to send to the browser (never the password hash). */
export function toPublicUser(user: User) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    mustChangePassword: user.mustChangePassword,
    createdAt: user.createdAt,
    lastSignedIn: user.lastSignedIn,
    /** Set while the account is locked after too many wrong passwords */
    lockedUntil: isLocked(user) ? user.lockedUntil : null,
  };
}

export type PublicUser = ReturnType<typeof toPublicUser>;
