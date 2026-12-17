import express, { Router } from "express";
import {
  authenticateReporter,
  ingestResponse,
  ingestRun,
  isTruthyParam,
  sendIngestError,
} from "./ingest/ingest";
import {
  JUnitParseError,
  describeDevices,
  junitToResults,
  parseJUnitXml,
} from "./ingest/junit";
import { MAX_RUN_NAME_LENGTH, cleanText, truncate } from "./ingest/plan";

const router = Router();

const XML_TYPES = [
  "application/xml",
  "text/xml",
  "application/*+xml",
  "text/plain",
  "application/octet-stream",
];

function queryText(value: unknown): string | null {
  return typeof value === "string" ? cleanText(value) : null;
}

/**
 * POST /api/maestro/report — the JUnit report written by `maestro test --format junit --output report.xml`,
 * sent as the raw request body (Content-Type: application/xml).
 * Query: runName, description, projectId (optional, must match the token's project), dryRun=true (match only).
 */
router.post(
  "/report",
  // Check the token before reading a body of up to 50 MB
  async (req, res, next) => {
    try {
      const auth = await authenticateReporter(req, req.query.projectId);
      if (!auth.ok)
        return res
          .status(auth.status)
          .json({ success: false, error: auth.error });
      res.locals.projectId = auth.projectId;
      next();
    } catch (error) {
      sendIngestError(res, "maestro", error);
    }
  },
  express.text({ type: XML_TYPES, limit: "50mb" }),
  async (req, res) => {
    try {
      if (typeof req.body !== "string") {
        return res.status(415).json({
          success: false,
          error:
            "Send the JUnit XML file as the request body with 'Content-Type: application/xml' " +
            "(curl: -H 'Content-Type: application/xml' --data-binary @report.xml)",
        });
      }

      let report;
      try {
        report = parseJUnitXml(req.body);
      } catch (error) {
        if (error instanceof JUnitParseError)
          return res.status(400).json({ success: false, error: error.message });
        throw error;
      }

      const devices = describeDevices(report);
      const outcome = await ingestRun({
        projectId: res.locals.projectId as string,
        source: "maestro",
        name: truncate(
          queryText(req.query.runName) ??
            `Maestro run - ${new Date().toISOString()}`,
          MAX_RUN_NAME_LENGTH
        ),
        description:
          queryText(req.query.description) ??
          `Automated test run from Maestro${devices ? ` on ${devices}` : ""} - ${new Date().toISOString()}`,
        dryRun: isTruthyParam(req.query.dryRun),
        results: junitToResults(report),
      });
      return res.json(ingestResponse(req, outcome));
    } catch (error) {
      return sendIngestError(res, "maestro", error);
    }
  }
);

export default router;
