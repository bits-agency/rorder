import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './helpers';

test.describe('legal pages and restaurant information', () => {
  test('privacy notice and terms are reachable from the site, the signup form and checkout', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' }).click();
    await expect(page.getByRole('heading', { name: 'Privacy notice' })).toBeVisible();
    await expect(page.getByRole('note')).toHaveCount(0);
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

  test('pricing page displays 3 tiers, cycle switcher and links to signup with preselected plan', async ({ page }) => {
    await page.goto('/pricing');
    await expect(page.getByRole('heading', { name: /Zero commission on orders/i })).toBeVisible();

    // Verify 3 tiers are rendered
    await expect(page.getByRole('heading', { name: 'Free Pilot' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Growth', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Enterprise' })).toBeVisible();

    // Default is monthly
    await expect(page.getByText('₦15,000')).toBeVisible();
    await expect(page.getByText('₦35,000')).toBeVisible();

    // Switch to 6-Month billing cycle
    await page.getByRole('tab', { name: /6 Months/i }).click();
    await expect(page.getByText('₦76,500')).toBeVisible();
    await expect(page.getByText('Save 15%')).toBeVisible();

    // Switch to 1-Year billing cycle
    await page.getByRole('tab', { name: /1 Year/i }).click();
    await expect(page.getByText('₦135,000')).toBeVisible();
    await expect(page.getByText('Save 25%')).toBeVisible();

    // Click "Start 25 Free Orders" on Free Pilot
    await page.getByRole('link', { name: 'Start 25 Free Orders' }).click();
    await expect(page).toHaveURL(/\/signup\?plan=free/);
    await expect(page.getByText('Selected Tier:')).toBeVisible();
    await expect(page.getByText('First 25 orders 100% free')).toBeVisible();
  });

  test('public SEO footer displays platform details and BAMIETECH attribution', async ({ page }) => {
    await page.goto('/');
    const footer = page.getByRole('contentinfo');
    await expect(footer.getByText(/BAMIETECH IT SOLUTIONS/).first()).toBeVisible();
    await expect(footer.getByRole('link', { name: 'Pricing & Plans' })).toBeVisible();
    await expect(footer.getByRole('link', { name: 'Platform Admin' })).toBeVisible();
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
    // Starts collapsed with today's summary and no public Staff sign in link
    await expect(about.getByRole('link', { name: 'Staff sign in' })).toHaveCount(0);
    await about.getByRole('button', { name: /About AFNAH/ }).click();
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
