import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { MAX_RESULTS } from "./plan";
import {
  JUnitParseError,
  describeDevices,
  junitToResults,
  parseJUnitXml,
} from "./junit";

/** The sample Maestro report that `pnpm test:reporters` and the E2E suite upload */
const MAESTRO_SAMPLE = readFileSync(
  path.resolve(import.meta.dirname, "../../tests/reporters/maestro/report.xml"),
  "utf8"
);

const suite = (cases: string, attributes = 'name="Test Suite"') =>
  `<?xml version='1.0' encoding='UTF-8'?>\n<testsuites>\n  <testsuite ${attributes}>\n${cases}\n  </testsuite>\n</testsuites>`;

describe("parseJUnitXml: Maestro reports", () => {
  const report = parseJUnitXml(MAESTRO_SAMPLE);
  const byName = (name: string) =>
    report.cases.find(c => c.name.startsWith(name))!;

  it("reads every flow with its suite and device", () => {
    expect(report.cases).toHaveLength(6);
    expect(report.suites).toEqual([
      { name: "Test Suite", device: "Pixel 7 - API 34 (emulator-5554)" },
    ]);
    expect(byName("Sample: login").device).toBe(
      "Pixel 7 - API 34 (emulator-5554)"
    );
  });

  it("maps Maestro's status attribute", () => {
    expect(report.cases.map(c => [c.rawStatus, c.status])).toEqual([
      ["SUCCESS", "passed"],
      ["SUCCESS", "passed"],
      ["ERROR", "failed"],
      ["WARNING", "passed"],
      ["CANCELED", "not_run"],
      ["SUCCESS", "passed"],
    ]);
  });

  it("keeps the failure text as the error message", () => {
    expect(byName("Sample: checkout").errorMessage).toBe(
      'Assertion is false: "Order confirmed" is visible'
    );
  });

  it("notes a warning on a flow that passed", () => {
    expect(byName("Sample: edit profile").note).toBe(
      "Warning: the flow passed with warnings"
    );
  });

  it("converts time from seconds to milliseconds", () => {
    expect(report.cases.map(c => c.durationMs)).toEqual([
      7418, 5020, 12731, 9500, 0, 7243,
    ]);
  });

  it("reads flow properties inside <properties>", () => {
    expect(byName("Sample: login").properties).toEqual({
      testCaseId: "TC-1",
      tags: "smoke, auth",
    });
  });

  it("links by testCaseId property, by a junitId of the form TC-n, and passes the priority on", () => {
    const results = junitToResults(report);

    expect(results.map(r => r.testCaseNumber)).toEqual([
      1,
      2,
      null,
      null,
      null,
      null,
    ]);
    expect(results[2]).toMatchObject({
      title: "Sample: checkout fails",
      status: "failed",
      priority: "high",
    });
    expect(results[3].comment).toBe("Warning: the flow passed with warnings");
  });

  it("describes the devices for the run description", () => {
    expect(describeDevices(report)).toBe("Pixel 7 - API 34 (emulator-5554)");
  });

  it("takes each flow's start time from its timestamp, in the runner's UTC offset", () => {
    const results = junitToResults(report, {
      utcOffsetMinutes: 60,
      now: new Date("2026-12-17T12:00:00Z"),
    });

    expect(report.cases[0].timestamp).toBe("2026-12-17T10:15:30");
    expect(results[0].executedAt).toEqual(new Date("2026-12-17T09:15:30Z"));
    expect(results.every(r => r.executedAt instanceof Date)).toBe(true);
  });
});

describe("execution times", () => {
  const at = (attributes: string) =>
    junitToResults(
      parseJUnitXml(
        suite(
          `<testcase name="t" ${attributes}/>`,
          'name="s" timestamp="2026-12-18T10:00:00Z"'
        )
      ),
      { utcOffsetMinutes: 0, now: new Date("2026-12-18T12:00:00Z") }
    )[0].executedAt;

  it("uses the suite's timestamp when the case has none, the case's own otherwise", () => {
    expect(at("")).toEqual(new Date("2026-12-18T10:00:00Z"));
    expect(at('timestamp="2026-12-18T11:00:00Z"')).toEqual(
      new Date("2026-12-18T11:00:00Z")
    );
  });

  it("falls back to the upload time for a start in the future or an unreadable one", () => {
    expect(at('timestamp="2026-12-18T12:04:59Z"')).toEqual(
      new Date("2026-12-18T12:04:59Z")
    );
    expect(at('timestamp="2026-12-18T12:05:01Z"')).toBeNull();
    expect(at('timestamp="yesterday"')).toBeNull();
  });

  it("falls back to the upload time without any timestamp", () => {
    const [result] = junitToResults(
      parseJUnitXml(suite('<testcase name="t"/>'))
    );
    expect(result.executedAt).toBeNull();
  });
});

