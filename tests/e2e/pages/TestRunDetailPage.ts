import { Page, Locator, Download } from '@playwright/test';

export class TestRunDetailPage {
  readonly page: Page;
  readonly backButton: Locator;
  readonly exportMenuButton: Locator;
  readonly exportPdfButton: Locator;
  readonly exportHtmlButton: Locator;
  readonly shareButton: Locator;
  readonly viewGraphButton: Locator;
  readonly heading: Locator;
  readonly editTestRunButton: Locator;
  
  // Statistics cards
  readonly totalCount: Locator;
  readonly passedCount: Locator;
  readonly failedCount: Locator;
  readonly notRunCount: Locator;
  
  // Test executions table
  readonly executionsTable: Locator;
  /** One cell per execution row, in table order: assert with `toHaveText([...])` */
  readonly executionCaseIds: Locator;
  readonly executionTitles: Locator;
  readonly executionStatuses: Locator;
  readonly executionDurations: Locator;
  readonly selectAllCheckbox: Locator;
  readonly bulkPassedButton: Locator;
  readonly bulkFailedButton: Locator;
  readonly bulkBlockedButton: Locator;
  readonly bulkSkippedButton: Locator;
  readonly clearSelectionButton: Locator;
  readonly selectedCountText: Locator;
  
  // Edit dialog
  readonly editDialogTitle: Locator;
  readonly editNameInput: Locator;
  readonly editDescriptionInput: Locator;
  readonly editSelectTestCasesButton: Locator;
  readonly saveChangesButton: Locator;
  readonly editCancelButton: Locator;
  
  // Graph modal
  readonly graphModalTitle: Locator;
  readonly downloadChartButton: Locator;
  readonly closeGraphButton: Locator;

  // Share dialog
  readonly shareDialog: Locator;
  readonly shareUrlInput: Locator;
  readonly shareStatusText: Locator;
  readonly shareNoneText: Locator;
  readonly shareExpirySelect: Locator;
  readonly shareCreateButton: Locator;
  readonly shareReplaceButton: Locator;
  readonly shareRevokeButton: Locator;
  readonly shareConfirmButton: Locator;

  constructor(page: Page) {
    this.page = page;
    
    // Header buttons
    this.backButton = page.getByRole('button', { name: 'Back' });
    this.exportMenuButton = page.getByTestId('run-export');
    this.exportPdfButton = page.getByTestId('run-export-pdf');
    this.exportHtmlButton = page.getByTestId('run-export-html');
    this.shareButton = page.getByTestId('run-share');
    this.viewGraphButton = page.getByRole('button', { name: 'View Graph' });
    this.heading = page.getByRole('heading', { level: 1 });
    this.editTestRunButton = page.getByRole('button', { name: 'Edit Test Run' });
    
    // Statistics cards - locate by finding the card grid container first, then find each stat
    const statsContainer = page.locator('div.grid').filter({ has: page.getByText('Total') });
    this.totalCount = statsContainer.locator('div:has-text("Total")').locator('div.text-2xl').first();
    this.passedCount = statsContainer.locator('div:has-text("Passed")').locator('div.text-2xl').first();
    this.failedCount = statsContainer.locator('div:has-text("Failed")').locator('div.text-2xl').first();
    this.notRunCount = statsContainer.locator('div:has-text("Not Run")').locator('div.text-2xl').first();
    
    // Executions table
    this.executionsTable = page.getByRole('table');
    this.executionCaseIds = page.getByTestId('execution-case-id');
    this.executionTitles = page.getByTestId('execution-title');
    this.executionStatuses = page.getByTestId('execution-status');
    this.executionDurations = page.getByTestId('execution-duration');
    this.selectAllCheckbox = page.getByRole('row', { name: /Test Case ID Title Status/ }).getByRole('checkbox');
    this.bulkPassedButton = page.getByRole('button', { name: 'Passed' }).first();
    this.bulkFailedButton = page.getByRole('button', { name: 'Failed' }).first();
    this.bulkBlockedButton = page.getByRole('button', { name: 'Blocked' });
    this.bulkSkippedButton = page.getByRole('button', { name: 'Skipped' });
    this.clearSelectionButton = page.getByRole('button', { name: 'Clear' });
    this.selectedCountText = page.getByText(/\d+ selected/);
    
    // Edit dialog
    this.editDialogTitle = page.getByRole('heading', { name: 'Edit Test Run' });
    this.editNameInput = page.getByRole('textbox', { name: 'Name *' });
    this.editDescriptionInput = page.getByRole('textbox', { name: 'Description' });
    this.editSelectTestCasesButton = page.getByRole('dialog', { name: 'Edit Test Run' })
      .getByRole('button', { name: /test case\(s\) selected/i });
    this.saveChangesButton = page.getByRole('button', { name: 'Save Changes' });
    this.editCancelButton = page.getByRole('dialog', { name: 'Edit Test Run' }).getByRole('button', { name: 'Cancel' });
    
    // Graph modal
    this.graphModalTitle = page.getByText('Test Run Results');
    this.downloadChartButton = page.getByRole('button').filter({ hasText: '' }).nth(1); // Download icon button
    this.closeGraphButton = page.getByRole('button').filter({ hasText: '' }).last(); // Close X button

    // Share dialog
    this.shareDialog = page.getByTestId('share-dialog');
    this.shareUrlInput = page.getByTestId('share-url');
    this.shareStatusText = page.getByTestId('share-status');
    this.shareNoneText = page.getByTestId('share-none');
    this.shareExpirySelect = page.getByTestId('share-expiry');
    this.shareCreateButton = page.getByTestId('share-create');
    this.shareReplaceButton = page.getByTestId('share-replace');
    this.shareRevokeButton = page.getByTestId('share-revoke');
    this.shareConfirmButton = page.getByTestId('share-confirm');
  }

