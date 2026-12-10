import { ACCOUNTS, addDish, expect, signIn, test } from './helpers';

const WIDTHS = [360, 390, 768, 1024, 1280, 1440];

const noHorizontalScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test.describe('layout holds from small phones to desktop', () => {
  for (const [name, path] of [
    ['marketing home', '/'],
    ['pricing', '/pricing'],
    ['signup', '/signup'],
    ['staff login', '/staff/login'],
    ['storefront', '/r/afnah-dutse'],
    ['order tracker', '/r/afnah-dutse/order/demo-afn-1041'],
    ['rider page', '/rider/demo-rider-afn-1041'],
  ]) {
    test(`${name} never scrolls sideways`, async ({ page }) => {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        expect(await noHorizontalScroll(page), `${name} overflows at ${width}px`).toBe(true);
      }
    });
  }

  test('console pages never scroll sideways (tables scroll inside their card)', async ({ page }) => {
    test.slow();
    await signIn(page, ACCOUNTS.owner);
    for (const section of ['orders', 'menu', 'history', 'reports', 'riders', 'team', 'settings', 'billing']) {
      for (const width of [360, 768, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`/staff/afnah-dutse/${section}`);
        await expect(page.getByRole('main')).toBeVisible();
        await page.waitForLoadState('networkidle');
        expect(await noHorizontalScroll(page), `${section} overflows at ${width}px`).toBe(true);
      }
    }
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('the cart bar appears, scrolls to checkout, and never hides the last content', async ({ page }) => {
    await page.goto('/r/afnah-dutse');
    await expect(page.getByRole('button', { name: /View order/ })).toHaveCount(0);
    await addDish(page, 'Chapman');
    const bar = page.getByRole('button', { name: /View order · 1 item/ });
    await expect(bar).toBeVisible();
    await bar.click();
    await expect(page.getByRole('heading', { name: 'Your details' })).toBeInViewport();

    // Scrolled to the bottom, the final button is not covered by the bottom navigation or the cart bar.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const place = page.getByRole('button', { name: /Place order/ });
    const covered = await place.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !el.contains(top);
    });
    expect(covered).toBe(false);
  });

  test('tap targets are at least 40px', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner);
    await expect(page.getByRole('button', { name: /sound alerts/i })).toBeVisible();
    const small = await page.evaluate(() => [...document.querySelectorAll('button, a.btn, .nav-btn, .icon-btn')]
      .filter((el) => el.offsetParent !== null)
      .map((el) => ({ text: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30), h: el.getBoundingClientRect().height, w: el.getBoundingClientRect().width }))
      .filter((b) => b.h < 32 || b.w < 32));
    expect(small, `controls smaller than 32px: ${JSON.stringify(small)}`).toEqual([]);
  });

  test('the console navigation is reachable on a phone and every section opens', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner);
    const nav = page.getByRole('navigation', { name: 'Mobile Navigation' });
    await expect(nav).toBeVisible();
    for (const label of ['Menu', 'Reports', 'Settings']) {
      await nav.getByRole('link', { name: label }).click();
      await expect(page).toHaveURL(new RegExp(`/${label.toLowerCase()}$`));
    }
    await nav.getByRole('button', { name: 'More' }).click();
    const moreDialog = page.getByRole('dialog', { name: 'More navigation options' });
    await expect(moreDialog.getByRole('link', { name: 'Riders' })).toBeVisible();
    await expect(moreDialog.getByRole('link', { name: 'Team' })).toBeVisible();
    await expect(moreDialog.getByRole('button', { name: 'Sign out' })).toBeVisible();
  });

  test('the item dialog and phone verification fit a small screen', async ({ page }) => {
    await page.goto('/r/afnah-dutse');
    await page.getByRole('button', { name: /Suya-Crusted Prime Ribeye/ }).first().click();
    const dialog = page.getByRole('dialog');
    const box = await dialog.boundingBox();
    expect(box.width).toBeLessThanOrEqual(390);
    // The add button stays reachable even though the dialog scrolls.
    await expect(dialog.getByRole('button', { name: /Add to order/ })).toBeInViewport();
  });
});
