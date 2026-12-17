import { describe, expect, it } from "vitest";
import { formatDuration } from "../../shared/format";
import {
  buildReportRows,
  escapeHtml,
  folderPath,
  renderRunReportHtml,
  reportFileName,
  summarize,
  type RunReportInput,
} from "./runReport";

const OPTIONS = {
  appTitle: "QualityLoom",
  generatedAt: new Date("2026-12-17T10:00:00Z"),
};

function input(overrides: Partial<RunReportInput> = {}): RunReportInput {
  return {
    project: { name: "Mobile App" },
    run: {
      runNumber: 12,
      name: "Nightly",
      description: null,
      createdBy: "user-1",
      createdAt: new Date("2026-12-17T02:00:00Z"),
      completedAt: null,
    },
    executions: [],
    folders: [],
    ...overrides,
  };
}

function execution(
  overrides: Partial<RunReportInput["executions"][number]> = {}
): RunReportInput["executions"][number] {
  return {
    testCaseNumber: 1,
    title: "A test",
    folderId: null,
    status: "passed",
    executedAt: null,
    duration: null,
    comment: null,
    errorMessage: null,
    ...overrides,
  };
}

describe("escapeHtml", () => {
  it("escapes every character that can open markup or end an attribute", () => {
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe(
      "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;"
    );
  });

  it("turns null and undefined into an empty string", () => {
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(undefined)).toBe("");
  });
});

describe("renderRunReportHtml", () => {
  it("never emits markup from data, wherever the data appears", () => {
    const evil = `<script>alert(1)</script>`;
    const html = renderRunReportHtml(
      input({
        project: { name: evil },
        run: { ...input().run, name: evil, description: evil },
        executions: [
          execution({
            title: evil,
            folderId: "f1",
            status: "failed",
            errorMessage: evil,
            comment: evil,
          }),
        ],
        folders: [{ id: "f1", name: evil, parentId: null }],
      }),
      { ...OPTIONS, appTitle: evil }
    );

    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("is self-contained: no scripts, stylesheets or remote resources", () => {
    const html = renderRunReportHtml(
      input({ executions: [execution()] }),
      OPTIONS
    );

    expect(html).not.toMatch(/<script|<link|\ssrc=|https?:\/\//i);
  });

  it("shows a status filter only when the run has more than one status", () => {
    const single = renderRunReportHtml(
      input({ executions: [execution(), execution({ testCaseNumber: 2 })] }),
      OPTIONS
    );
    const mixed = renderRunReportHtml(
      input({
        executions: [
          execution(),
          execution({ testCaseNumber: 2, status: "failed" }),
        ],
      }),
      OPTIONS
    );

    expect(single).not.toContain('name="status-filter"');
    expect(mixed).toContain('id="filter-failed"');
    expect(mixed).not.toContain('id="filter-blocked"');
  });

  it("cuts very long error messages", () => {
    const html = renderRunReportHtml(
      input({
        executions: [
          execution({ status: "failed", errorMessage: "x".repeat(50_000) }),
        ],
      }),
      OPTIONS
    );

    expect(html).toContain("… (truncated)");
    expect(html).not.toContain("x".repeat(20_001));
  });

  it("says where an automated run came from", () => {
    const html = renderRunReportHtml(
      input({ run: { ...input().run, createdBy: "playwright-reporter" } }),
      OPTIONS
    );

    expect(html).toContain("Source: Playwright");
  });

  it("handles a run without test cases", () => {
    const html = renderRunReportHtml(input(), OPTIONS);

    expect(html).toContain("This run has no test cases.");
  });
});

describe("buildReportRows", () => {
  it("lists failures first, then blocked, then the rest by test case number", () => {
    const rows = buildReportRows(
      input({
        executions: [
          execution({ testCaseNumber: 3, status: "passed" }),
          execution({ testCaseNumber: 4, status: "blocked" }),
          execution({ testCaseNumber: 1, status: "not_run" }),
          execution({ testCaseNumber: 5, status: "failed" }),
          execution({ testCaseNumber: 2, status: "failed" }),
        ],
      })
    );

    expect(rows.map(r => r.testCaseNumber)).toEqual([2, 5, 4, 1, 3]);
  });

  it("labels executions whose test case was deleted", () => {
    const [row] = buildReportRows(
      input({ executions: [execution({ testCaseNumber: null, title: null })] })
    );

    expect(row.title).toBe("(deleted test case)");
  });
});

describe("summarize", () => {
  it("counts statuses, pass rate, executed tests and total duration", () => {
    const summary = summarize(
      buildReportRows(
        input({
          executions: [
            execution({ status: "passed", duration: 1000 }),
            execution({ status: "passed", duration: 500 }),
            execution({ status: "failed" }),
            execution({ status: "not_run" }),
          ],
        })
      )
    );

    expect(summary.total).toBe(4);
    expect(summary.counts).toEqual({
      passed: 2,
      failed: 1,
      blocked: 0,
      skipped: 0,
      not_run: 1,
    });
    expect(summary.passRate).toBe(50);
    expect(summary.executed).toBe(3);
    expect(summary.totalDuration).toBe(1500);
  });

  it("reports no duration and a 0% pass rate for an empty run", () => {
    const summary = summarize([]);

    expect(summary.totalDuration).toBeNull();
    expect(summary.passRate).toBe(0);
  });
});

describe("folderPath", () => {
  const folders = [
    { id: "root", name: "Checkout", parentId: null },
    { id: "child", name: "Payments", parentId: "root" },
    { id: "loop-a", name: "A", parentId: "loop-b" },
    { id: "loop-b", name: "B", parentId: "loop-a" },
  ];

  it("joins the folder and its parents", () => {
    expect(folderPath("child", folders)).toBe("Checkout / Payments");
  });

  it("returns null outside folders and for unknown folders", () => {
    expect(folderPath(null, folders)).toBeNull();
    expect(folderPath("missing", folders)).toBeNull();
  });

  it("stops at a parent cycle", () => {
    expect(folderPath("loop-a", folders)).toBe("B / A");
  });
});

describe("reportFileName", () => {
  it("keeps the run number and a file-safe name", () => {
    expect(
      reportFileName({ runNumber: 3, name: "Regressão / release 2.1" })
    ).toBe("TR-3_Regressao_release_2.1.html");
  });

  it("falls back to the run number alone", () => {
    expect(reportFileName({ runNumber: 3, name: "///" })).toBe("TR-3.html");
  });
});

describe("formatDuration", () => {
  it.each([
    [850, "850 ms"],
    [12_400, "12.4 s"],
    [185_000, "3 min 05 s"],
    [3_720_000, "1 h 02 min"],
  ])("formats %i ms as %s", (ms, expected) => {
    expect(formatDuration(ms)).toBe(expected);
  });
});