  async goto(testRunId: string) {
    const baseUrl = process.env.BASE_URL || await (async () => {
      try {
        const fs = await import('fs');
        const path = await import('path');
        const content = fs.readFileSync(path.resolve(__dirname, '../global-state.json'), 'utf-8');
        const parsed = JSON.parse(content);
        return parsed.baseUrl || 'http://localhost:3000';
      } catch (e) {
        return 'http://localhost:3000';
      }
    })();

    await this.page.goto(new URL(`/test-runs/${testRunId}`, baseUrl).toString());
    await this.page.waitForLoadState('networkidle');
  }

  async clickBack() {
    await this.backButton.click();
    await this.page.waitForLoadState('networkidle');
  }

  async getExecutionRow(testCaseNumber: string) {
    return this.page.getByRole('row', { name: new RegExp(`TC-${testCaseNumber}`) });
  }

  async updateExecutionStatus(testCaseNumber: string, status: 'Passed' | 'Failed' | 'Blocked' | 'Skipped' | 'Not Run') {
    const row = await this.getExecutionRow(testCaseNumber);
    const statusDropdown = row.getByRole('combobox');
    await statusDropdown.click();
    await this.page.getByRole('option', { name: status }).click();
    await this.page.waitForTimeout(500); // Wait for update
  }

  async selectExecution(testCaseNumber: string) {
    const row = await this.getExecutionRow(testCaseNumber);
    const checkbox = row.getByRole('checkbox');
    await checkbox.click();
  }

  async selectAllExecutions() {
    await this.selectAllCheckbox.click();
  }

  async clearSelection() {
    await this.clearSelectionButton.click();
  }

  async clickBulkAction(action: 'passed' | 'failed' | 'blocked' | 'skipped') {
    switch (action) {
      case 'passed':
        await this.bulkPassedButton.click();
        break;
      case 'failed':
        await this.bulkFailedButton.click();
        break;
      case 'blocked':
        await this.bulkBlockedButton.click();
        break;
      case 'skipped':
        await this.bulkSkippedButton.click();
        break;
    }
    await this.page.waitForTimeout(1000); // Wait for bulk update
  }

  async getStatistic(type: 'total' | 'passed' | 'failed' | 'notRun'): Promise<string> {
    let locator: Locator;
    switch (type) {
      case 'total':
        locator = this.totalCount;
        break;
      case 'passed':
        locator = this.passedCount;
        break;
      case 'failed':
        locator = this.failedCount;
        break;
      case 'notRun':
        locator = this.notRunCount;
        break;
    }
    return (await locator.textContent()) || '0';
  }

  async getExecutionStatus(testCaseNumber: string): Promise<string> {
    const row = await this.getExecutionRow(testCaseNumber);
    const statusBadge = row.locator('td').nth(3); // Status column
    return (await statusBadge.textContent()) || '';
  }

  async openEditDialog() {
    await this.editTestRunButton.click();
    await this.editDialogTitle.waitFor({ state: 'visible' });
  }

  async fillEditForm({ name, description }: { name?: string; description?: string }) {
    if (name !== undefined) {
      await this.editNameInput.clear();
      await this.editNameInput.fill(name);
    }
    if (description !== undefined) {
      await this.editDescriptionInput.clear();
      await this.editDescriptionInput.fill(description);
    }
  }

  async saveEdit() {
    await this.saveChangesButton.click();
    await this.page.waitForTimeout(1000); // Wait for save
  }

  async cancelEdit() {
    await this.editCancelButton.click();
    await this.editDialogTitle.waitFor({ state: 'hidden' });
  }

  async exportPdf() {
    await this.exportMenuButton.click();
    await this.exportPdfButton.click();
    await this.page.waitForTimeout(500); // Wait for download trigger
  }

  /** Export > HTML report; resolves with the downloaded file. */
  async exportHtml(): Promise<Download> {
    await this.exportMenuButton.click();
    const [download] = await Promise.all([this.page.waitForEvent('download'), this.exportHtmlButton.click()]);
    return download;
  }

