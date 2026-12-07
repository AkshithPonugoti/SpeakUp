import { test, expect, type Page } from '@playwright/test';

async function login(page: Page, email = 'alice@example.com', password = 'password12345') {
  await page.goto('/login');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

test('login rejects invalid credentials and accepts valid session', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email address').fill('alice@example.com');
  await page.getByLabel('Password').fill('wrong-password');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(/incorrect|unable/i);
  await expect(page).toHaveURL(/\/login/);

  await page.getByLabel('Password').fill('password12345');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/practice|progress|dashboard/i);
});

test('protected route redirects unauthenticated user to login', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login/);
});

test('analysis report renders evidence and transcript navigation', async ({ page }) => {
  await login(page);
  await page.goto('/analysis/101?compare=not-a-number');
  await expect(page.getByRole('heading', { name: /one practice report/i })).toBeVisible();
  await expect(page.getByText('Six skills, one next step')).toBeVisible();
  await page.locator('summary').filter({ hasText: 'Grammar' }).click();
  await expect(page.getByText('Clear sentence.').first()).toBeVisible();
  await page.getByRole('button', { name: 'Show in transcript' }).first().click();
  await expect(page.getByRole('tab', { name: 'Transcript' })).toHaveAttribute('data-state', 'active');
  await expect(page.getByText(/Showing evidence in transcript/i)).toBeVisible();
  await expect(page.locator('[data-evidence-focus="true"]').first()).toContainText('Hello world.');
});

test('pdf export downloads a non-empty file', async ({ page }) => {
  await login(page);
  await page.goto('/analysis/101');
  await page.getByRole('button', { name: /Download PDF/i }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('link', { name: /Download PDF/i }).click(),
  ]);
  const path = await download.path();
  expect(path).toBeTruthy();
  const fs = await import('node:fs');
  const buf = fs.readFileSync(path!);
  expect(buf.length).toBeGreaterThan(20);
  expect(buf.subarray(0, 4).toString('utf8')).toBe('%PDF');
});
