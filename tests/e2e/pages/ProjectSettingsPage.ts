import { Page, Locator } from '@playwright/test';
import { resolveBaseUrl } from '../testUtils';

type Tab = 'Custom Fields' | 'Folders';

/** Settings > Custom Fields and Folders tabs. */
export class ProjectSettingsPage {
  readonly page: Page;
  readonly folderDeletedToast: Locator;
  readonly customFieldDeletedToast: Locator;

  constructor(page: Page) {
    this.page = page;
    this.folderDeletedToast = page.getByText('Folder deleted successfully');
    this.customFieldDeletedToast = page.getByText('Custom field deleted successfully');
  }

  async goto(tab: Tab) {
    await this.page.goto(new URL('/settings', await resolveBaseUrl()).toString());
    await this.page.getByRole('tab', { name: tab }).click();
  }

  folderRow(name: string): Locator {
    return this.page.getByTestId(`folder-row-${name}`);
  }

  customFieldRow(name: string): Locator {
    return this.page.getByTestId(`custom-field-row-${name}`);
  }

  /** Clicks a folder's delete button, accepts (or cancels) the confirmation and returns its message. */
  async deleteFolder(name: string, { cancel = false } = {}) {
    return this.clickAndConfirm(this.folderRow(name).getByTestId('folder-delete'), cancel);
  }

  /** Clicks a custom field's delete button and accepts the confirmation. */
  async deleteCustomField(name: string) {
    await this.clickAndConfirm(this.customFieldRow(name).getByTestId('custom-field-delete'), false);
  }

  private async clickAndConfirm(button: Locator, cancel: boolean) {
    let message = '';
    this.page.once('dialog', async (dialog) => {
      message = dialog.message();
      await (cancel ? dialog.dismiss() : dialog.accept());
    });
    // The click returns once the confirmation has been answered
    await button.click();
    return message;
  }
}
