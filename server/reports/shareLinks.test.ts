import { afterEach, describe, expect, it } from "vitest";
import {
  generateShareToken,
  isShareExpired,
  isShareToken,
  publicShareLinksEnabled,
} from "./shareLinks";

describe("share tokens", () => {
  it("generates distinct tokens of the expected shape", () => {
    const a = generateShareToken();
    const b = generateShareToken();

    expect(a).not.toBe(b);
    expect(isShareToken(a)).toBe(true);
  });

  it("rejects anything else before it reaches the database", () => {
    expect(isShareToken("qls_short")).toBe(false);
    expect(isShareToken(`qlt_${"A".repeat(43)}`)).toBe(false);
    expect(isShareToken(`qls_${"A".repeat(42)}'`)).toBe(false);
  });
});

describe("isShareExpired", () => {
  const now = new Date("2026-12-17T10:00:00Z");

  it("never expires without an expiry date", () => {
    expect(isShareExpired({ expiresAt: null }, now)).toBe(false);
  });

  it("expires at the expiry time", () => {
    expect(
      isShareExpired({ expiresAt: new Date("2026-12-17T09:59:59Z") }, now)
    ).toBe(true);
    expect(isShareExpired({ expiresAt: now }, now)).toBe(true);
    expect(
      isShareExpired({ expiresAt: new Date("2026-12-17T10:00:01Z") }, now)
    ).toBe(false);
  });
});

describe("publicShareLinksEnabled", () => {
  const original = process.env.PUBLIC_SHARE_LINKS;
  afterEach(() => {
    if (original === undefined) delete process.env.PUBLIC_SHARE_LINKS;
    else process.env.PUBLIC_SHARE_LINKS = original;
  });

  it("is on by default", () => {
    delete process.env.PUBLIC_SHARE_LINKS;
    expect(publicShareLinksEnabled()).toBe(true);
  });

  it.each(["false", "FALSE", "0", "off", " no "])("is off for %j", value => {
    process.env.PUBLIC_SHARE_LINKS = value;
    expect(publicShareLinksEnabled()).toBe(false);
  });

  it("stays on for any other value", () => {
    process.env.PUBLIC_SHARE_LINKS = "true";
    expect(publicShareLinksEnabled()).toBe(true);
  });
});
