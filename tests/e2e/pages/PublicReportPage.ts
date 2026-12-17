import { Page, Locator, Response } from "@playwright/test";

export type ReportStatus =
  | "passed"
  | "failed"
  | "blocked"
  | "skipped"
  | "not_run";

/** The public HTML report of a test run (/share/runs/:token), opened without signing in. */
export class PublicReportPage {
  readonly page: Page;
  readonly title: Locator;
  readonly total: Locator;
  readonly rows: Locator;
  readonly notAvailableHeading: Locator;

  constructor(page: Page) {
    this.page = page;
    this.title = page.getByTestId("report-title");
    this.total = page.getByTestId("report-total");
    this.rows = page.getByTestId("report-row");
    this.notAvailableHeading = page.getByRole("heading", {
      name: "Report not available",
    });
  }

  /** Opens a share URL (absolute, or a /share/... path resolved against the app's base URL). */
  async goto(url: string, baseUrl?: string): Promise<Response | null> {
    return this.page.goto(baseUrl ? new URL(url, baseUrl).toString() : url);
  }

  count(status: ReportStatus): Locator {
    return this.page.getByTestId(`report-count-${status}`);
  }

  /** The row of a test case by its exact ID, e.g. row(3) for TC-3 (not TC-30). */
  row(testCaseNumber: number): Locator {
    return this.rows.filter({
      has: this.page.locator("td.id", {
        hasText: new RegExp(`^TC-${testCaseNumber}$`),
      }),
    });
  }

  rowStatus(testCaseNumber: number): Locator {
    return this.row(testCaseNumber).getByTestId("report-status");
  }

  /** Clicks a status filter chip; 'all' shows every row again. */
  async filterBy(status: ReportStatus | "all") {
    await this.page.locator(`label[for="filter-${status}"]`).click();
  }

  get visibleRows(): Locator {
    return this.rows.filter({ visible: true });
  }
}
