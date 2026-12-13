import { ACCOUNTS, PHOTO, addDish, expect, fillCustomer, signIn, signOut, test } from './helpers';

test.describe('team management', () => {
  test('owner invites a cook, who signs in with the temporary password and is limited to the kitchen', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner);
    await page.goto('/staff/afnah-dutse/team');
    await page.getByRole('button', { name: 'Add team member' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add team member' });
    await dialog.getByLabel('Name').fill('Ada Cook');
    await dialog.getByLabel('Email').fill('ada@afnah.ng');
    await dialog.getByRole('button', { name: 'Add member' }).click();
    const password = (await page.getByTestId('temp-password').innerText()).trim();
    expect(password.length).toBeGreaterThan(8);
    await page.getByRole('button', { name: 'Done' }).click();

    // A second invite with the same email is refused.
    await page.getByRole('button', { name: 'Add team member' }).click();
    await dialog.getByLabel('Name').fill('Someone');
    await dialog.getByLabel('Email').fill('ada@afnah.ng');
    await dialog.getByRole('button', { name: 'Add member' }).click();
    await expect(dialog.getByText('already has an account')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    // The cook signs in (a browser holds one session, so the owner signs out first).
    await signOut(page);
    await signIn(page, ['ada@afnah.ng', password]);
    await expect(page.getByRole('link', { name: 'Orders' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
    await signOut(page);

    // The owner deactivates the cook; the cook can no longer sign in.
    await signIn(page, ACCOUNTS.owner);
    await page.goto('/staff/afnah-dutse/team');
    await page.getByRole('row', { name: /Ada Cook/ }).getByRole('button', { name: 'Deactivate' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Deactivate' }).click();
    await expect(page.getByRole('row', { name: /Ada Cook/ })).toContainText('Deactivated');
    await signOut(page);
    await page.getByLabel('Email').fill('ada@afnah.ng');
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toContainText('incorrect');
  });

  test('a restaurant can never be left without an owner', async ({ page }) => {
    await signIn(page, ACCOUNTS.owner);
    await page.goto('/staff/afnah-dutse/team');
    // Your own role and account cannot be changed from here.
    const me = page.getByRole('row', { name: /Mallam Babangida/ });
    await expect(me.getByRole('combobox')).toBeDisabled();
    await expect(me.getByRole('button', { name: 'Deactivate' })).toHaveCount(0);
  });

  test('managers and kitchen staff cannot manage the team', async ({ page }) => {
    await signIn(page, ACCOUNTS.mama);
    await page.goto('/staff/mama-put-kitchen/team');
    await expect(page).toHaveURL(/\/orders$/);
  });
});

test.describe('platform admin', () => {
  test('creates a restaurant that starts closed, and can suspend and reactivate any restaurant', async ({ page, context }) => {
    await signIn(page, ACCOUNTS.admin);
    await expect(page).toHaveURL(/\/platform/);
    await expect(page.getByRole('row', { name: /AFNAH Restaurant/ })).toContainText('Live');

    await page.getByRole('button', { name: 'Create restaurant' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create restaurant' });
    await dialog.getByLabel('Restaurant name').fill('Hauwa Grills');
    await dialog.getByLabel('City').fill('Kano');
    await dialog.getByLabel('Restaurant phone').fill('+234 803 100 2000');
    await dialog.getByLabel('Owner name').fill('Hauwa Musa');
    await dialog.getByLabel('Owner email').fill('hauwa@example.com');
    await dialog.getByLabel(/Temporary password/).fill('longpassword1');
    await dialog.getByRole('button', { name: 'Create restaurant' }).click();
    await expect(page.getByRole('row', { name: /Hauwa Grills/ })).toContainText('Not live yet');
    await expect(page).toHaveURL(/\/platform/); // admin stays signed in as admin

    // Suspend AFNAH: its storefront stops taking orders.
    await page.getByRole('row', { name: /AFNAH Restaurant/ }).getByRole('button', { name: 'Suspend' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Suspend' }).click();
    await expect(page.getByRole('row', { name: /AFNAH Restaurant/ })).toContainText('Suspended');
    const shop = await context.newPage();
    await shop.goto('/r/afnah-dutse');
    await addDish(shop, 'Chapman');
    await expect(shop.getByText('is not available right now').first()).toBeVisible();
    await expect(shop.getByRole('button', { name: /Place order/ })).toBeDisabled();

    await page.getByRole('row', { name: /AFNAH Restaurant/ }).getByRole('button', { name: 'Reactivate' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Reactivate' }).click();
    await expect(shop.getByRole('button', { name: /Place order/ })).toBeEnabled();
  });

  test('demo requests from the website land in the platform leads list', async ({ page, context }) => {
    await page.goto('/');
    await page.locator('#demo').getByLabel('Your name').fill('Test Owner');
    await page.locator('#demo').getByLabel('Restaurant name').fill('Test Kitchen');
    await page.locator('#demo').getByLabel('WhatsApp number').fill('12');
    await page.locator('#demo').getByLabel('City').fill('Dutse');
    await page.getByRole('button', { name: 'Request a demo' }).click();
    await expect(page.getByText('Enter a valid WhatsApp number.')).toBeVisible();
    await page.locator('#demo').getByLabel('WhatsApp number').fill('+234 803 555 0100');
    await page.getByRole('button', { name: 'Request a demo' }).click();
    await expect(page.getByText('Thanks, Test')).toBeVisible();

    const admin = await context.newPage();
    await signIn(admin, ACCOUNTS.admin);
    await expect(admin.getByRole('row', { name: /Test Kitchen/ })).toBeVisible();
    await admin.getByLabel('Status for Test Kitchen').selectOption('contacted');
    await expect(admin.getByLabel('Status for Test Kitchen')).toHaveValue('contacted');
  });

  test('only platform admins reach /platform', async ({ page }) => {
    await page.goto('/platform');
    await expect(page).toHaveURL(/\/(admin|staff\/login)/);
    await signIn(page, ACCOUNTS.owner);
    await page.goto('/platform');
    await expect(page).not.toHaveURL(/\/platform/); // bounced away from /platform
    await expect(page).toHaveURL(/\/(admin|staff\/afnah-dutse\/orders)/);
  });
});

test.describe('self-serve signup', () => {
  test('a new restaurant goes from signup to its first order', async ({ page, context }) => {
    await page.goto('/signup');
    await page.getByLabel('Your full name').fill('Zainab Bello');
    await page.getByLabel('Email address').fill('zainab@example.com');
    await page.getByLabel('Password (min 8 characters)').fill('short');
    await page.getByRole('button', { name: 'Continue to Step 2' }).click();
    await expect(page.getByText('Use at least 8 characters.')).toBeVisible();
    await page.getByLabel('Password (min 8 characters)').fill('longenough1');
    await page.getByRole('button', { name: 'Continue to Step 2' }).click();
    await page.getByLabel('Restaurant name').fill('Zainab Kitchen');
    await expect(page.getByText('roder.com.ng/zainab-kitchen')).toBeVisible();
    await page.getByLabel('City & State').fill('Dutse');
    await page.getByLabel('Phone / WhatsApp number').fill('+234 803 111 0000');
    await page.getByRole('button', { name: 'Launch My Restaurant' }).click();
    await expect(page).toHaveURL(/\/staff\/zainab-kitchen\/orders/);

    // The checklist blocks going live until the basics exist, and the storefront is closed meanwhile.
    await expect(page.getByRole('heading', { name: 'Get ready for your first order' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start taking orders' })).toBeDisabled();
    const shop = await context.newPage();
    await shop.goto('/r/zainab-kitchen');
    await expect(shop.getByRole('heading', { name: 'The menu is being set up' })).toBeVisible();

    // Add a category and a dish, address, bank details, and NIN verification.
    await page.getByRole('link', { name: 'Add at least one dish to your menu' }).click();
    await page.getByLabel('New category').fill('Mains');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: 'Add item' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add menu item' });
    await dialog.getByRole('textbox', { name: /^Name/ }).fill('Jollof Rice');
    await dialog.getByRole('spinbutton', { name: /^Price/ }).fill('3500');
    await dialog.locator('input[type=file]').setInputFiles(PHOTO);
    await dialog.getByRole('button', { name: 'Add item' }).click();
    await expect(page.getByText('Item added.')).toBeVisible();

    await page.goto('/staff/zainab-kitchen/settings');
    await page.getByLabel('Address', { exact: true }).fill('4 Market Road, Dutse');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();

    await page.getByRole('tab', { name: 'Payments and safety' }).click();
    await page.getByLabel('Bank', { exact: true }).fill('GTBank');
    await page.getByLabel('Account name').fill('Zainab Kitchen');
    await page.getByLabel('Account number').fill('0123456789');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Saved.').first()).toBeVisible();

    await page.getByRole('tab', { name: 'Identity & NIN Verification' }).click();
    const ninInput = page.getByLabel('11-Digit National Identification Number (NIN)');
    if (await ninInput.isVisible()) {
      await ninInput.fill('12345678901');
      await page.getByRole('button', { name: 'Verify NIN Identity' }).click();
      await expect(page.getByText('Verified & Authorized to Accept Orders')).toBeVisible();
    }

    await page.goto('/staff/zainab-kitchen/orders');
    await page.getByRole('button', { name: 'Start taking orders' }).click();
    await expect(page.getByRole('button', { name: /Pause orders/ })).toBeVisible();

    // A customer can now order, and the order reaches this restaurant only.
    await shop.reload();
    await addDish(shop, 'Jollof Rice');
    await fillCustomer(shop, { zone: undefined });
    await shop.getByRole('button', { name: /Place order/ }).click();
    const otp = shop.getByRole('dialog', { name: 'Verify your phone number' });
    await otp.waitFor();
    await otp.getByLabel('6-digit code').fill((await otp.getByText(/your code is/).innerText()).match(/\d{6}/)[0]);
    await otp.getByRole('button', { name: 'Verify and order' }).click();
    await expect(shop).toHaveURL(/\/order\//);
    await expect(shop.getByText('ZAI-1001').first()).toBeVisible();
    await expect(page.getByRole('article')).toContainText('ZAI-1001');
  });

  test('an email can only be used once', async ({ page }) => {
    await page.goto('/signup');
    await page.getByLabel('Your full name').fill('Someone');
    await page.getByLabel('Email address').fill('owner@afnah.ng');
    await page.getByLabel('Password (min 8 characters)').fill('longenough1');
    await page.getByRole('button', { name: 'Continue to Step 2' }).click();
    await page.getByLabel('Restaurant name').fill('Another Place');
    await page.getByLabel('City & State').fill('Dutse');
    await page.getByLabel('Phone / WhatsApp number').fill('+234 803 111 0000');
    await page.getByRole('button', { name: 'Launch My Restaurant' }).click();
    await expect(page.getByText('An account with that email already exists')).toBeVisible();
    await signOutIfNeeded(page);
  });
});

async function signOutIfNeeded(page) {
  if (page.url().includes('/staff/') && !page.url().includes('login')) await signOut(page);
}
