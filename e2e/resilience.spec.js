import { ACCOUNTS, addDish, expect, fillCustomer, orderId, placeCashOrder, signIn, test } from './helpers';

const chaos = (page, on) => page.evaluate((v) => (v ? localStorage.setItem('rorder.chaos', '1') : localStorage.removeItem('rorder.chaos')), on);

// Failure is normal on mobile data. The app must say what happened, keep the user's work, and never
// double-submit. Chaos mode (rorder.chaos=1) makes every write fail like a dropped connection.
test.describe('when the network misbehaves', () => {
  test('a failed order keeps the cart, explains itself, and succeeds on retry without duplicates', async ({ page }) => {
    await placeCashOrder(page); // first order verifies this phone
    await page.goto('/r/afnah-dutse');
    await addDish(page, 'Chapman');
    await fillCustomer(page, { zone: 'Dutse central' });

    await chaos(page, true);
    await page.getByRole('button', { name: /Place order/ }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Your order is saved on this phone' })).toBeVisible();
    await expect(page.locator('.cart-line')).toHaveCount(1); // cart kept
    await expect(page.getByRole('button', { name: /Place order/ })).toBeEnabled(); // not stuck on "Placing order…"

    await chaos(page, false);
    await page.getByRole('button', { name: /Place order/ }).click();
    await expect(page).toHaveURL(/\/order\//);
    const mine = await page.evaluate(() => JSON.parse(localStorage.getItem('rorder.db.v4')).orders.filter((o) => o.customer.name === 'Test Customer').length);
    expect(mine).toBe(2); // the first order and this one: the failed attempts created nothing
  });

  test('a failed phone verification explains itself inside the dialog', async ({ page }) => {
    await page.goto('/r/afnah-dutse');
    await addDish(page, 'Chapman');
    await fillCustomer(page, { zone: 'Dutse central' });
    await page.getByRole('button', { name: /Place order/ }).click();
    const otp = page.getByRole('dialog', { name: 'Verify your phone number' });
    await otp.getByLabel('6-digit code').fill((await otp.getByText(/your code is/).innerText()).match(/\d{6}/)[0]);
    await chaos(page, true);
    await otp.getByRole('button', { name: 'Verify and order' }).click();
    await expect(otp.getByRole('alert')).toContainText('Network problem');
    await chaos(page, false);
    await otp.getByRole('button', { name: 'Verify and order' }).click();
    await expect(page).toHaveURL(/\/order\//);
  });

  test('kitchen actions that fail show an error and can be retried', async ({ page, context }) => {
    await placeCashOrder(page);
    const id = await orderId(page);
    const staff = await context.newPage();
    await signIn(staff, ACCOUNTS.kitchen);
    await chaos(staff, true);
    const card = staff.locator('article', { hasText: id });
    await card.getByRole('button', { name: 'Accept & start cooking' }).click();
    await expect(staff.getByRole('alert').filter({ hasText: 'Network problem' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Accept & start cooking' })).toBeEnabled(); // not stuck on "Saving…"
    await chaos(staff, false);
    await card.getByRole('button', { name: 'Accept & start cooking' }).click();
    await expect(card.getByRole('button', { name: 'Mark ready' })).toBeVisible();
  });

  test('the kitchen board warns when the device goes offline', async ({ page }) => {
    await signIn(page, ACCOUNTS.kitchen);
    await expect(page.getByRole('button', { name: /sound alerts/i })).toBeVisible(); // board has mounted
    await expect(page.getByText('You are offline')).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(page.getByText(/You are offline/)).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByText(/You are offline/)).toHaveCount(0);
  });
});

test.describe('when something breaks inside the app', () => {
  test('server-side exceptions become a retryable error, not an endless spinner', async ({ page }) => {
    await page.addInitScript(() => {
      // A tenant record missing its bank object makes the server code throw.
      localStorage.setItem('rorder.db.v4', JSON.stringify({ tenants: [{ id: 't1', slug: 'afnah-dutse', status: 'active', name: 'Broken' }] }));
    });
    await page.goto('/r/afnah-dutse');
    await expect(page.getByRole('heading', { name: 'We could not load this' })).toBeVisible();
    await expect(page.getByText('Something went wrong on our side')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  test('a render crash shows a recovery screen, not a blank page', async ({ page }) => {
    await page.addInitScript(() => {
      // An order record missing its items: valid enough for the API, but it crashes the receipt on screen.
      const order = { id: 'AFN-9999', token: 'broken-order', tenantId: 't-afnah', status: 'placed', orderType: 'pickup', customer: { name: 'X', phone: '+234 801 000 0000' }, payment: { method: 'cash', status: 'unpaid' }, createdAt: Date.now(), etaMinutes: 20, history: [], items: null, subtotal: 0, vat: 0, deliveryFee: 0, total: 0 };
      localStorage.setItem('rorder.db.v4', JSON.stringify({ orders: [order] }));
    });
    await page.goto('/r/afnah-dutse/order/broken-order');
    await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  });
});
