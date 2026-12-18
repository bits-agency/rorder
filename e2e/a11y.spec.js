import AxeBuilder from '@axe-core/playwright';
import { ACCOUNTS, expect, addDish, fillCustomer, signIn, test } from './helpers';

// Every screen must pass WCAG 2.1 A and AA automated checks. (Automated checks find roughly a third of
// accessibility problems; keyboard and screen-reader behaviour is covered in keyboard.spec.js.)
async function expectAccessible(page, label) {
  await page.evaluate(() => Promise.all(
    document.getAnimations()
      .filter((a) => a.effect?.getComputedTiming?.().iterations !== Infinity)
      .map((a) => a.finished.catch(() => {}))
  ));
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const summary = results.violations.map((v) => `${v.id} (${v.impact}): ${v.help}\n    ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join('\n    ')}`);
  expect(summary, `${label} has accessibility violations:\n${summary.join('\n')}`).toEqual([]);
}

test.describe('public pages', () => {
  for (const [name, path] of [
    ['marketing home', '/'],
    ['signup', '/signup'],
    ['staff login', '/staff/login'],
    ['demo restaurants', '/restaurants'],
    ['storefront', '/r/afnah-dutse'],
    ['order tracker', '/r/afnah-dutse/order/demo-afn-1041'],
    ['rider page', '/rider/demo-rider-afn-1041'],
    ['not found', '/nope'],
  ]) {
    test(name, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await expectAccessible(page, name);
    });
  }

  test('storefront with a restaurant in another brand colour', async ({ page }) => {
    await page.goto('/r/mama-put-kitchen');
    await page.waitForLoadState('networkidle');
    await expectAccessible(page, 'green storefront');
    await page.goto('/r/slice-republic');
    await page.waitForLoadState('networkidle');
    await expectAccessible(page, 'red storefront');
  });

  test('storefront dialogs: item, cart with errors, phone verification, my orders', async ({ page }) => {
    await page.goto('/r/afnah-dutse');
    await page.getByRole('button', { name: /Smoked Jollof/ }).first().click();
    await expectAccessible(page, 'item dialog');
    await page.getByRole('dialog').getByRole('button', { name: /Add to order/ }).click();
    await page.getByRole('button', { name: /Place order/ }).click();
    await expectAccessible(page, 'checkout with validation errors');
    await fillCustomer(page, { zone: 'Dutse central' });
    await page.getByRole('button', { name: /Place order/ }).click();
    await expect(page.getByRole('dialog', { name: 'Verify your phone number' })).toBeVisible();
    await expectAccessible(page, 'phone verification dialog');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'My orders' }).click();
    await expectAccessible(page, 'my orders dialog');
  });
});

test.describe('restaurant console', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ACCOUNTS.owner);
  });

  for (const [name, path] of [
    ['orders board', 'orders'],
    ['menu', 'menu'],
    ['reports', 'reports'],
    ['order history', 'history'],
    ['riders', 'riders'],
    ['team', 'team'],
    ['plan and billing', 'billing'],
  ]) {
    test(name, async ({ page }) => {
      await page.goto(`/staff/afnah-dutse/${path}`);
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('main')).toBeVisible();
      await expectAccessible(page, name);
    });
  }

  test('settings tabs', async ({ page }) => {
    await page.goto('/staff/afnah-dutse/settings');
    for (const tab of ['Profile and brand', 'Opening hours', 'Delivery and timing', 'Payments and safety']) {
      await page.getByRole('tab', { name: tab }).click();
      await expectAccessible(page, `settings: ${tab}`);
    }
  });

  test('console dialogs: item editor, order detail, decline reason, add team member', async ({ page }) => {
    await page.goto('/staff/afnah-dutse/menu');
    await page.getByRole('button', { name: 'Edit Smoked Jollof with Asun & Plantain' }).click();
    await expectAccessible(page, 'item editor');
    await page.keyboard.press('Escape');

    await page.goto('/staff/afnah-dutse/orders');
    await page.getByRole('button', { name: 'Open order AFN-1041' }).click();
    await expectAccessible(page, 'order detail');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Decline' }).first().click();
    await expectAccessible(page, 'decline dialog');
    await page.keyboard.press('Escape');

    await page.goto('/staff/afnah-dutse/team');
    await page.getByRole('button', { name: 'Add team member' }).click();
    await expectAccessible(page, 'add team member dialog');
  });

  test('platform admin', async ({ page }) => {
    await page.getByRole('button', { name: 'Sign out' }).click();
    await signIn(page, ACCOUNTS.admin);
    await page.waitForLoadState('networkidle');
    await expectAccessible(page, 'platform dashboard');
  });
});
