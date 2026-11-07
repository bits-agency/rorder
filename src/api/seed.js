import { DEMO_STAFF, MENU_ITEMS, SEED_ORDERS, TENANTS } from '../data/tenants';

// Starting data for the mock database. Pure, so tests can import it without a browser.
export const seed = () => ({
  tenants: TENANTS,
  menu: MENU_ITEMS,
  orders: SEED_ORDERS,
  staff: DEMO_STAFF,
  leads: [],
  session: null,
  otps: {},
  verified: {},
  limits: { login: {}, lookup: {}, lead: {}, 'otp-daily': {} },
});
