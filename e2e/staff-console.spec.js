import { ACCOUNTS, addDish, expect, fillCustomer, orderId, placeCashOrder, signIn, signOut, test } from './helpers';

test.describe('roles and access', () => {
  test('kitchen staff only see what they need', async ({ page }) => {
    await signIn(page, ACCOUNTS.kitchen);
    await expect(page.getByRole('link', { name: 'Orders' })).toBeVisible();
    for (const hidden of ['Settings', 'Riders', 'Reports', 'Team', 'Plan and billing']) {
      await expect(page.getByRole('link', { name: hidden })).toHaveCount(0);
    }
    for (const path of ['settings', 'riders', 'reports', 'history', 'team', 'billing']) {
      await page.goto(`/staff/afnah-dutse/${path}`);
      await expect(page).toHaveURL(/\/staff\/afnah-dutse\/orders$/);
    }
    await page.getByRole('link', { name: 'Menu' }).click();
    await expect(page.getByRole('button', { name: 'Add item' })).toHaveCount(0);
    await page.getByRole('button', { name: 'In stock' }).first().click();
    await expect(page.getByRole('button', { name: 'Sold out' })).toBeVisible();
  });

  test('staff are kept inside their own restaurant and signed-out visitors go to login', async ({ page }) => {
    await page.goto('/staff/afnah-dutse/orders');
    await expect(page).toHaveURL(/\/(staff\/login|restaurant\/[^/]+\/staff)/);
    await signIn(page, ACCOUNTS.mama);
    await expect(page).toHaveURL(/mama-put-kitchen\/orders/);
    await page.goto('/staff/afnah-dutse/orders');
    await expect(page).toHaveURL(/mama-put-kitchen\/orders/);
    await expect(page.getByText('AFN-')).toHaveCount(0);
  });

  test('wrong passwords are refused, then the account is locked for a while', async ({ page }) => {
    await page.goto('/staff/login');
    for (let i = 0; i < 5; i += 1) {
      await page.getByLabel('Email').fill('kitchen@afnah.ng');
      await page.getByLabel('Password').fill('nope');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page.getByRole('alert')).toContainText(i < 4 ? 'incorrect' : /incorrect|Too many/);
    }
    await page.getByLabel('Password').fill('afnah-kitchen');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toContainText('Too many sign-in attempts');
  });

  test('signing out ends the session', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner);
    await signOut(page);
    await page.goto('/staff/afnah-dutse/orders');
    await expect(page).toHaveURL(/\/(staff\/login|restaurant\/[^/]+\/staff)/);
  });
});

test.describe('running the kitchen', () => {
  test('declining needs a reason and the customer sees it', async ({ page, context }) => {
    await placeCashOrder(page);
    const id = await orderId(page);
    const staff = await context.newPage();
    await signIn(staff, ACCOUNTS.kitchen);
    const card = staff.locator('article', { hasText: id });
    await card.getByRole('button', { name: 'Decline' }).click();
    const dialog = staff.getByRole('dialog');
    await dialog.getByRole('radio', { name: 'Out of stock' }).click();
    await dialog.getByRole('button', { name: 'Decline order' }).click();
    await expect(card).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'This order was cancelled' })).toBeVisible();
    await expect(page.getByText('Declined: Out of stock')).toBeVisible();
  });

  test('pausing orders closes the storefront; resuming opens it', async ({ page, context }) => {
    await signIn(page, ACCOUNTS.owner);
    await page.getByRole('button', { name: /Pause orders/ }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Paused' })).toBeVisible();

    const shop = await context.newPage();
    await shop.goto('/r/afnah-dutse');
    await addDish(shop, 'Chapman');
    await expect(shop.getByText('is not taking orders right now').first()).toBeVisible();
    await expect(shop.getByRole('button', { name: /Place order/ })).toBeDisabled();

    await page.getByRole('button', { name: /Resume orders/ }).click();
    await expect(shop.getByRole('button', { name: /Place order/ })).toBeEnabled();
  });

  test('a double tap on Accept only accepts once', async ({ page, context }) => {
    await placeCashOrder(page);
    const id = await orderId(page);
    const staff = await context.newPage();
    await signIn(staff, ACCOUNTS.kitchen);
    const accept = staff.locator('article', { hasText: id }).getByRole('button', { name: 'Accept & start cooking' });
    await accept.dblclick();
    await staff.getByRole('button', { name: id }).click();
    const history = staff.getByRole('dialog').locator('.history li');
    await expect(history.filter({ hasText: 'Restaurant accepted the order' })).toHaveCount(1);
  });

  test('bank transfer: customer pays, says so, manager confirms', async ({ page, context }) => {
    // Owner adds bank details (a partial entry is refused).
    const staff = await context.newPage();
    await signIn(staff, ACCOUNTS.owner);
    await staff.goto('/staff/afnah-dutse/settings');
    await staff.getByRole('tab', { name: 'Payments and safety' }).click();
    await staff.getByLabel('Account number').fill('0123456789');
    await staff.getByRole('button', { name: 'Save changes' }).click();
    await expect(staff.getByText('Enter the bank, account name')).toBeVisible();
    await staff.getByLabel('Bank', { exact: true }).fill('Test Bank');
    await staff.getByLabel('Account name').fill('AFNAH TEST');
    await staff.getByRole('button', { name: 'Save changes' }).click();
    await expect(staff.getByText('Saved.')).toBeVisible();

    // Customer chooses transfer; the account number appears only on their order.
    await page.goto('/r/afnah-dutse');
    await expect(page.getByText('0123456789')).toHaveCount(0);
    await addDish(page, 'Chapman');
    await fillCustomer(page, { zone: 'Dutse central' });
    await page.getByRole('button', { name: 'Bank transfer' }).click();
    await page.getByRole('button', { name: /Place order/ }).click();
    await expect(page).toHaveURL(/\/order\//);
    await expect(page.getByText('0123456789')).toBeVisible();
    const id = await orderId(page);
    await page.getByRole('button', { name: 'I have sent the transfer' }).click();
    await expect(page.getByText('The restaurant will confirm your transfer shortly.')).toBeVisible();

    await staff.goto('/staff/afnah-dutse/orders');
    const card = staff.locator('article', { hasText: id });
    await expect(card).toContainText('Customer says they transferred');
    await card.getByRole('button', { name: 'Not received' }).click();
    await expect(page.getByText('Transfer not found. Please check and try again.')).toBeVisible();
    await page.getByRole('button', { name: 'I have sent the transfer' }).click();
    await card.getByRole('button', { name: 'Payment received' }).click();
    await expect(card).toContainText('Bank transfer · Paid');
  });
});
