import * as auth from './auth';
import * as tenants from './tenants';
import * as menu from './menu';
import * as orders from './orders';
import * as otp from './otp';
import * as team from './team';
import * as platform from './platform';
import * as reports from './reports';

// Every endpoint the front end may call. Names match docs/API.md one-to-one.
export const ENDPOINTS = {
  ...auth,
  ...tenants,
  ...menu,
  ...orders,
  checkPhone: otp.checkPhone,
  requestOtp: otp.requestOtp,
  verifyOtp: otp.verifyOtp,
  ...team,
  ...platform,
  ...reports,
};

// Endpoints that only read. They are never failed by chaos mode and never need a write.
export const READ_ENDPOINTS = new Set([
  'getTenantBySlug', 'listPublicTenants', 'getTenantAdmin', 'getMenu', 'getMenuAdmin', 'getOrderByToken',
  'listOrders', 'getOrdersByTokens', 'getRiderJob', 'checkPhone', 'listTeam', 'listRiders', 'listLeads', 'listTenantStats',
  'listPlatformStaff', 'lookupGlobalOrder', 'listTenantInvoices', 'listEmailLogs', 'getReport', 'getSession', 'getBillingInfo', 'getRiderReconciliation',
]);
