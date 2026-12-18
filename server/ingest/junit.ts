/**
 * JUnit XML → automation results. Written for Maestro (`maestro test --format junit`), whose reporter writes:
 *
 *   <testsuites>
 *     <testsuite name="Test Suite" device="Pixel 6" tests="2" failures="1" time="9.2">
 *       <testcase id="Login" name="Login" classname="Login" time="3.1" status="SUCCESS">
 *         <properties><property name="testCaseId" value="TC-12"/></properties>
 *       </testcase>
 *       <testcase id="Checkout" name="Checkout" classname="Checkout" time="6.1" status="ERROR">
 *         <failure>Element not found: Text matching regex: Pay</failure>
 *       </testcase>
 *     </testsuite>
 *   </testsuites>
 *
 * but it reads generic JUnit too (<error>, <skipped>, failure messages in attributes, nested suites, no status).
 * Pure: unit tested in junit.test.ts.
 */
import { XMLParser, XMLValidator } from "fast-xml-parser";
import type { ExecutionStatus } from "../db";
import {
  MAX_RESULTS,
  TEST_CASE_PRIORITIES,
  parseTestCaseReference,
  parseTimestamp,
  startTimeBefore,
  type IngestResult,
} from "./plan";

/** The upload is not a JUnit report we can read; the message is safe to show to the caller. */
export class JUnitParseError extends Error {}

export type JUnitCase = {
  name: string;
  id: string | null;
  classname: string | null;
  suite: string | null;
  device: string | null;
  status: ExecutionStatus;
  /** The reporter's own status attribute, e.g. Maestro's "WARNING" */
  rawStatus: string | null;
  durationMs: number | null;
  /** When the case started, as written: its own "timestamp" attribute, else its suite's */
  timestamp: string | null;
  /** Failure or error text */
  errorMessage: string | null;
  /** Skip reason, or a warning on a flow that passed */
  note: string | null;
  properties: Record<string, string>;
};

export type JUnitReport = {
  suites: Array<{ name: string | null; device: string | null }>;
  cases: JUnitCase[];
};

/** Maestro's FlowStatus values (and the usual spellings of other tools) */
const STATUS_ATTRIBUTE: Record<string, ExecutionStatus> = {
  SUCCESS: "passed",
  PASSED: "passed",
  PASS: "passed",
  WARNING: "passed",
  ERROR: "failed",
  FAILURE: "failed",
  FAILED: "failed",
  FAIL: "failed",
  SKIPPED: "skipped",
  SKIP: "skipped",
  CANCELED: "not_run",
  CANCELLED: "not_run",
  STOPPED: "not_run",
  PENDING: "not_run",
  PREPARING: "not_run",
  INSTALLING: "not_run",
  RUNNING: "not_run",
};

type XmlNode = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  alwaysCreateTextNode: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  // Entities in a DOCTYPE are refused before parsing; the standard ones (&amp; &lt; …) still decode
  processEntities: true,
  htmlEntities: false,
  isArray: name =>
    [
      "testsuite",
      "testcase",
      "properties",
      "property",
      "failure",
      "error",
      "skipped",
    ].includes(name),
});

function asNode(value: unknown): XmlNode {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as XmlNode)
    : {};
}

function asList(value: unknown): XmlNode[] {
  if (value === undefined || value === null) return [];
  return (Array.isArray(value) ? value : [value]).map(item =>
    typeof item === "string" ? { "#text": item } : asNode(item)
  );
}

