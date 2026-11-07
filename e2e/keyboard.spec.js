import { ACCOUNTS, expect, signIn, test } from './helpers';

test.describe('keyboard and focus', () => {
  test('a skip link jumps past the navigation', async ({ page }) => {
    await page.goto('/r/afnah-dutse');
    await expect(page.getByRole('heading', { name: 'Full menu' })).toBeVisible(); // page is rendered
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('main')).toBeFocused();
  });

  test('dialogs trap focus, close with Escape, and give focus back', async ({ page }) => {
    await page.goto('/r/afnah-dutse');
    const dish = page.getByRole('button', { name: /Classic Nigerian Chapman/ }).first();
    await dish.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    // Tab many times: focus never escapes the dialog.
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    // Shift+Tab wraps backwards too.
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press('Shift+Tab');
      expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(dish).toBeFocused();
    // The page behind the dialog can scroll again.
    expect(await page.evaluate(() => document.body.style.overflow)).toBe('');
  });

  test('a customer can order using only the keyboard', async ({ page }) => {
    await page.goto('/r/afnah-dutse');
    const dish = page.getByRole('button', { name: /Classic Nigerian Chapman/ }).first();
    await dish.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: /Add to order/ }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('Classic Nigerian Chapman').nth(1)).toBeVisible();
    await page.getByRole('button', { name: 'Add one Classic Nigerian Chapman' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.cart-line .qty span')).toHaveText('2');
  });

  test('the decline dialog is a radio group operable with the keyboard', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner);
    await page.getByRole('button', { name: 'Decline' }).first().focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('radiogroup', { name: 'Reason' })).toBeVisible();
    await dialog.getByRole('radio', { name: 'Too busy right now' }).focus();
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('radio', { name: 'Too busy right now' })).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('tab pages show which tab is selected', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner);
    await page.goto('/staff/afnah-dutse/settings');
    await expect(page.getByRole('tab', { name: 'Profile and brand' })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('tab', { name: 'Opening hours' }).click();
    await expect(page.getByRole('tab', { name: 'Opening hours' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: 'Profile and brand' })).toHaveAttribute('aria-selected', 'false');
  });
});
