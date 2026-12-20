import helmet from "helmet";

type CspOptions = {
  /** Vite's dev server injects an inline module script (React refresh) and talks to the page over a websocket. */
  development: boolean;
  /** VITE_APP_LOGO, which may be an image on another host. */
  logoUrl?: string;
};

/** The logo's origin when it is an absolute http(s) URL, else null (a path on this server needs no exception). */
export function logoOrigin(logoUrl: string | undefined): string | null {
  if (!logoUrl) return null;
  try {
    const url = new URL(logoUrl);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * Content-Security-Policy of the app: scripts only from this server, so injected markup cannot run code.
 * Inline styles stay allowed (UI components set them); images may be data:/blob: URLs (chart exports, PDF/PNG
 * downloads). Pure: unit tested in securityHeaders.test.ts.
 */
export function cspDirectives({ development, logoUrl }: CspOptions): Record<string, string[]> {
  const logo = logoOrigin(logoUrl);
  return {
    "default-src": ["'self'"],
    "script-src": development ? ["'self'", "'unsafe-inline'"] : ["'self'"],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", ...(logo ? [logo] : [])],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", "data:", "blob:", ...(development ? ["ws:", "wss:"] : [])],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
}

/**
 * Security headers on every response: CSP, HSTS (one year; browsers ignore it over plain HTTP), no framing,
 * nosniff, no Referer to other sites, no X-Powered-By. Routes may set stricter ones (the public report page does).
 */
export function securityHeaders(options: CspOptions) {
  return helmet({
    contentSecurityPolicy: { useDefaults: false, directives: cspDirectives(options) },
    // Not includeSubDomains: other hosts under the same domain may still be served over HTTP
    strictTransportSecurity: { maxAge: 365 * 24 * 60 * 60, includeSubDomains: false },
    xFrameOptions: { action: "deny" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  });
}
