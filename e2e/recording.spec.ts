import { test, expect, type Page } from '@playwright/test';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('Email address').fill('alice@example.com');
  await page.getByLabel('Password').fill('password12345');
  await page.locator('form').getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

async function seedTopic(page: Page, title: string) {
  await page.addInitScript((t) => {
    sessionStorage.setItem('speakup_current_topic', JSON.stringify({ title: t, category: 'Personal', difficulty: 'easy', practiceMode: 'general', tips: ['Open clearly'] }));
    sessionStorage.setItem('speakup_practice_goal', 'Be clear');
  }, title);
}

test('recording flow creates draft, recovers after reload, and completes analysis', async ({ page }) => {
  test.setTimeout(60_000);
  await login(page);
  await seedTopic(page, 'My talk');
  await page.goto('/record');

  const skip = page.getByRole('button', { name: 'Skip' });
  await expect(skip).toBeVisible();
  await skip.click();

  await page.getByRole('button', { name: 'Start recording' }).click();
  const continueBtn = page.getByRole('button', { name: 'Continue' });
  await expect(continueBtn).toBeVisible();
  await continueBtn.click();

  await expect(page.getByText(/0:0[5-9]|0:[1-5]/)).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Stop recording' }).click();

  await expect(page.getByText('Take complete', { exact: true })).toBeVisible();
  const analyze = page.getByRole('button', { name: /Analyze speech|Retry analysis/i });
  await expect(analyze).toBeEnabled({ timeout: 15_000 });

  await page.reload();
  await expect(page.getByText('Your take is still here.')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Resume saved take' }).click();
  const analyze2 = page.getByRole('button', { name: /Analyze speech|Retry analysis/i });
  await expect(analyze2).toBeEnabled({ timeout: 15_000 });
  await analyze2.click();

  await expect(page).toHaveURL(/\/analysis\/101/, { timeout: 20_000 });
  await expect(page.getByRole('heading', { name: /one practice report/i })).toBeVisible();
});

test('mobile recording studio shows the primary recording action in the first viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await seedTopic(page, 'Mobile practice');
  await page.goto('/record');
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByText('Speaking energy', { exact: true })).not.toBeVisible();
  const start = page.getByRole('button', { name: 'Start recording' }).first();
  await expect(start).toBeVisible();
  await expect(start).toBeInViewport();
});
