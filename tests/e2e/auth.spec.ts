import { test, expect } from './fixtures';
import { nanoid } from 'nanoid';
import { LoginPage } from './pages/LoginPage';
import { ChangePasswordPage } from './pages/ChangePasswordPage';
import { ProjectSelectionPage } from './pages/ProjectSelectionPage';

const STRONG_PASSWORD = 'N3w-Passw0rd!';

test.describe('Authentication', () => {
  const createdUserIds: string[] = [];

  test.afterEach(async ({ utils }) => {
    for (const id of createdUserIds.splice(0)) await utils.deleteUserById(id);
  });

  async function createUser(utils: typeof import('./testUtils'), opts: { password: string; mustChangePassword: boolean }) {
    const user = await utils.createTestUser({ email: `auth-${nanoid(8)}@example.com`, ...opts });
    createdUserIds.push(user.id);
    return user;
  }

  test('should redirect an unauthenticated visitor to the login page', async ({ page }) => {
    await new ProjectSelectionPage(page).goto();

    await expect(page).toHaveURL(/\/login$/);
  });

  test('should reject a wrong password', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Corr3ct-Pass!', mustChangePassword: false });
    const login = new LoginPage(page);

    await login.goto();
    await login.login(user.email, 'wrong-password');

    await expect(login.invalidCredentialsMessage).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('should refuse a form-encoded login', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Corr3ct-Pass!', mustChangePassword: false });

    const res = await new LoginPage(page).postLogin({ login: user.email, password: 'Corr3ct-Pass!' }, { formEncoded: true });

    expect(res.status()).toBe(400);
    expect(res.headers()['set-cookie']).toBeUndefined();
  });

  test('should refuse a login request larger than 1 MB', async ({ page }) => {
    const res = await new LoginPage(page).postLogin({ login: 'nobody', password: 'x'.repeat(1024 * 1024 + 1) });

    expect(res.status()).toBe(413);
    expect(await res.json()).toEqual({ success: false, error: 'Request body too large' });
  });

  test('should take a user with their own password straight to the projects page', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Corr3ct-Pass!', mustChangePassword: false });
    const login = new LoginPage(page);

    await login.goto();
    await login.login(user.email, 'Corr3ct-Pass!');

    const projects = new ProjectSelectionPage(page);
    await expect(projects.heading).toBeVisible();
    await expect(projects.signedInUser).toHaveText(user.name);
  });

  test('should force the default admin to change the admin/admin password at first login', async ({ page, utils }) => {
    // The seeded account, in its first-start state
    await utils.setUserPassword('admin', 'admin', true);
    const login = new LoginPage(page);

    await login.goto();
    await login.login('admin', 'admin');

    const changePassword = new ChangePasswordPage(page);
    await expect(page).toHaveURL(/\/change-password$/);
    await expect(changePassword.title).toHaveText('Choose a new password');

    await changePassword.changePassword('admin', STRONG_PASSWORD);

    await expect(new ProjectSelectionPage(page).heading).toBeVisible();
    expect((await utils.getUserByLogin('admin')).mustChangePassword).toBe(0);
  });

  test('should keep a user with a temporary password on the change password page', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Temp-Pass-123', mustChangePassword: true });
    const login = new LoginPage(page);
    await login.goto();
    await login.login(user.email, 'Temp-Pass-123');
    await expect(page).toHaveURL(/\/change-password$/);

    await new ProjectSelectionPage(page).goto();

    await expect(page).toHaveURL(/\/change-password$/);
  });

  test('should reject a new password that does not meet the strength rules', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Temp-Pass-123', mustChangePassword: true });
    const login = new LoginPage(page);
    await login.goto();
    await login.login(user.email, 'Temp-Pass-123');
    const changePassword = new ChangePasswordPage(page);
    await expect(changePassword.title).toBeVisible();

    await changePassword.changePassword('Temp-Pass-123', 'Sh0rt-Pass!');

    await expect(page.getByText('Password must be at least 12 characters', { exact: false })).toBeVisible();
    await expect(page).toHaveURL(/\/change-password$/);
  });

  test('should accept a long passphrase without uppercase letters, digits or symbols', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Temp-Pass-123', mustChangePassword: true });
    await utils.signInAs(page, user.id);
    const changePassword = new ChangePasswordPage(page);
    await changePassword.goto();

    await changePassword.changePassword('Temp-Pass-123', 'correct horse battery staple');

    await expect(new ProjectSelectionPage(page).heading).toBeVisible();
    expect((await utils.getUserByLogin(user.email)).mustChangePassword).toBe(0);
  });

  test('should lock an account at the 10th wrong password and refuse even the right one', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Corr3ct-Pass!', mustChangePassword: false });
    await utils.setLoginLockout(user.id, { failedLoginCount: 9, failedLoginWindowStart: new Date() });
    const login = new LoginPage(page);
    await login.goto();

    await login.login(user.email, 'wrong-password');
    await expect(login.invalidCredentialsMessage).toBeVisible();
    const lockedUntil = (await utils.getLoginLockout(user.id)).lockedUntil;
    expect(lockedUntil!.getTime() - Date.now()).toBeGreaterThan(14 * 60_000);

    await login.goto();
    await login.login(user.email, 'Corr3ct-Pass!');

    // Same message as a wrong password: a sign-in attempt does not reveal that the account is locked
    await expect(login.invalidCredentialsMessage).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('should let a user sign in again once the lock has ended', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Corr3ct-Pass!', mustChangePassword: false });
    await utils.setLoginLockout(user.id, { failedLoginCount: 4, failedLoginWindowStart: new Date(), lockedUntil: new Date(Date.now() - 1000) });
    const login = new LoginPage(page);
    await login.goto();

    await login.login(user.email, 'Corr3ct-Pass!');

    await expect(new ProjectSelectionPage(page).heading).toBeVisible();
    expect(await utils.getLoginLockout(user.id)).toEqual({ failedLoginCount: 0, failedLoginWindowStart: null, lockedUntil: null });
  });

  test('should count wrong current passwords on the change password page toward the lockout', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Corr3ct-Pass!', mustChangePassword: false });
    await utils.setLoginLockout(user.id, { failedLoginCount: 9, failedLoginWindowStart: new Date() });
    await utils.signInAs(page, user.id);
    const changePassword = new ChangePasswordPage(page);
    await changePassword.goto();

    await changePassword.changePassword('wrong-password', STRONG_PASSWORD);
    await expect(changePassword.wrongCurrentPasswordMessage).toBeVisible();

    await changePassword.changePassword('Corr3ct-Pass!', STRONG_PASSWORD);

    await expect(changePassword.lockedMessage).toBeVisible();
    await expect(page).toHaveURL(/\/change-password$/);
  });

  test('should sign out and return to the login page', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Corr3ct-Pass!', mustChangePassword: false });
    await utils.signInAs(page, user.id);
    const projects = new ProjectSelectionPage(page);
    await projects.goto();

    await projects.signOutButton.click();

    await expect(page).toHaveURL(/\/login$/);
  });
  test('should store a session at login that lasts at most 30 days', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Corr3ct-Pass!', mustChangePassword: false });
    const login = new LoginPage(page);

    await login.goto();
    await login.login(user.email, 'Corr3ct-Pass!');

    await expect(new ProjectSelectionPage(page).heading).toBeVisible();
    const [session] = await utils.getSessionsByUser(user.id);
    const days = (session.expiresAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000);
    // MySQL rounds stored times to the second
    expect(days).toBeGreaterThan(29.99);
    expect(days).toBeLessThan(30.01);
    const cookie = (await page.context().cookies()).find(c => c.name === 'app_session_id');
    expect(cookie?.expires).toBeCloseTo(session.expiresAt.getTime() / 1000, -2);
  });

  test('should end the session on sign out, so a copy of its cookie stops working', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Corr3ct-Pass!', mustChangePassword: false });
    const cookie = await utils.signInAs(page, user.id);
    const projects = new ProjectSelectionPage(page);
    await projects.goto();

    await projects.signOutButton.click();

    await expect(page).toHaveURL(/\/login$/);
    expect(await utils.whoAmI(page.request, cookie)).toBeNull();
    expect(await utils.getSessionsByUser(user.id)).toHaveLength(0);
  });

  test('should end every session of the user with Sign out everywhere', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Corr3ct-Pass!', mustChangePassword: false });
    const otherDevice = await utils.createSessionCookieForUser(user.id);
    await utils.signInAs(page, user.id);
    const projects = new ProjectSelectionPage(page);
    await projects.goto();

    await projects.signOutEverywhereButton.click();

    await expect(page).toHaveURL(/\/login$/);
    expect(await utils.whoAmI(page.request, otherDevice)).toBeNull();
    expect(await utils.getSessionsByUser(user.id)).toHaveLength(0);
  });

  test('should keep the current session and end the others when the password changes', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Corr3ct-Pass!', mustChangePassword: false });
    const otherDevice = await utils.createSessionCookieForUser(user.id);
    const current = await utils.signInAs(page, user.id);
    const changePassword = new ChangePasswordPage(page);
    await changePassword.goto();

    await changePassword.changePassword('Corr3ct-Pass!', STRONG_PASSWORD);

    await expect(new ProjectSelectionPage(page).heading).toBeVisible();
    expect(await utils.whoAmI(page.request, current)).toMatchObject({ id: user.id });
    expect(await utils.whoAmI(page.request, otherDevice)).toBeNull();
  });

  test('should end a session left unused for 12 hours', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Corr3ct-Pass!', mustChangePassword: false });
    const cookie = await utils.createSessionCookieForUser(user.id);
    expect(await utils.whoAmI(page.request, cookie)).toMatchObject({ id: user.id });

    await utils.ageUserSessions(user.id, { lastSeenAt: new Date(Date.now() - 12 * 60 * 60 * 1000 - 60_000) });

    expect(await utils.whoAmI(page.request, cookie)).toBeNull();
  });

  test('should end a session at its maximum age even while it is in use', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Corr3ct-Pass!', mustChangePassword: false });
    const cookie = await utils.createSessionCookieForUser(user.id);

    await utils.ageUserSessions(user.id, { lastSeenAt: new Date(), expiresAt: new Date(Date.now() - 1000) });

    expect(await utils.whoAmI(page.request, cookie)).toBeNull();
  });

  test('should refuse a session cookie from before sessions were stored', async ({ page, utils }) => {
    const user = await createUser(utils, { password: 'Corr3ct-Pass!', mustChangePassword: false });

    const legacy = await utils.createLegacySessionCookieForUser(user.id);

    expect(await utils.whoAmI(page.request, legacy)).toBeNull();
  });
});
