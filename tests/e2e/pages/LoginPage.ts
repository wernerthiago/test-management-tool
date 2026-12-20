import { Page, Locator } from '@playwright/test';
import { resolveBaseUrl } from '../testUtils';

export class LoginPage {
  readonly page: Page;
  readonly identifierInput: Locator;
  readonly passwordInput: Locator;
  readonly submitButton: Locator;
  readonly invalidCredentialsMessage: Locator;

  constructor(page: Page) {
    this.page = page;
    this.identifierInput = page.getByTestId('login-identifier');
    this.passwordInput = page.getByTestId('login-password');
    this.submitButton = page.getByTestId('login-submit');
    this.invalidCredentialsMessage = page.getByText(
      'Invalid email/username or password. After 10 failed attempts the account is locked for 15 minutes.'
    );
  }

  async goto() {
    await this.page.goto(new URL('/login', await resolveBaseUrl()).toString());
  }

  /** Posts straight to the login endpoint, bypassing the form: as JSON (like the app) or form-encoded. */
  async postLogin(body: Record<string, string>, { formEncoded = false } = {}) {
    const url = new URL('/api/auth/login', await resolveBaseUrl()).toString();
    return this.page.request.post(url, formEncoded ? { form: body } : { data: body });
  }

  async login(identifier: string, password: string) {
    await this.identifierInput.fill(identifier);
    await this.passwordInput.fill(password);
    await this.submitButton.click();
  }
}
