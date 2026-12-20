import { test as base, expect } from '@playwright/test';
import * as utils from './testUtils';

type TestFixtures = {
  testUser: { id: string; name?: string; email?: string };
  utils: typeof utils;
  /** Fails any test whose pages broke the app's Content-Security-Policy (the browser logs each violation) */
  noCspViolations: void;
};

export const test = base.extend<TestFixtures>({
  noCspViolations: [
    async ({ page }, use) => {
      const violations: string[] = [];
      page.on('console', message => {
        if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) violations.push(message.text());
      });
      await use();
      expect(violations, 'Content-Security-Policy violations').toEqual([]);
    },
    { auto: true },
  ],

  utils: async ({}, use) => {
    await use(utils);
  },

  testUser: async ({ utils }, use) => {
    const u = await utils.createTestUser({});
    await use(u);
    // cleanup single user after test
    // tests should prefer DB-level clearAllTables in global teardown or per-test cleanup
  },
});

export { expect };
