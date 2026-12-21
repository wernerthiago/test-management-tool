import { describe, expect, it } from "vitest";
import { validatePasswordStrength } from "./password";

describe("validatePasswordStrength", () => {
  it("accepts a passphrase without uppercase letters, digits or symbols", () => {
    expect(validatePasswordStrength("correct horse battery staple")).toEqual({ valid: true, errors: [] });
  });

  it("requires at least 12 characters", () => {
    expect(validatePasswordStrength("Sh0rt-Pass!").errors).toEqual(["Password must be at least 12 characters"]);
    expect(validatePasswordStrength("twelve chars").valid).toBe(true);
  });

  it("counts characters, not UTF-16 units", () => {
    // 11 emoji are 22 UTF-16 units but 11 characters
    expect(validatePasswordStrength("🔑".repeat(11)).valid).toBe(false);
  });

  it("refuses more than 72 bytes, which bcrypt would ignore", () => {
    expect(validatePasswordStrength("a".repeat(72)).valid).toBe(true);
    expect(validatePasswordStrength("a".repeat(73)).errors).toEqual([
      "Password must be at most 72 bytes (72 letters, fewer with accents or emoji)",
    ]);
    // 37 two-byte letters are 74 bytes
    expect(validatePasswordStrength("é".repeat(37)).valid).toBe(false);
  });

  it("refuses the account's own login, in any case", () => {
    expect(validatePasswordStrength("Jane.Doe@example.com", { login: "jane.doe@example.com" }).errors).toEqual([
      "Password must not be your email or username",
    ]);
    expect(validatePasswordStrength("jane.doe@example.com!", { login: "jane.doe@example.com" }).valid).toBe(true);
  });
});
