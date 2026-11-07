import { expect, test as base } from '@playwright/test';

// Monday noon in Nigeria: every seeded restaurant is open. The clock is fixed (not frozen
// timers) so countdowns still render but opening hours are deterministic.
export const NOON = '2026-10-26T12:00:00+01:00';

// 1x1 transparent PNG: the seeded dishes use remote placeholder photos, which tests must not wait for.
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

export const test = base.extend({
  context: async ({ context }, use) => {
    await context.route(/images\.unsplash\.com|fonts\.(googleapis|gstatic)\.com/, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL }));
    await use(context);
  },
  page: async ({ page }, use) => {
    await page.clock.setFixedTime(new Date(NOON));
    await use(page);
  },
});
export { expect };

export const ACCOUNTS = {
  owner: ['owner@afnah.ng', 'afnah-demo'],
  kitchen: ['kitchen@afnah.ng', 'afnah-kitchen'],
  mama: ['manager@mamaput.ng', 'mamaput-demo'],
  admin: ['admin@rorder.io', 'rorder-demo'],
};

export async function signIn(page, [email, password]) {
  await page.goto('/staff/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/(staff\/[^/]+\/orders|platform)/);
}

export async function signOut(page) {
  await page.getByRole('link', { name: 'Sign out' }).or(page.getByRole('button', { name: 'Sign out' })).click();
  await expect(page).toHaveURL(/\/staff\/login/);
}

// Opens an item, accepts the default options and adds it to the cart.
export async function addDish(page, name) {
  await page.getByRole('button', { name: new RegExp(name) }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: /Add to order/ }).click();
}

export async function fillCustomer(page, { name = 'Test Customer', phone = '+234 801 111 2222', address = '12 Test Street', zone } = {}) {
  // Roles with a name prefix keep working when a validation message is appended to the label.
  await page.getByRole('textbox', { name: /^Name/ }).fill(name);
  await page.getByRole('textbox', { name: /^Phone/ }).fill(phone);
  if (zone) {
    const select = page.getByRole('combobox', { name: /^Delivery area/ });
    await select.selectOption(await select.locator('option', { hasText: zone }).getAttribute('value'));
  }
  const street = page.getByRole('textbox', { name: /^Street address/ });
  if (await street.count()) await street.fill(address);
}

// Places a cash delivery order at AFNAH, going through phone verification, and returns the tracker URL.
export async function placeCashOrder(page, { dish = 'Chapman', zone = 'Dutse central', ...customer } = {}) {
  await page.goto('/r/afnah-dutse');
  await addDish(page, dish);
  await fillCustomer(page, { zone, ...customer });
  await page.getByRole('button', { name: /Place order/ }).click();
  const otp = page.getByRole('dialog', { name: 'Verify your phone number' });
  // Either the phone needs verifying first, or the order goes straight through.
  await Promise.race([otp.waitFor(), expect(page).toHaveURL(/\/order\//)]);
  if (await otp.isVisible()) {
    const code = (await otp.getByText(/your code is/).innerText()).match(/\d{6}/)[0];
    await otp.getByLabel('6-digit code').fill(code);
    await otp.getByRole('button', { name: 'Verify and order' }).click();
  }
  await expect(page).toHaveURL(/\/order\//);
  return page.url();
}

export const orderId = async (page) => (await page.getByRole('heading', { name: /^Order [A-Z]{3}-\d+/ }).innerText()).replace('Order ', '').trim();

// A real PNG generated in memory, for photo-upload tests.
import { deflateSync } from 'node:zlib';
function makePng(w, h) {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = table[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = 220; raw[o + 1] = 60 + (x % 50); raw[o + 2] = 40; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
export const PHOTO = { name: 'dish.png', mimeType: 'image/png', buffer: makePng(1200, 800) };