function attribute(node: XmlNode, name: string): string | null {
  const value = node[`@_${name}`];
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function text(node: XmlNode): string | null {
  const value = node["#text"];
  if (value === undefined || value === null) return null;
  const content = String(value).trim();
  return content ? content : null;
}

/** "message" attribute and element text, without repeating one inside the other */
function describe(nodes: XmlNode[]): string | null {
  const parts: string[] = [];
  for (const node of nodes) {
    const message = attribute(node, "message");
    const body = text(node);
    if (message && body && body.includes(message)) parts.push(body);
    else parts.push(...[message, body].filter((p): p is string => !!p));
  }
  return parts.length ? parts.join("\n\n") : null;
}

/** JUnit "time" is in seconds ("3.0", "2.512", "1.0E-4"); returns milliseconds */
function seconds(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0
    ? Math.round(parsed * 1000)
    : null;
}

function readProperties(node: XmlNode): Record<string, string> {
  const properties: Record<string, string> = {};
  const nodes = [
    ...asList(node.properties).flatMap(p => asList(p.property)),
    ...asList(node.property),
  ];
  for (const property of nodes) {
    const name = attribute(property, "name");
    const value = attribute(property, "value") ?? text(property);
    if (name && value !== null && !(name in properties))
      properties[name] = value;
  }
  return properties;
}

function readCase(
  node: XmlNode,
  suite: { name: string | null; device: string | null },
  suiteTimestamp: string | null
): JUnitCase {
  const failures = [...asList(node.failure), ...asList(node.error)];
  const skipped = asList(node.skipped);
  const rawStatus = attribute(node, "status");
  const mapped = rawStatus
    ? STATUS_ATTRIBUTE[rawStatus.toUpperCase()]
    : undefined;
  const failureText = describe(failures);

  let status: ExecutionStatus;
  let errorMessage: string | null = null;
  let note: string | null = null;
  if (mapped) {
    // A status the reporter states outright wins over the child elements
    status = mapped;
    if (status === "failed") errorMessage = failureText;
    else if (status === "skipped") note = describe(skipped) ?? failureText;
    else if (failureText)
      note = `${rawStatus!.toUpperCase() === "WARNING" ? "Warning" : rawStatus}: ${failureText}`;
    if (rawStatus!.toUpperCase() === "WARNING" && !note)
      note = "Warning: the flow passed with warnings";
  } else if (failures.length) {
    status = "failed";
    errorMessage = failureText;
  } else if (skipped.length) {
    status = "skipped";
    note = describe(skipped);
  } else {
    status = "passed";
  }

  const id = attribute(node, "id");
  const classname = attribute(node, "classname");
  return {
    name: attribute(node, "name") ?? id ?? classname ?? "(untitled)",
    id,
    classname,
    suite: suite.name,
    device: suite.device,
    status,
    rawStatus,
    durationMs: seconds(attribute(node, "time")),
    timestamp: attribute(node, "timestamp") ?? suiteTimestamp,
    errorMessage,
    note,
    properties: readProperties(node),
  };
}

/**
 * Parses a JUnit report. Throws JUnitParseError for anything that is not one (malformed XML, a DOCTYPE, another
 * root element) and for a report with no test cases or more than MAX_RESULTS of them.
 */
export function parseJUnitXml(input: string): JUnitReport {
  const xml = input.replace(/^\uFEFF/, "");
  if (!xml.trim()) throw new JUnitParseError("The report is empty");
  // A DOCTYPE can declare entities (billion laughs, external files); JUnit reports never need one
  if (/<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new JUnitParseError(
      "XML with a DOCTYPE or ENTITY declaration is not accepted"
    );
  const validation = XMLValidator.validate(xml);
  if (validation !== true) {
    const { msg, line, col } = validation.err;
    throw new JUnitParseError(
      `Malformed XML at line ${line}, column ${col}: ${msg}`
    );
  }

  const document = asNode(parser.parse(xml));
  const roots =
    document.testsuites !== undefined
      ? asList(document.testsuites).flatMap(root => asList(root.testsuite))
      : asList(document.testsuite);
  if (document.testsuites === undefined && document.testsuite === undefined) {
    throw new JUnitParseError(
      "Not a JUnit report: the root element must be <testsuites> or <testsuite>"
    );
  }

  const report: JUnitReport = { suites: [], cases: [] };
  const visit = (suiteNode: XmlNode, parentTimestamp: string | null) => {
    const timestamp = attribute(suiteNode, "timestamp") ?? parentTimestamp;
    const suite = {
      name: attribute(suiteNode, "name"),
      device: attribute(suiteNode, "device"),
    };
    report.suites.push(suite);
    for (const testcase of asList(suiteNode.testcase)) {
      if (report.cases.length >= MAX_RESULTS) {
        throw new JUnitParseError(
          `Too many test cases: at most ${MAX_RESULTS} per upload`
        );
      }
      report.cases.push(readCase(testcase, suite, timestamp));
    }
    asList(suiteNode.testsuite).forEach(child => visit(child, timestamp));
  };
  roots.forEach(root => visit(root, null));
  if (!report.cases.length)
    throw new JUnitParseError("The report contains no test cases");
  return report;
}

/** Where each case ran, when the report covers more than one device or suite (shards, device matrix) */
function locationLabel(report: JUnitReport): (c: JUnitCase) => string | null {
  const devices = new Set(report.cases.map(c => c.device ?? ""));
  if (devices.size > 1) return c => (c.device ? `Device: ${c.device}` : null);
  const suites = new Set(report.cases.map(c => c.suite ?? ""));
  if (suites.size > 1) return c => (c.suite ? `Suite: ${c.suite}` : null);
  return () => null;
}

/**
 * Report → results to ingest. A case links to an existing QualityLoom case through, in order: a `testCaseId`
 * property ("TC-12"; set under `properties:` in a Maestro flow), an id of the form "TC-12" (Maestro's `junitId`),
 * then the usual title rules (a TC-n in the name, the exact title). A case's start time ("timestamp") becomes the
 * result's execution time.
 */
export function junitToResults(
  report: JUnitReport,
  options: {
    /** Zone of timestamps written without one, in minutes east of UTC; default: the server's time zone */
    utcOffsetMinutes?: number | null;
    /** The upload time */
    now?: Date;
  } = {}
): IngestResult[] {
  const location = locationLabel(report);
  const now = options.now ?? new Date();
  return report.cases.map(c => {
    const priority = c.properties.priority?.toLowerCase();
    return {
      title: c.name,
      status: c.status,
      durationMs: c.durationMs,
      executedAt: startTimeBefore(
        parseTimestamp(c.timestamp, options.utcOffsetMinutes),
        now
      ),
      errorMessage: c.errorMessage,
      comment: [location(c), c.note].filter(Boolean).join("\n") || null,
      testCaseNumber:
        parseTestCaseReference(c.properties.testCaseId) ??
        (c.id && /^TC-\d+$/i.test(c.id) ? parseTestCaseReference(c.id) : null),
      priority: (TEST_CASE_PRIORITIES as readonly string[]).includes(
        priority ?? ""
      )
        ? (priority as IngestResult["priority"])
        : null,
    };
  });
}

/** "Maestro run on Pixel 6" style summary of the devices in a report, for the run description */
export function describeDevices(report: JUnitReport): string | null {
  const devices = Array.from(
    new Set(report.suites.map(s => s.device).filter((d): d is string => !!d))
  );
  if (!devices.length) return null;
  const shown = devices.slice(0, 5).join(", ");
  return devices.length > 5 ? `${shown} and ${devices.length - 5} more` : shown;
}
