// A Playwright test that signs up with a fresh TempMailo address and confirms it with the emailed code.
// TEMPMAILO_API_KEY=tmk_... npx playwright test examples/playwright-signup.spec.js
// Change the URL and the selectors to the ones of your own app.
import { expect, test } from '@playwright/test';
import { TempMailo } from 'tempmailo-client';

const mail = new TempMailo();

test('sign-up with an emailed code', async ({ page }) => {
  const box = await mail.create({ lifetime: 600, client: 'playwright-example 1.0' });
  try {
    await page.goto('https://your-app.example/signup');
    await page.getByLabel('Email').fill(box.email);
    await page.getByLabel('Password').fill('a-long-test-password');
    await page.getByRole('button', { name: 'Sign up' }).click();

    const letter = await mail.waitForMessage(box.token, { timeout: 90_000, match: (m) => /code/i.test(m.subject) });
    const code = letter.plain.match(/\b\d{6}\b/)?.[0];
    expect(code).toBeTruthy();

    await page.getByLabel('Code').fill(code);
    await page.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByText('Welcome')).toBeVisible();
  } finally {
    await mail.delete(box.token);
  }
});
