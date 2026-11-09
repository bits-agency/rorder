// Internal Platform Roles for BAMIETECH IT SOLUTIONS
// Used to enforce strict Role-Based Access Control (RBAC) across platform operations.

export const PLATFORM_ROLES = {
  SUPER_ADMIN: 'super_admin',
  PLATFORM_ADMIN: 'platform_admin', // backward compatibility alias
  OPERATIONS_ONBOARDING: 'operations_onboarding',
  SUPPORT_AGENT: 'support_agent',
};

export const PLATFORM_ROLE_LABELS = {
  super_admin: 'Superadmin (Managing Director / Full Root)',
  platform_admin: 'Superadmin (Platform Admin)',
  operations_onboarding: 'Operations & Onboarding Specialist',
  support_agent: 'Customer Care & Support Agent',
};

export const PLATFORM_ROLE_DESCRIPTIONS = {
  super_admin: 'Full unrestricted platform access: manage team accounts, financial ledger, global pricing, and destructive actions.',
  platform_admin: 'Full unrestricted platform access: manage team accounts, financial ledger, global pricing, and destructive actions.',
  operations_onboarding: 'Can register new restaurants, setup subdomains, record offline bank transfers, and modify plans. Cannot delete data or manage team.',
  support_agent: 'Read-only access: look up orders globally across Nigeria, view restaurant contact details and hours to resolve customer complaints.',
};

/**
 * Checks if a given role belongs to the BAMIETECH internal platform team.
 */
export function isPlatformStaff(role) {
  return [
    PLATFORM_ROLES.SUPER_ADMIN,
    PLATFORM_ROLES.PLATFORM_ADMIN,
    PLATFORM_ROLES.OPERATIONS_ONBOARDING,
    PLATFORM_ROLES.SUPPORT_AGENT,
  ].includes(role);
}

/**
 * Checks if the role has Superadmin privileges (team management, root deletion).
 */
export function isSuperAdmin(role) {
  return role === PLATFORM_ROLES.SUPER_ADMIN || role === PLATFORM_ROLES.PLATFORM_ADMIN;
}

/**
 * Checks if the role can onboard new restaurants or modify subscriptions.
 */
export function canOnboardOrBill(role) {
  return isSuperAdmin(role) || role === PLATFORM_ROLES.OPERATIONS_ONBOARDING;
}

/**
 * Checks if the role can view support tools (order lookup, kitchen contacts).
 */
export function canAccessSupport(role) {
  return isPlatformStaff(role);
}

