import fs from 'node:fs';
import { ACCOUNTS, expect, fillCustomer, addDish, orderId, placeCashOrder, signIn, test } from './helpers';

// Takes an order through the whole kitchen flow as the owner, using a second tab.
async function completePickup(staff, id) {
  const card = staff.locator('article', { hasText: id });
  await card.getByRole('button', { name: 'Accept & start cooking' }).click();
  await card.getByRole('button', { name: 'Mark ready' }).click();
  await card.getByRole('button', { name: /Mark collected/ }).click();
}

test.describe('history and reports', () => {
  test('completed pickup orders show up in sales, best sellers, history and the CSV export', async ({ page, context }) => {
    // Customer places a pickup order whose name tries to inject a spreadsheet formula.
    await page.goto('/r/afnah-dutse');
    await addDish(page, 'Chapman');
    await page.getByRole('button', { name: 'Pickup' }).click();
    await fillCustomer(page, { name: '=HYPERLINK("http://evil.test","click")' });
    await page.getByRole('button', { name: /Place order/ }).click();
    const otp = page.getByRole('dialog', { name: 'Verify your phone number' });
    await otp.waitFor();
    await otp.getByLabel('6-digit code').fill((await otp.getByText(/your code is/).innerText()).match(/\d{6}/)[0]);
    await otp.getByRole('button', { name: 'Verify and order' }).click();
    await expect(page).toHaveURL(/\/order\//);
    const id = await orderId(page);

    const staff = await context.newPage();
    await signIn(staff, ACCOUNTS.owner);
    await completePickup(staff, id);

    // Reports: 4,500 + 7.5% VAT (338) = 4,838 in completed sales today.
    await staff.getByRole('link', { name: 'Reports' }).click();
    await staff.getByRole('button', { name: 'Today' }).click();
    await expect(staff.getByText('Sales (completed orders)').locator('..')).toContainText('₦4,838');
    await expect(staff.getByText('Best sellers').locator('..')).toContainText('Classic Nigerian Chapman');
    await staff.getByRole('button', { name: 'View as table' }).first().click();
    await expect(staff.getByRole('table').first()).toContainText('₦4,838');

    const [download] = await Promise.all([staff.waitForEvent('download'), staff.getByRole('button', { name: 'Daily Sales CSV' }).click()]);
    expect(download.suggestedFilename()).toMatch(/^daily-sales-2026-10-26-to-2026-10-26\.csv$/);
    expect(fs.readFileSync(await download.path(), 'utf8')).toMatch(/2026-10-26,\d+,4838/);

    // History: filter, open, and export orders; the formula is neutralised.
    await staff.getByRole('link', { name: 'Order history' }).click();
    await staff.getByLabel('Search').fill(id);
    await expect(staff.getByRole('row', { name: new RegExp(id) })).toBeVisible();
    await expect(staff.getByRole('row')).toHaveCount(2); // header + the one match
    await staff.getByLabel('Status').selectOption('cancelled');
    await expect(staff.getByText('No orders match these filters.')).toBeVisible();
    await staff.getByLabel('Status').selectOption('all');
    const [csv] = await Promise.all([staff.waitForEvent('download'), staff.getByRole('button', { name: /Export \d+ orders/ }).click()]);
    const text = fs.readFileSync(await csv.path(), 'utf8');
    expect(text).toContain("'=HYPERLINK");
    expect(text).not.toMatch(/,=HYPERLINK/);
  });

  test('a custom date range with no orders shows an empty state, not an error', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner);
    await page.goto('/staff/afnah-dutse/reports');
    await page.getByRole('button', { name: 'Custom' }).click();
    await page.getByLabel('From', { exact: true }).fill('2026-01-01');
    await page.getByLabel('To', { exact: true }).fill('2026-01-07');
    await expect(page.getByText('Sales (completed orders)').locator('..')).toContainText('₦0');
    await expect(page.getByText('No data for this period.').first()).toBeVisible();
  });

  test('printing a ticket uses a clean print layout', async ({ page, context }) => {
    await placeCashOrder(page);
    const id = await orderId(page);
    const staff = await context.newPage();
    await signIn(staff, ACCOUNTS.owner);
    await staff.getByRole('button', { name: `Open order ${id}` }).click();
    await expect(staff.getByRole('dialog').getByRole('button', { name: 'Print ticket' })).toBeVisible();
    await staff.emulateMedia({ media: 'print' });
    await expect(staff.locator('.print-area')).toBeVisible();
    await expect(staff.locator('.sheet-foot')).toBeHidden();
  });
});
