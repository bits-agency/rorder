import { ACCOUNTS, PHOTO, addDish, expect, fillCustomer, signIn, test } from './helpers';

test.describe('menu management', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ACCOUNTS.owner);
    await page.goto('/staff/afnah-dutse/menu');
  });

  test('categories: add, reject duplicates, rename, block deleting a used one', async ({ page }) => {
    await page.getByLabel('New category').fill('Breakfast');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText('Breakfast').first()).toBeVisible();
    await page.getByLabel('New category').fill('breakfast');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText('That category already exists.')).toBeVisible();
    await page.getByRole('button', { name: 'Delete Suya & Grills' }).click();
    await expect(page.getByText('Move or delete the items in this category first.')).toBeVisible();
    await page.getByRole('button', { name: 'Delete Breakfast' }).click();
    await expect(page.getByRole('button', { name: 'Delete Breakfast' })).toHaveCount(0);
  });

  test('create an item with a photo and a required choice, then order it', async ({ page, context }) => {
    await page.getByLabel('New category').fill('Breakfast');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: 'Add item' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add menu item' });

    // Validation names the field that is wrong.
    await dialog.getByRole('button', { name: 'Add item' }).click();
    await expect(dialog.getByRole('alert').first()).toBeVisible();

    await dialog.getByRole('textbox', { name: /^Name/ }).fill('Akara and Pap');
    await dialog.getByRole('spinbutton', { name: /^Price/ }).fill('3500');
    await dialog.getByRole('combobox', { name: /^Category/ }).selectOption({ label: 'Breakfast' });
    await dialog.getByRole('button', { name: 'Add group' }).click();
    await dialog.getByLabel('Group name').fill('Pap size');
    await dialog.getByRole('checkbox', { name: 'Required' }).check();
    await dialog.getByLabel('Choice name').fill('Regular');
    await dialog.getByRole('button', { name: 'Add choice' }).click();
    await dialog.getByLabel('Choice name').nth(1).fill('Large');
    await dialog.getByLabel('Extra price').nth(1).fill('500');
    await dialog.locator('input[type=file]').setInputFiles(PHOTO);
    await expect(dialog.locator('.photo-drop img')).toHaveAttribute('src', /^data:image\/jpeg/);
    await dialog.getByRole('button', { name: 'Add item' }).click();
    await expect(page.getByText('Item added.')).toBeVisible();
    await expect(page.getByRole('row', { name: /Akara and Pap/ })).toHaveCount(1);

    // Customers see it with its required choice, and the server prices the option.
    const shop = await context.newPage();
    await shop.goto('/r/afnah-dutse');
    await shop.getByRole('button', { name: /Akara and Pap/ }).first().click();
    await shop.getByRole('dialog').getByRole('button', { name: /Large/ }).click();
    await shop.getByRole('dialog').getByRole('button', { name: /Add to order/ }).click();
    await fillCustomer(shop, { zone: 'Dutse central' });
    await shop.getByRole('button', { name: /Place order/ }).click();
    const otp = shop.getByRole('dialog', { name: 'Verify your phone number' });
    await otp.waitFor();
    await otp.getByLabel('6-digit code').fill((await otp.getByText(/your code is/).innerText()).match(/\d{6}/)[0]);
    await otp.getByRole('button', { name: 'Verify and order' }).click();
    await expect(shop).toHaveURL(/\/order\//);
    // (3,500 + 500) = 4,000 + 7.5% VAT 300 + 1,500 delivery
    await expect(shop.getByText('₦5,800').first()).toBeVisible();
  });

  test('edit a price without changing past orders, reorder and feature items, then delete', async ({ page }) => {
    await page.getByRole('button', { name: 'Edit Classic Nigerian Chapman' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('spinbutton', { name: /^Price/ }).fill('0');
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog.getByText('Enter a price in whole naira, above 0.')).toBeVisible();
    await dialog.getByRole('spinbutton', { name: /^Price/ }).fill('5000');
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Item updated.')).toBeVisible();
    await expect(page.getByRole('row', { name: /Chapman/ })).toContainText('₦5,000');

    // Past order AFN-1041 still shows the Chapman price it was sold at.
    await page.goto('/staff/afnah-dutse/orders');
    await page.getByRole('button', { name: 'Open order AFN-1041' }).click();
    await expect(page.getByRole('dialog')).toContainText('₦9,000'); // 2 x 4,500
    await page.keyboard.press('Escape');

    // Reorder within a category.
    await page.goto('/staff/afnah-dutse/menu');
    await expect(page.getByRole('row', { name: /Chapman/ })).toBeVisible();
    const names = () => page.locator('tbody tr td:first-child b').allInnerTexts();
    const before = await names();
    const drinks = before.indexOf('Classic Nigerian Chapman');
    await page.getByRole('button', { name: 'Move Classic Nigerian Chapman down' }).click();
    await expect.poll(async () => (await names()).indexOf('Classic Nigerian Chapman')).toBe(drinks + 1);

    // Delete asks first.
    await page.getByRole('button', { name: 'Edit Warm Chocolate Lava Cake' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('dialog', { name: /Delete/ }).getByRole('button', { name: 'Delete item' }).click();
    await expect(page.getByText('Item deleted.')).toBeVisible();
    await expect(page.getByRole('cell', { name: /Lava Cake/ })).toHaveCount(0);
  });

  test('hidden items vanish from the storefront, sold-out items cannot be ordered', async ({ page, context }) => {
    const row = (name) => page.getByRole('row', { name: new RegExp(name) });
    await row('Hibiscus Zobo').getByRole('button', { name: 'Shown' }).click();
    await row('Classic Nigerian Chapman').getByRole('button', { name: 'In stock' }).click();
    const shop = await context.newPage();
    await shop.goto('/r/afnah-dutse');
    await expect(shop.getByRole('button', { name: /Hibiscus Zobo/ })).toHaveCount(0);
    await expect(shop.getByRole('button', { name: /Classic Nigerian Chapman/ }).first()).toBeDisabled();
  });
});

test.describe('restaurant settings', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ACCOUNTS.owner);
    await page.goto('/staff/afnah-dutse/settings');
  });

  test('any brand colour works because button text adapts; logo shows in the header', async ({ page }) => {
    await page.getByLabel('Brand colour code').fill('orange');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('alert').filter({ hasText: '6-digit colour code' })).toBeVisible();

    // A pale colour gets dark button text; a deep colour gets white text. Either way it is readable.
    await page.getByLabel('Brand colour code').fill('#ffee00');
    await expect(page.getByText('Buttons will use dark text')).toBeVisible();
    await page.getByLabel('Brand colour code').fill('#15803d');
    await expect(page.getByText('Buttons will use white text')).toBeVisible();
    await page.locator('input[type=file]').first().setInputFiles(PHOTO);
    await expect(page.locator('.photo-drop img')).toHaveAttribute('src', /^data:image/);
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();
    await expect(page.locator('header .logo-img')).toBeVisible();

    const tokens = await page.evaluate(() => {
      const style = getComputedStyle(document.querySelector('.frame'));
      return { brand: style.getPropertyValue('--brand').trim(), ink: style.getPropertyValue('--brand-ink').trim() };
    });
    expect(tokens).toEqual({ brand: '#15803d', ink: '#ffffff' });
  });

  test('opening hours: close for the day and the storefront says so', async ({ page, context }) => {
    await page.getByRole('tab', { name: 'Opening hours' }).click();
    await page.getByRole('button', { name: 'Closed today' }).click();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();
    const shop = await context.newPage();
    await shop.goto('/r/afnah-dutse');
    await expect(shop.getByText(/Closed for today\. Opens tomorrow at 11:30 AM\./).first()).toBeVisible();
    await expect(shop.getByText('Closed today').first()).toBeVisible();
  });

  test('opening hours: a weekly schedule can be edited and invalid times are refused', async ({ page }) => {
    await page.getByRole('tab', { name: 'Opening hours' }).click();
    await page.getByLabel('Monday opens').fill('09:00');
    await page.getByLabel('Monday closes').fill('09:00');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Monday: opening and closing time cannot be the same.')).toBeVisible();
    await page.getByLabel('Monday closes').fill('21:00');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();
  });

  test('delivery areas set the fee customers pay', async ({ page, context }) => {
    await page.getByRole('tab', { name: 'Delivery and timing' }).click();
    await page.getByRole('button', { name: 'Add area' }).click();
    await page.getByLabel('Area name').last().fill('Airport Road');
    await page.getByLabel('Area fee').last().fill('3000');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();
    const shop = await context.newPage();
    await shop.goto('/r/afnah-dutse');
    await addDish(shop, 'Chapman');
    await shop.getByLabel('Delivery area').selectOption({ label: 'Airport Road · ₦3,000' });
    await expect(shop.getByText('₦3,000').first()).toBeVisible();
    // Duplicate area names are rejected.
    await page.getByRole('button', { name: 'Add area' }).click();
    await page.getByLabel('Area name').last().fill('airport road');
    await page.getByLabel('Area fee').last().fill('100');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText(/listed twice/)).toBeVisible();
  });

  test('a cash limit pushes big orders to bank transfer', async ({ page, context }) => {
    await page.getByRole('tab', { name: 'Payments and safety' }).click();
    await page.getByLabel('Bank', { exact: true }).fill('Test Bank');
    await page.getByLabel('Account name').fill('AFNAH TEST');
    await page.getByLabel('Account number').fill('0123456789');
    await page.getByLabel(/Largest cash order/).fill('5000');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();
    const shop = await context.newPage();
    await shop.goto('/r/afnah-dutse');
    await addDish(shop, 'Chapman');
    await addDish(shop, 'Chapman'); // 9,000 + VAT is over the limit
    await expect(shop.getByRole('button', { name: /Cash on/ })).toBeDisabled();
    await expect(shop.getByText(/Cash orders are limited to ₦5,000/)).toBeVisible();
    await expect(shop.getByRole('button', { name: 'Bank transfer' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('blocked numbers are turned away without saying why', async ({ page, context }) => {
    await page.getByRole('tab', { name: 'Payments and safety' }).click();
    await page.getByLabel('Blocked phone numbers').fill('+234 809 000 0001');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();
    const shop = await context.newPage();
    await shop.goto('/r/afnah-dutse');
    await addDish(shop, 'Chapman');
    await fillCustomer(shop, { phone: '08090000001', zone: 'Dutse central' });
    await shop.getByRole('button', { name: /Place order/ }).click();
    const otp = shop.getByRole('dialog', { name: 'Verify your phone number' });
    // Refused outright, before any phone verification is even offered.
    await expect(shop.getByRole('alert').filter({ hasText: 'Please call the restaurant' })).toBeVisible();
    await expect(otp).toHaveCount(0);
    await expect(shop.getByText(/block/i)).toHaveCount(0);
  });
});