describe("parseJUnitXml: other JUnit producers", () => {
  it("reads <failure>, <error> and <skipped> when there is no status attribute", () => {
    const report = parseJUnitXml(
      suite(`
    <testcase name="ok" time="0.25"/>
    <testcase name="broken"><failure message="expected 1" type="AssertionError">expected 1\n  at spec.js:3</failure></testcase>
    <testcase name="crashed"><error message="TypeError: x is undefined"/></testcase>
    <testcase name="later"><skipped message="not ready"/></testcase>
    <testcase name="todo"><skipped/></testcase>`)
    );

    expect(
      report.cases.map(c => [
        c.name,
        c.status,
        c.errorMessage,
        c.note,
        c.durationMs,
      ])
    ).toEqual([
      ["ok", "passed", null, null, 250],
      ["broken", "failed", "expected 1\n  at spec.js:3", null, null],
      ["crashed", "failed", "TypeError: x is undefined", null, null],
      ["later", "skipped", null, "not ready", null],
      ["todo", "skipped", null, null, null],
    ]);
  });

  it("joins a failure message and a different body", () => {
    const [testCase] = parseJUnitXml(
      suite(
        '<testcase name="t"><failure message="Timeout">stack trace here</failure></testcase>'
      )
    ).cases;

    expect(testCase.errorMessage).toBe("Timeout\n\nstack trace here");
  });

  it("accepts a <testsuite> root, nested suites, CDATA and escaped text", () => {
    const report = parseJUnitXml(`<testsuite name="outer">
  <testcase name="a &amp; b"/>
  <testsuite name="inner"><testcase name="c"><failure><![CDATA[x < y]]></failure></testcase></testsuite>
</testsuite>`);

    expect(report.cases.map(c => [c.name, c.suite, c.errorMessage])).toEqual([
      ["a & b", "outer", null],
      ["c", "inner", "x < y"],
    ]);
  });

  it("reads properties written directly under <testcase> or as text", () => {
    const [testCase] = parseJUnitXml(
      suite(
        '<testcase name="t"><property name="testCaseId" value="TC-4"/><property name="priority">critical</property></testcase>'
      )
    ).cases;

    expect(testCase.properties).toEqual({
      testCaseId: "TC-4",
      priority: "critical",
    });
    expect(
      junitToResults(
        parseJUnitXml(
          suite(
            '<testcase name="t"><property name="priority">critical</property></testcase>'
          )
        )
      )[0].priority
    ).toBe("critical");
  });

  it("ignores an id that is not a TC reference and an unknown priority", () => {
    const [result] = junitToResults(
      parseJUnitXml(
        suite(
          '<testcase id="login-flow" name="Login"><properties><property name="priority" value="urgent"/></properties></testcase>'
        )
      )
    );

    expect(result).toMatchObject({
      title: "Login",
      testCaseNumber: null,
      priority: null,
    });
  });

  it("tolerates a byte order mark and an unparseable time", () => {
    const [testCase] = parseJUnitXml(
      "\uFEFF" + suite('<testcase name="t" time="n/a"/>')
    ).cases;

    expect(testCase.durationMs).toBeNull();
  });

  it("notes the device of each result when the report covers several devices", () => {
    const xml = `<testsuites>
  <testsuite name="Test Suite" device="Pixel 7"><testcase name="Login" status="SUCCESS"/></testsuite>
  <testsuite name="Test Suite" device="iPhone 15"><testcase name="Login" status="ERROR"><failure>Timeout</failure></testcase></testsuite>
</testsuites>`;
    const report = parseJUnitXml(xml);

    expect(junitToResults(report).map(r => [r.status, r.comment])).toEqual([
      ["passed", "Device: Pixel 7"],
      ["failed", "Device: iPhone 15"],
    ]);
    expect(describeDevices(report)).toBe("Pixel 7, iPhone 15");
  });

  it("notes the suite when several suites ran on no named device", () => {
    const xml = `<testsuites><testsuite name="shard-1"><testcase name="a"/></testsuite><testsuite name="shard-2"><testcase name="b"/></testsuite></testsuites>`;

    expect(junitToResults(parseJUnitXml(xml)).map(r => r.comment)).toEqual([
      "Suite: shard-1",
      "Suite: shard-2",
    ]);
  });
});

describe("parseJUnitXml: rejected uploads", () => {
  const rejects = (xml: string, message: RegExp) => {
    expect(() => parseJUnitXml(xml)).toThrow(JUnitParseError);
    expect(() => parseJUnitXml(xml)).toThrow(message);
  };

  it("refuses DOCTYPE and ENTITY declarations (entity expansion attacks)", () => {
    rejects(
      `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol">]><testsuites/>`,
      /DOCTYPE or ENTITY/
    );
    rejects(`<!doctype x><testsuites/>`, /DOCTYPE or ENTITY/);
  });

  it("refuses malformed XML, saying where", () => {
    rejects(
      `<testsuites><testsuite><testcase name="x"></testsuite></testsuites>`,
      /Malformed XML at line 1/
    );
  });

  it("refuses XML that is not a JUnit report", () => {
    rejects(
      `<html><body/></html>`,
      /root element must be <testsuites> or <testsuite>/
    );
  });

  it("refuses an empty body or a report without test cases", () => {
    rejects("   ", /empty/);
    rejects(`<testsuites><testsuite name="s"/></testsuites>`, /no test cases/);
  });

  it(`refuses more than ${MAX_RESULTS} test cases`, () => {
    rejects(suite('<testcase name="t"/>'.repeat(MAX_RESULTS + 1)), /at most/);
  });
});
