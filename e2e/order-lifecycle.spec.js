import { ACCOUNTS, addDish, expect, fillCustomer, orderId, placeCashOrder, signIn, test } from './helpers';

test.describe('an order from tap to doorstep', () => {
  test('customer, kitchen, manager and rider see the same live order', async ({ page, context }) => {
    // Customer orders; the first cash order needs phone verification.
    await placeCashOrder(page);
    await expect(page.getByRole('heading', { name: 'Waiting for the restaurant' })).toBeVisible();
    const id = await orderId(page);
    // ₦4,500 + 7.5% VAT (₦338) + Dutse central delivery ₦1,500
    await expect(page.getByText('₦6,338').first()).toBeVisible();

    // The restaurant's tablet is a second tab in the same browser: the realtime channel is the storage event.
    const staff = await context.newPage();
    await signIn(staff, ACCOUNTS.kitchen);
    const card = staff.locator('article', { hasText: id });
    await expect(card.getByRole('timer')).toContainText('Accept within');
    await card.getByRole('button', { name: 'Accept & start cooking' }).click();
    await expect(page.getByRole('heading', { name: 'Preparing' })).toBeVisible(); // customer tab updated live

    await card.getByRole('button', { name: 'Mark ready' }).click();
    await expect(card).toContainText('done by a manager'); // kitchen cannot dispatch

    // A manager dispatches with a rider and shares the link.
    await staff.getByRole('button', { name: 'Sign out' }).or(staff.getByRole('link', { name: 'Sign out' })).click();
    await signIn(staff, ACCOUNTS.owner);
    const ownerCard = staff.locator('article', { hasText: id });
    await ownerCard.getByLabel('Rider').selectOption({ label: 'Musa Ibrahim' });
    await ownerCard.getByRole('button', { name: 'Dispatch' }).click();
    await expect(page.getByRole('heading', { name: 'Out for delivery' })).toBeVisible();
    await expect(page.locator('.chip', { hasText: 'Musa Ibrahim' })).toBeVisible();

    const href = await ownerCard.getByRole('link', { name: /Send to rider/ }).getAttribute('href');
    const link = decodeURIComponent(href).match(/http\S+\/rider\/[\w-]+/)[0];

    // The rider opens the WhatsApp link: they see cash to collect and nothing about prices or other items.
    const rider = await context.newPage();
    await rider.goto(link);
    await expect(rider.getByText('Collect cash')).toContainText('₦6,338');
    await expect(rider.getByText('12 Test Street')).toBeVisible();
    await rider.getByRole('button', { name: /Delivered and cash collected/ }).click();
    await expect(rider.getByText('This delivery is complete')).toBeVisible();

    await expect(page.getByRole('heading', { name: 'Order delivered' })).toBeVisible();
    await expect(staff.locator('article', { hasText: id })).toHaveCount(0); // left the live board

    // Once closed, the rider's link is dead.
    await rider.reload();
    await expect(rider.getByText('This delivery is complete')).toBeVisible();
    await expect(rider.getByRole('button', { name: /Delivered/ })).toHaveCount(0);
  });

  test('the first cash order needs a verified phone; wrong codes are refused', async ({ page }) => {
    await page.goto('/r/afnah-dutse');
    await addDish(page, 'Chapman');
    await fillCustomer(page, { zone: 'GRA' });
    await page.getByRole('button', { name: /Place order/ }).click();
    const otp = page.getByRole('dialog', { name: 'Verify your phone number' });
    await otp.getByLabel('6-digit code').fill('000000');
    await otp.getByRole('button', { name: 'Verify and order' }).click();
    await expect(otp.getByText('That code is not correct.')).toBeVisible();
    const code = (await otp.getByText(/your code is/).innerText()).match(/\d{6}/)[0];
    await otp.getByLabel('6-digit code').fill(code);
    await otp.getByRole('button', { name: 'Verify and order' }).click();
    await expect(page).toHaveURL(/\/order\//);
    await expect(page.getByText('GRA and Government House')).toBeVisible();
    await expect(page.getByText('₦2,000')).toBeVisible(); // zone fee

    // Second order from the same phone skips verification.
    await page.goto('/r/afnah-dutse');
    await addDish(page, 'Chapman');
    await page.getByRole('button', { name: /Place order/ }).click();
    await expect(page).toHaveURL(/\/order\//);
  });

  test('a customer can cancel before the restaurant accepts, and order again afterwards', async ({ page }) => {
    await placeCashOrder(page);
    await page.getByRole('button', { name: 'Cancel order' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).click();
    await expect(page.getByRole('heading', { name: 'This order was cancelled' })).toBeVisible();
    await page.getByRole('button', { name: 'Order again' }).click();
    await expect(page).toHaveURL(/\/r\/afnah-dutse$/);
    await expect(page.getByText('Classic Nigerian Chapman').first()).toBeVisible();
    await expect(page.locator('section', { has: page.getByRole('heading', { name: 'Your order' }) }).locator('.chip')).toHaveText('1 item'); // cart rebuilt
  });

  test('"My orders" and lookup by code find an order', async ({ page }) => {
    await placeCashOrder(page);
    const id = await orderId(page);
    await page.goto('/r/afnah-dutse');
    await page.getByRole('button', { name: 'My orders' }).click();
    await expect(page.getByRole('dialog').getByText(id)).toBeVisible();

    await page.getByRole('dialog').getByLabel('Order code').fill('AFN-1041');
    await page.getByRole('dialog').getByLabel('Last 4 of phone').fill('0000');
    await page.getByRole('dialog').getByRole('button', { name: 'Find order' }).click();
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText('could not find');
    await page.getByRole('dialog').getByLabel('Last 4 of phone').fill('1100');
    await page.getByRole('dialog').getByRole('button', { name: 'Find order' }).click();
    await expect(page).toHaveURL(/order\/demo-afn-1041/);
    await expect(page.getByRole('heading', { name: 'Out for delivery' })).toBeVisible();
  });

  test('an order link from another restaurant, or a guessed code, never shows an order', async ({ page }) => {
    await page.goto('/r/mama-put-kitchen/order/demo-afn-1041');
    await expect(page.getByRole('heading', { name: 'We could not find that order' })).toBeVisible();
    await page.goto('/r/afnah-dutse/order/AFN-1041');
    await expect(page.getByRole('heading', { name: 'We could not find that order' })).toBeVisible();
  });
});
