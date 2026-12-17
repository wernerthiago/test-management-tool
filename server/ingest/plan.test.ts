import { describe, expect, it } from "vitest";
import type { TestCaseRef } from "../db";
import {
  MAX_TEXT_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_WARNINGS,
  caseTitle,
  cleanDuration,
  cleanText,
  cleanTitle,
  findTestCaseReferenceInTitle,
  parseTestCaseReference,
  planRun,
  type IngestResult,
} from "./plan";

const CASES: TestCaseRef[] = [
  { id: "c12", testCaseNumber: 12, title: "Login works" },
  { id: "c7-new", testCaseNumber: 7, title: "Duplicate title" },
  { id: "c3-old", testCaseNumber: 3, title: "Duplicate title" },
];

function ids() {
  let n = 0;
  return () => `new-${++n}`;
}

function result(overrides: Partial<IngestResult> = {}): IngestResult {
  return { title: "Some test", status: "passed", ...overrides };
}

describe("parseTestCaseReference", () => {
  it.each([
    ["TC-12", 12],
    ["tc-12", 12],
    [" TC-12 ", 12],
    ["12", 12],
    [12, 12],
  ])("reads %j as %d", (value, expected) => {
    expect(parseTestCaseReference(value)).toBe(expected);
  });

  it.each([
    ["TC-0"],
    ["TC-"],
    ["TC-12a"],
    ["login"],
    [""],
    [-3],
    [1.5],
    [null],
    [undefined],
  ])("rejects %j", value => {
    expect(parseTestCaseReference(value)).toBeNull();
  });
});

describe("findTestCaseReferenceInTitle", () => {
  it("finds a TC number anywhere in the title, as the Playwright reporter always has", () => {
    expect(findTestCaseReferenceInTitle("checkout TC-42 with saved card")).toBe(
      42
    );
    expect(findTestCaseReferenceInTitle("TC-7_login")).toBe(7);
    expect(findTestCaseReferenceInTitle("no reference")).toBeNull();
  });
});

describe("cleaning", () => {
  it("strips terminal colours and control characters from messages", () => {
    expect(
      cleanText("\u001b[31mExpected\u001b[39m: 1\u0000\n  at line 3 ")
    ).toBe("Expected: 1\n  at line 3");
  });

  it("returns null for empty or non-text values", () => {
    expect(cleanText("   ")).toBeNull();
    expect(cleanText(undefined)).toBeNull();
    expect(cleanText(42)).toBeNull();
  });

  it("cuts long messages so they fit the TEXT column, marking the cut", () => {
    const text = cleanText("x".repeat(MAX_TEXT_LENGTH + 500))!;
    expect(text).toHaveLength(MAX_TEXT_LENGTH);
    expect(text.endsWith("… (truncated)")).toBe(true);
  });

  it("makes titles single-line and cuts them to the column size", () => {
    expect(cleanTitle("  Login\n  works\t")).toBe("Login works");
    expect(cleanTitle("")).toBe("(untitled)");
    expect(cleanTitle("t".repeat(800))).toHaveLength(MAX_TITLE_LENGTH);
  });

  it("titles a test in describe blocks with them, as Playwright prints it", () => {
    expect(caseTitle("works", ["Login", "with SSO"])).toBe(
      "Login › with SSO › works"
    );
    expect(caseTitle(" works\n", ["", " Login\t"])).toBe("Login › works");
    expect(caseTitle("works", [])).toBe(cleanTitle("works"));
    expect(caseTitle("", null)).toBe("(untitled)");
    expect(caseTitle("t".repeat(400), ["d".repeat(400)])).toHaveLength(
      MAX_TITLE_LENGTH
    );
  });

  it("rounds durations and drops impossible ones", () => {
    expect(cleanDuration(12.6)).toBe(13);
    expect(cleanDuration(-1)).toBeNull();
    expect(cleanDuration(Number.NaN)).toBeNull();
    expect(cleanDuration("12")).toBeNull();
    expect(cleanDuration(1e12)).toBe(2_147_483_647);
  });
});

