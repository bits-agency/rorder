// Domain-modularized backend handler exports.
// Single source of truth lives in ./routes/*.js.

export {
  authorize,
  getActorFromSession,
  hashPassword,
  hashToken,
  hitRateLimit,
  isPlatformActor,
  PLANS,
  verifyPassword,
} from './routes/utils.js';

export {
  getSession,
  login,
  logout,
  requestPasswordReset,
  resetPassword,
  updateAccountCredentials,
} from './routes/auth.js';

export {
  getPushConfig,
  subscribePush,
  unsubscribePush,
  sendTestPush,
} from './push.js';

export {
  DEFAULT_WEEKLY_HOURS,
  getTenantAdmin,
  getTenantBySlug,
  getTenantHours,
  listPublicTenants,
  reviewTenantKyc,
  submitOwnerKyc,
  updateTenant,
} from './routes/tenants.js';

export {
  addCategory,
  deleteCategory,
  deleteMenuItem,
  getMenu,
  getMenuAdmin,
  listStockMovements,
  moveCategory,
  moveMenuItem,
  renameCategory,
  saveCategory,
  saveMenuItem,
  updateMenuItem,
} from './routes/menu.js';

export {
  cancelByCustomer,
  confirmDeliveryByCustomer,
  expireStaleOrders,
  getOrderByToken,
  getOrdersByTokens,
  getRiderJob,
  initializePayment,
  listOrders,
  lookupOrder,
  markTransferSent,
  placeOrder,
  recordWalkInSale,
  resolveTransfer,
  riderAction,
  transition,
  verifyPayment,
} from './routes/orders.js';

export {
  checkPhone,
  isPhoneVerified,
  requestOtp,
  verifyOtp,
} from './routes/otp.js';

export {
  addRider,
  deleteRider,
  deleteStaff,
  inviteStaff,
  listRiders,
  listTeam,
  resetStaffPassword,
  saveRider,
  setRiderActive,
  setStaffActive,
  setStaffRole,
  updateStaff,
} from './routes/team.js';

export {
  cleanupExpiredRecords,
  createPlatformStaff,
  createTenant,
  deletePlatformStaff,
  deleteTenant,
  listEmailLogs,
  listLeads,
  listPlatformStaff,
  listTenantInvoices,
  listTenantStats,
  lookupGlobalOrder,
  processSubscriptionExpiries,
  recordManualSubscription,
  sendTestEmail,
  setLeadStatus,
  setTenantPlan,
  setTenantStatus,
  submitLead,
} from './routes/platform.js';

export {
  getRiderReconciliation,
  getReport,
  remitRiderCash,
} from './routes/reports.js';

export {
  getBillingInfo,
  signupTenant,
  subscribePlan,
} from './routes/billing.js';
