import { describe, expect, it } from "vitest";
import { cspDirectives, logoOrigin } from "./securityHeaders";

describe("cspDirectives", () => {
  it("allows scripts only from this server in production", () => {
    const csp = cspDirectives({ development: false });
    expect(csp["script-src"]).toEqual(["'self'"]);
    expect(csp["connect-src"]).not.toContain("ws:");
    expect(csp["frame-ancestors"]).toEqual(["'none'"]);
    expect(csp["object-src"]).toEqual(["'none'"]);
  });

  it("allows Vite's inline script and websocket in development", () => {
    const csp = cspDirectives({ development: true });
    expect(csp["script-src"]).toContain("'unsafe-inline'");
    expect(csp["connect-src"]).toEqual(expect.arrayContaining(["ws:", "wss:"]));
  });

  it("allows the logo's host when the logo is on another server", () => {
    const csp = cspDirectives({ development: false, logoUrl: "https://cdn.example.com/brand/logo.png" });
    expect(csp["img-src"]).toContain("https://cdn.example.com");
    expect(csp["script-src"]).toEqual(["'self'"]);
  });
});

describe("logoOrigin", () => {
  it("needs no exception for a logo served by the app", () => {
    expect(logoOrigin("/logo.png")).toBeNull();
    expect(logoOrigin(undefined)).toBeNull();
  });

  it("ignores URLs that are not http(s)", () => {
    expect(logoOrigin("javascript:alert(1)")).toBeNull();
    expect(logoOrigin("data:image/png;base64,AAAA")).toBeNull();
  });
});
