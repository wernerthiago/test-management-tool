import { describe, expect, it } from "vitest";
import { playwrightToResults, type PlaywrightResult } from "./playwright";

function result(overrides: Partial<PlaywrightResult> = {}): PlaywrightResult {
  return { testCaseTitle: "works", status: "passed", ...overrides };
}

describe("playwrightToResults", () => {
  it("passes on the title, describe blocks, reference and the rest of a result", () => {
    expect(
      playwrightToResults([
        result({
          suitePath: ["Login"],
          status: "failed",
          duration: 12,
          errorMessage: "boom",
          comment: "note",
          testCaseId: "TC-4",
          priority: "high",
        }),
      ])
    ).toEqual([
      {
        title: "works",
        suitePath: ["Login"],
        status: "failed",
        durationMs: 12,
        errorMessage: "boom",
        comment: "note",
        testCaseNumber: 4,
        priority: "high",
      },
    ]);
  });

  it("notes each result's Playwright project when the upload covers several, before its own comment", () => {
    const results = playwrightToResults([
      result({ playwrightProject: "chromium" }),
      result({ playwrightProject: "Mobile Chrome", comment: "slow device" }),
      result({ playwrightProject: null }),
    ]);

    expect(results.map(r => r.comment)).toEqual([
      "Playwright project: chromium",
      "Playwright project: Mobile Chrome\nslow device",
      null,
    ]);
  });

  it("notes nothing when every result comes from the same project", () => {
    const results = playwrightToResults([
      result({ playwrightProject: "chromium" }),
      result({ playwrightProject: "chromium", comment: "kept" }),
    ]);

    expect(results.map(r => r.comment)).toEqual([null, "kept"]);
  });
});
