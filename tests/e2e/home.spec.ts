import { test, expect } from './fixtures';
import { HomePage } from './pages/HomePage';

test('home page loads and health is ok', async ({ page, utils, testUser, }) => {
  // testUser is created via fixture and available here
  const home = new HomePage(page);
  const base = process.env.BASE_URL || 'http://localhost:3000';
  await home.goto(base);

  // check health endpoint
  const res = await page.request.get(base + '/health');
  expect(res.status()).toBe(200);
});

test('readiness check reports the database as available', async ({ page }) => {
  const base = process.env.BASE_URL || 'http://localhost:3000';

  const res = await page.request.get(base + '/health/ready');

  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ status: 'ready', database: true });
});

test('should send security headers with the app', async ({ page, utils }) => {
  const base = await utils.resolveBaseUrl();

  const res = await page.request.get(base + '/login');

  const headers = res.headers();
  expect(headers['content-security-policy']).toContain("default-src 'self'");
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['content-security-policy']).toContain("object-src 'none'");
  expect(headers['strict-transport-security']).toBe('max-age=31536000');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(headers['x-powered-by']).toBeUndefined();
});

test('should keep the stricter policy of public report pages', async ({ page, utils }) => {
  const base = await utils.resolveBaseUrl();

  const res = await page.request.get(base + '/share/runs/qls_not-a-real-token');

  expect(res.headers()['content-security-policy']).toMatch(/^default-src 'none'/);
});
