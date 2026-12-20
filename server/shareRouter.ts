import { Router, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import * as db from "./db";
import {
  isShareExpired,
  isShareToken,
  publicShareLinksEnabled,
  renderRunReportById,
} from "./reports/shareLinks";

/**
 * Public report links: GET /share/runs/:token serves a run's HTML report without signing in.
 * Unknown, expired, revoked and disabled links all get the same 404, so a response never reveals
 * whether a token once existed.
 */
const router = Router();

// Tokens cannot be guessed (256 bits); this only keeps one client from hammering the database
const shareLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: "Too many requests, please try again in a minute.",
});

/** The report has no scripts and loads nothing, so the policy can forbid everything but inline styles. */
function setSecurityHeaders(res: Response) {
  res.set({
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "X-Robots-Tag": "noindex, nofollow",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
  });
}

function messagePage(title: string, message: string) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${title}</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f8fafc;color:#0f172a}@media (prefers-color-scheme:dark){body{background:#0b1120;color:#e5e7eb}}main{max-width:420px;padding:24px;text-align:center}h1{font-size:20px;margin:0 0 8px}p{margin:0;opacity:.75}</style>
</head>
<body><main><h1>${title}</h1><p>${message}</p></main></body>
</html>
`;
}

const NOT_FOUND_PAGE = messagePage(
  "Report not available",
  "This link may have been disabled, replaced by a newer one, expired, or mistyped. Ask the person who shared it for a new link."
);

router.get("/runs/:token", shareLimiter, async (req, res) => {
  setSecurityHeaders(res);
  try {
    const token = req.params.token;
    const share =
      publicShareLinksEnabled() && isShareToken(token)
        ? await db.getReportShareByToken(token)
        : null;
    const report =
      share && !isShareExpired(share)
        ? await renderRunReportById(share.testRunId)
        : null;
    if (!share || !report) {
      return res.status(404).type("html").send(NOT_FOUND_PAGE);
    }
    await db
      .touchReportShare(share.id)
      .catch(error => console.warn("[Share] Could not record view:", error));
    return res.status(200).type("html").send(report.html);
  } catch (error) {
    console.error("[Share] Failed to serve report:", error);
    return res
      .status(500)
      .type("html")
      .send(
        messagePage(
          "Something went wrong",
          "The report could not be loaded. Please try again later."
        )
      );
  }
});

export default router;
