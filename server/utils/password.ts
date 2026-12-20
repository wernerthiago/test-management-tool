import bcrypt from 'bcrypt';

const SALT_ROUNDS = 12;

/** Shortest password users may choose (NIST SP 800-63B: length matters, composition rules do not). */
export const MIN_PASSWORD_LENGTH = 12;
/** bcrypt ignores everything after 72 bytes, so a longer password would not be what protects the account. */
export const MAX_PASSWORD_BYTES = 72;

/**
 * Hash a plain text password using bcrypt
 */
export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS);
}

/**
 * Compare a plain text password with a hashed password
 */
export async function comparePassword(
  plainPassword: string,
  hashedPassword: string
): Promise<boolean> {
  return bcrypt.compare(plainPassword, hashedPassword);
}

/**
 * Checks a new password (chosen by a user, or a temporary one set by an admin):
 * - at least 12 characters
 * - at most 72 bytes in UTF-8 (bcrypt's limit)
 * - not the account's own login (email or username)
 * No uppercase/number/symbol rules: they make passwords harder to remember without making them stronger, and a
 * passphrase of a few words is fine. Existing passwords keep working; these rules apply when a password is set.
 */
export function validatePasswordStrength(
  password: string,
  context: { login?: string | null } = {}
): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];

  // Characters as people count them (an emoji is one), not UTF-16 code units
  if (Array.from(password).length < MIN_PASSWORD_LENGTH) {
    errors.push(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
    errors.push(`Password must be at most ${MAX_PASSWORD_BYTES} bytes (72 letters, fewer with accents or emoji)`);
  }
  if (context.login && password.trim().toLowerCase() === context.login.trim().toLowerCase()) {
    errors.push('Password must not be your email or username');
  }

  return {
    valid: errors.length === 0,
    errors
  };
}