describe("planRun", () => {
  it("links an explicit reference first, even when the title names another case", () => {
    const plan = planRun(
      CASES,
      [result({ title: "TC-7 Login works", testCaseNumber: 12 })],
      ids()
    );

    expect(plan.executions[0].testCaseId).toBe("c12");
    expect(plan.matches[0]).toMatchObject({
      testCase: "TC-12",
      matchedBy: "reference",
    });
  });

  it("links a TC number in the title", () => {
    const plan = planRun(
      CASES,
      [result({ title: "TC-12 renamed in code" })],
      ids()
    );

    expect(plan.executions[0].testCaseId).toBe("c12");
    expect(plan.newCases).toHaveLength(0);
  });

  it("links by exact title, choosing the newest case when titles repeat", () => {
    const plan = planRun(CASES, [result({ title: "Duplicate title" })], ids());

    expect(plan.executions[0].testCaseId).toBe("c7-new");
    expect(plan.matches[0]).toMatchObject({
      testCase: "TC-7",
      matchedBy: "title",
    });
  });

  it("falls back to the title and warns when a reference does not exist", () => {
    const plan = planRun(
      CASES,
      [result({ title: "Login works", testCaseNumber: 99 })],
      ids()
    );

    expect(plan.executions[0].testCaseId).toBe("c12");
    expect(plan.warnings).toEqual([
      'TC-99 (from "Login works") does not exist in this project; matched by title instead',
    ]);
  });

  it("creates one case per new title, shared by repeated results (e.g. the same flow on two devices)", () => {
    const plan = planRun(
      CASES,
      [
        result({ title: "New flow", priority: "high" }),
        result({ title: "New flow", status: "failed" }),
        result({ title: "Another flow" }),
      ],
      ids()
    );

    expect(plan.newCases).toEqual([
      { id: "new-1", title: "New flow", priority: "high" },
      { id: "new-2", title: "Another flow", priority: "medium" },
    ]);
    expect(plan.executions.map(e => e.testCaseId)).toEqual([
      "new-1",
      "new-1",
      "new-2",
    ]);
    expect(plan.matches.map(m => m.matchedBy)).toEqual([
      "created",
      "created",
      "created",
    ]);
  });

  describe("tests in describe blocks", () => {
    // What reporters that sent only the test's own title created
    const OLD_CASE: TestCaseRef = {
      id: "old",
      testCaseNumber: 20,
      title: "works",
    };

    it("gives tests with the same title in different describe blocks a case each", () => {
      const plan = planRun(
        [],
        [
          result({ title: "works", suitePath: ["Login"] }),
          result({ title: "works", suitePath: ["Search"], status: "failed" }),
        ],
        ids()
      );

      expect(plan.newCases.map(c => c.title)).toEqual([
        "Login › works",
        "Search › works",
      ]);
      expect(plan.executions.map(e => e.testCaseId)).toEqual([
        "new-1",
        "new-2",
      ]);
      expect(plan.matches.map(m => m.title)).toEqual([
        "Login › works",
        "Search › works",
      ]);
    });

    it("still links a test to a case named by its own title alone, so existing cases keep their history", () => {
      const plan = planRun(
        [OLD_CASE],
        [result({ title: "works", suitePath: ["Login"] })],
        ids()
      );

      expect(plan.executions[0].testCaseId).toBe("old");
      expect(plan.matches[0]).toMatchObject({
        title: "Login › works",
        testCase: "TC-20",
        matchedBy: "title",
      });
      expect(plan.newCases).toEqual([]);
      expect(plan.warnings).toEqual([]);
    });

    it("prefers a case with the full title to one with the test's own title", () => {
      const plan = planRun(
        [{ id: "full", testCaseNumber: 21, title: "Login › works" }, OLD_CASE],
        [result({ title: "works", suitePath: ["Login"] })],
        ids()
      );

      expect(plan.executions[0].testCaseId).toBe("full");
    });

    it("gives no test the case named by its own title when other tests of the upload have that title too", () => {
      const plan = planRun(
        [OLD_CASE],
        [
          // The same test in two browsers, then another test with the same title
          result({ title: "works", suitePath: ["Login"] }),
          result({ title: "works", suitePath: ["Login"] }),
          result({ title: "works", suitePath: ["Search"] }),
        ],
        ids()
      );

      expect(plan.newCases.map(c => c.title)).toEqual([
        "Login › works",
        "Search › works",
      ]);
      expect(plan.executions.map(e => e.testCaseId)).toEqual([
        "new-1",
        "new-1",
        "new-2",
      ]);
      expect(plan.warnings).toEqual([
        '"Login › works" gets a new case rather than TC-20 "works": 2 tests in this upload are titled "works". Link the right one to TC-20 to keep its history there',
        '"Search › works" gets a new case rather than TC-20 "works": 2 tests in this upload are titled "works". Link the right one to TC-20 to keep its history there',
      ]);
    });

    it("keeps the case for a top-level test with that title, while the test in describe blocks gets a new one", () => {
      const plan = planRun(
        [OLD_CASE],
        [
          result({ title: "works" }),
          result({ title: "works", suitePath: ["Login"] }),
        ],
        ids()
      );

      expect(plan.executions.map(e => e.testCaseId)).toEqual(["old", "new-1"]);
      expect(plan.newCases.map(c => c.title)).toEqual(["Login › works"]);
    });

    it("does not count a test linked by reference as sharing the title", () => {
      const plan = planRun(
        [OLD_CASE, ...CASES],
        [
          result({ title: "works", suitePath: ["Login"], testCaseNumber: 12 }),
          result({ title: "works", suitePath: ["Search"] }),
        ],
        ids()
      );

      expect(plan.executions.map(e => e.testCaseId)).toEqual(["c12", "old"]);
      expect(plan.warnings).toEqual([]);
    });

    it("looks for a TC number in the test's own title only, not in its describe blocks", () => {
      const plan = planRun(
        CASES,
        [
          result({ title: "pays", suitePath: ["TC-12 Checkout"] }),
          result({ title: "TC-7 pays", suitePath: ["Checkout"] }),
        ],
        ids()
      );

      expect(plan.matches.map(m => [m.title, m.testCase])).toEqual([
        ["TC-12 Checkout › pays", null],
        ["Checkout › TC-7 pays", "TC-7"],
      ]);
    });
  });

  it("reports each distinct warning once", () => {
    const plan = planRun(
      [],
      [result({ testCaseNumber: 99 }), result({ testCaseNumber: 99 })],
      ids()
    );

    expect(plan.warnings).toHaveLength(1);
  });

  it("keeps status, duration, error and comment, cleaned", () => {
    const plan = planRun(
      [],
      [
        result({
          status: "failed",
          durationMs: 1234.4,
          errorMessage: "\u001b[31mboom\u001b[0m",
          comment: "  ",
        }),
      ],
      ids()
    );

    expect(plan.executions[0]).toEqual({
      testCaseId: "new-1",
      status: "failed",
      duration: 1234,
      errorMessage: "boom",
      comment: null,
    });
  });

  it("caps the number of warnings", () => {
    const results = Array.from({ length: MAX_WARNINGS + 10 }, (_, i) =>
      result({ title: `t${i}`, testCaseNumber: 1000 + i })
    );

    expect(planRun([], results, ids()).warnings).toHaveLength(MAX_WARNINGS);
  });
});
