import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './helpers';

test.describe('legal pages and restaurant information', () => {
  test('privacy notice and terms are reachable from the site, the signup form and checkout', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' }).click();
    await expect(page.getByRole('heading', { name: 'Privacy notice' })).toBeVisible();
    await expect(page.getByRole('note')).toContainText('not yet been reviewed by a lawyer');
    await expect(page.getByText('We do not sell your data')).toBeVisible();
    await page.getByRole('link', { name: 'Terms of service' }).click();
    await expect(page.getByRole('heading', { name: 'Terms of service' })).toBeVisible();
    await expect(page.getByText('We do not take a commission').or(page.getByText('we do not take a commission'))).toBeVisible();

    await page.goto('/signup');
    await expect(page.getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
    await expect(page.getByRole('link', { name: 'Privacy notice' })).toHaveAttribute('href', '/privacy');

    await page.goto('/r/afnah-dutse');
    await expect(page.getByText('By ordering you agree to our')).toBeVisible();
  });

  test('legal pages pass the accessibility scan', async ({ page }) => {
    for (const path of ['/privacy', '/terms']) {
      await page.goto(path);
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(results.violations.map((v) => v.id)).toEqual([]);
    }
  });

  test('every storefront shows address, phone and the weekly opening hours with today highlighted', async ({ page }) => {
    await page.goto('/r/afnah-dutse');
    const about = page.getByRole('region', { name: /About AFNAH/ });
    await expect(about).toContainText('Kiyawa Road');
    await expect(about.getByRole('link', { name: /Call/ })).toHaveAttribute('href', /^tel:\+?\d+/);
    await expect(about.getByText('Sunday')).toBeVisible();
    await expect(about.getByText('11:30 AM – 11:00 PM').first()).toBeVisible();
    // The fixed test clock is Monday in Lagos.
    await expect(about.locator('.today')).toContainText('Monday');
  });

  test('a page left open notices when the restaurant closes', async ({ page }) => {
    await page.goto('/r/afnah-dutse');
    await expect(page.getByText(/Closed now/)).toHaveCount(0);
    await page.clock.setFixedTime(new Date('2026-10-26T23:30:00+01:00')); // after 11 pm closing
    await expect(page.getByText(/Closed now\. Opens tomorrow at 11:30 AM\./).first()).toBeVisible({ timeout: 70_000 });
  });
});
