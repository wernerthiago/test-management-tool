import { Router } from "express";
import { nanoid } from "nanoid";
import { z } from "zod";
import { startSession, toPublicUser } from "./_core/auth";
import * as db from "./db";
import { loginLimiter } from "./middleware/rateLimiter";
import { isLocked, lockoutPolicy, loginFailedMessage } from "./utils/loginLockout";
import { comparePassword, hashPassword } from "./utils/password";

/** Login identifier of the account created on first start. */
export const DEFAULT_ADMIN_LOGIN = "admin";

/**
 * Creates the "admin" account when the database has no admin at all (first start), with the password
 * from INITIAL_ADMIN_PASSWORD or "admin". It must change its password at first login either way.
 * The admin panel refuses to remove the last admin, so this only ever runs on an empty install.
 */
export async function ensureDefaultAdmin() {
  if ((await db.countAdmins()) > 0) return;
  if (await db.getUserByEmail(DEFAULT_ADMIN_LOGIN)) {
    console.warn(`[Auth] No admin exists, but a user with login "${DEFAULT_ADMIN_LOGIN}" does; not seeding`);
    return;
  }
  await db.createUser({
    id: nanoid(),
    name: "Administrator",
    email: DEFAULT_ADMIN_LOGIN,
    role: "admin",
    passwordHash: await hashPassword(process.env.INITIAL_ADMIN_PASSWORD || "admin"),
    mustChangePassword: true,
  });
  const source = process.env.INITIAL_ADMIN_PASSWORD ? "INITIAL_ADMIN_PASSWORD" : `the default password "admin"`;
  console.log(`[Auth] Created admin "${DEFAULT_ADMIN_LOGIN}" with ${source} (must be changed at first login)`);
}

const loginSchema = z.object({
  login: z.string().trim().min(1),
  password: z.string().min(1),
});

/**
 * Compared against when the login matches no account, so an unknown login takes as long to reject as a wrong
 * password: response times must not tell which accounts exist.
 */
const dummyHash = hashPassword(nanoid());

const router = Router();

// POST /api/auth/login: a plain Express route (not tRPC) so it can be rate limited per request
router.post("/login", loginLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ success: false, error: "Email/username and password are required" });
  }

  const user = await db.getUserByEmail(parsed.data.login.toLowerCase());
  const passwordMatches = await comparePassword(parsed.data.password, user?.passwordHash || (await dummyHash));
  const policy = lockoutPolicy();
  // A locked account is refused even with the right password, with the same answer as a wrong one
  if (user && isLocked(user)) {
    return res.status(401).json({ success: false, error: loginFailedMessage(policy) });
  }
  if (!user?.passwordHash || !passwordMatches) {
    if (user) await db.recordFailedLogin(user.id, policy);
    return res.status(401).json({ success: false, error: loginFailedMessage(policy) });
  }

  await db.recordSuccessfulLogin(user.id);
  await startSession(req, res, user.id);
  return res.json({ success: true, user: toPublicUser(user) });
});

export default router;
