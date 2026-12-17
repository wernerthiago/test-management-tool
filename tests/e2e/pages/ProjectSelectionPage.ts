import { Page, Locator } from '@playwright/test';
import { resolveBaseUrl } from '../testUtils';

export class ProjectSelectionPage {
  readonly page: Page;
  readonly heading: Locator;
  readonly signedInUser: Locator;
  readonly adminPanelButton: Locator;
  readonly signOutButton: Locator;
  readonly projectDeletedToast: Locator;

  constructor(page: Page) {
    this.page = page;
    this.heading = page.getByText('Select a project to get started or create a new one');
    this.signedInUser = page.getByTestId('signed-in-user');
    this.adminPanelButton = page.getByTestId('open-admin-panel');
    this.signOutButton = page.getByTestId('sign-out');
    this.projectDeletedToast = page.getByText('Project deleted successfully');
  }

  async goto() {
    await this.page.goto(new URL('/', await resolveBaseUrl()).toString());
  }

  projectCard(name: string) {
    return this.page.getByTestId('project-card').filter({ has: this.page.getByText(name, { exact: true }) });
  }

  /** Deletes a project from its card, accepting the confirmation prompt. */
  async deleteProject(name: string) {
    this.page.once('dialog', (dialog) => dialog.accept());
    await this.projectCard(name).getByTestId('delete-project').click();
  }
}