  /** Expands an execution's error/comment details in the executions table. */
  async toggleExecutionDetails(testCaseNumber: string) {
    const row = await this.getExecutionRow(testCaseNumber);
    await row.getByTestId('execution-details-toggle').click();
  }

  async getExecutionDetails(testCaseNumber: string): Promise<Locator> {
    const row = await this.getExecutionRow(testCaseNumber);
    return row.getByTestId('execution-details');
  }

  /** The row of a test case by its exact ID, e.g. executionRow(3) for TC-3 (not TC-30). */
  executionRow(testCaseNumber: number): Locator {
    return this.page.getByTestId('execution-row').filter({
      has: this.page.getByTestId('execution-case-id').getByText(`TC-${testCaseNumber}`, { exact: true }),
    });
  }

  /**
   * Expands an execution's details and returns them, error and comment. `nth` picks among the rows of a case with
   * several results in the run (the same test in several browsers), in table order.
   */
  async openExecutionDetails(testCaseNumber: number, nth = 0): Promise<Locator> {
    const row = this.executionRow(testCaseNumber).nth(nth);
    await row.getByTestId('execution-details-toggle').click();
    return row.getByTestId('execution-details');
  }

  /** Expands an execution's details and returns its error message (assert with toHaveText / toContainText). */
  async openExecutionError(testCaseNumber: number): Promise<Locator> {
    const row = this.executionRow(testCaseNumber);
    await row.getByTestId('execution-details-toggle').click();
    return row.getByTestId('execution-error');
  }

  /** Expands an execution's details and returns its comment. */
  async openExecutionComment(testCaseNumber: number): Promise<Locator> {
    const row = this.executionRow(testCaseNumber);
    await row.getByTestId('execution-details-toggle').click();
    return row.getByTestId('execution-comment');
  }

  async openShareDialog() {
    await this.shareButton.click();
    await this.shareDialog.waitFor({ state: 'visible' });
  }

  async chooseShareExpiry(option: 'Never expires' | 'Expires in 7 days' | 'Expires in 30 days' | 'Expires in 90 days') {
    await this.shareExpirySelect.click();
    await this.page.getByRole('option', { name: option }).click();
  }

  /** Creates the run's first public link from the open Share dialog and returns its URL. */
  async createShareLink(expiry?: Parameters<TestRunDetailPage['chooseShareExpiry']>[0]): Promise<string> {
    if (expiry) await this.chooseShareExpiry(expiry);
    await this.shareCreateButton.click();
    await this.shareUrlInput.waitFor({ state: 'visible' });
    return this.shareUrlInput.inputValue();
  }

  /** Replaces the current link with a new one (the old URL stops working) and returns the new URL. */
  async replaceShareLink(): Promise<string> {
    const oldUrl = await this.shareUrlInput.inputValue();
    await this.shareReplaceButton.click();
    await this.shareConfirmButton.click();
    await this.page.waitForFunction(
      ([selector, previous]) => (document.querySelector(selector) as HTMLInputElement | null)?.value !== previous,
      ['[data-testid="share-url"]', oldUrl] as const
    );
    return this.shareUrlInput.inputValue();
  }

  async disableShareLink() {
    await this.shareRevokeButton.click();
    await this.shareConfirmButton.click();
    await this.shareNoneText.waitFor({ state: 'visible' });
  }

  async openGraphModal() {
    await this.viewGraphButton.click();
    await this.graphModalTitle.waitFor({ state: 'visible' });
  }

  async closeGraphModal() {
    await this.closeGraphButton.click();
    await this.graphModalTitle.waitFor({ state: 'hidden' });
  }

  async downloadChart() {
    await this.downloadChartButton.click();
    await this.page.waitForTimeout(500); // Wait for download
  }

  async clickTestCaseLink(testCaseNumber: string) {
    const row = await this.getExecutionRow(testCaseNumber);
    const testCaseButton = row.getByRole('button', { name: `TC-${testCaseNumber}` });
    await testCaseButton.click();
    await this.page.waitForLoadState('networkidle');
  }

  async isExecutionSelected(testCaseNumber: string): Promise<boolean> {
    const row = await this.getExecutionRow(testCaseNumber);
    const checkbox = row.getByRole('checkbox');
    return await checkbox.isChecked();
  }

  async getSelectedCount(): Promise<number> {
    try {
      const text = await this.selectedCountText.textContent();
      const match = text?.match(/(\d+) selected/);
      return match ? parseInt(match[1], 10) : 0;
    } catch {
      return 0;
    }
  }

  async hasExecution(testCaseNumber: string): Promise<boolean> {
    try {
      const row = await this.getExecutionRow(testCaseNumber);
      await row.waitFor({ state: 'visible', timeout: 2000 });
      return true;
    } catch {
      return false;
    }
  }

  /** Execution rows; assert with `await expect(page.executionRows).toHaveCount(n)`, which waits for rendering. */
  get executionRows(): Locator {
    return this.executionsTable.locator('tbody tr');
  }
}
