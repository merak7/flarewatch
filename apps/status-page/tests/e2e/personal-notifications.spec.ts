import { expect } from '@playwright/test';
import { test } from './fixtures';

test.skip(Boolean(process.env.PLAYWRIGHT_BASE_URL), 'uses the local Google OIDC stand-in');

test('Google members can save their notification events on the private page', async ({ page }) => {
  await page.goto('/private/settings');
  await expect(page).toHaveURL(/\/login\?next=%2Fprivate%2Fsettings$/);
  await expect(page.getByLabel('Password')).toHaveCount(0);
  await page.getByRole('link', { name: 'Continue with Google' }).click();
  await page.getByRole('link', { name: 'member@e2e.test' }).click();

  await expect(page).toHaveURL(/\/private\/settings$/);
  await expect(page.getByRole('heading', { name: 'Notification settings' })).toBeVisible();
  await expect(page.getByText('member@e2e.test', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send Email test' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Send Telegram test' })).toBeDisabled();

  const recovered = page.getByRole('checkbox', { name: 'Monitor recovered' });
  await recovered.uncheck();
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText('Preferences saved.')).toBeVisible();
  await page.reload();
  await expect(recovered).not.toBeChecked();
  await recovered.check();
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText('Preferences saved.')).toBeVisible();

  await page.getByRole('link', { name: 'Private dashboard' }).last().click();
  await expect(page.getByRole('heading', { name: 'Internal Billing API' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check now' })).toHaveCount(0);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Internal Billing API' })).toHaveCount(0);
});

test('Google accounts outside the allowlist are refused', async ({ page }) => {
  await page.goto('/private/settings');
  await page.getByRole('link', { name: 'Continue with Google' }).click();
  await page.getByRole('link', { name: 'stranger@e2e.test' }).click();
  await expect(page.getByRole('alert')).toHaveText('This account is not allowed to sign in here.');
  await expect(page.getByRole('link', { name: 'Continue with Google' })).toHaveAttribute(
    'href',
    '/auth/google?next=%2Fprivate%2Fsettings',
  );
});
