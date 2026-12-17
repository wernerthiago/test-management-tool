import crypto from "crypto";
import type { ReportShare } from "../../drizzle/schema";
import * as db from "../db";
import { renderRunReportHtml, reportFileName } from "./runReport";

/** Recognizable prefix, so a leaked link is easy to spot in logs and secret scanners. */
const SHARE_TOKEN_PREFIX = "qls_";
const SHARE_TOKEN_PATTERN = /^qls_[A-Za-z0-9_-]{43}$/;

/** Path of a run's public report; the client prefixes its own origin. */
export const shareLinkPath = (token: string) => `/share/runs/${token}`;

/** A new random link token (256 bits). */
export function generateShareToken(): string {
  return SHARE_TOKEN_PREFIX + crypto.randomBytes(32).toString("base64url");
}

/** Cheap shape check, so malformed URLs never reach the database. */
export function isShareToken(value: string): boolean {
  return SHARE_TOKEN_PATTERN.test(value);
}

/**
 * Public report links are on unless PUBLIC_SHARE_LINKS is "false" (or 0/off/no), for installs whose data
 * must never be reachable without signing in. Turning them off also stops existing links from working.
 */
export function publicShareLinksEnabled(): boolean {
  const value = (process.env.PUBLIC_SHARE_LINKS ?? "").trim().toLowerCase();
  return !["false", "0", "off", "no"].includes(value);
}

export function isShareExpired(
  share: Pick<ReportShare, "expiresAt">,
  now = new Date()
): boolean {
  return share.expiresAt != null && share.expiresAt.getTime() <= now.getTime();
}

/** What the client sees of a link. */
export function toShareInfo(share: ReportShare) {
  return {
    path: shareLinkPath(share.token),
    createdAt: share.createdAt,
    expiresAt: share.expiresAt,
    lastViewedAt: share.lastViewedAt,
    expired: isShareExpired(share),
  };
}

/** Same name as the client bundle's branding (VITE_APP_TITLE), which the runtime image also sets. */
const appTitle = () => process.env.VITE_APP_TITLE || "QualityLoom";

/** The run's HTML report, or null when the run or its project no longer exists. */
export async function renderRunReportById(testRunId: string) {
  const data = await db.getRunReportData(testRunId);
  if (!data) return null;
  return {
    html: renderRunReportHtml(data, {
      appTitle: appTitle(),
      generatedAt: new Date(),
    }),
    fileName: reportFileName(data.run),
  };
}
