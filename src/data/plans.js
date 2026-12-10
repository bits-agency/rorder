export const FREEMIUM_ORDER_CAP = 25;
export const FREEMIUM_STAFF_CAP = 1;
export const GROWTH_STAFF_CAP = 3;

export const BILLING_CYCLES = [
  { id: 'monthly', label: 'Monthly', months: 1, discount: 0, tag: null },
  { id: 'half_yearly', label: '6 Months', months: 6, discount: 0.15, tag: 'Save 15%' },
  { id: 'yearly', label: '1 Year', months: 12, discount: 0.25, tag: 'Save 25% (3 mos free)' },
];

export const PLANS = [
  {
    id: 'free',
    name: 'Free Pilot',
    badge: 'Starter',
    tagline: 'Best for new kitchens and small food spots launching online.',
    orderCap: FREEMIUM_ORDER_CAP,
    staffCap: FREEMIUM_STAFF_CAP,
    domainType: 'roder.com.ng/r/your-restaurant',
    prices: {
      monthly: 0,
      half_yearly: 0,
      yearly: 0,
    },
    features: [
      { text: 'Up to 25 orders total', included: true },
      { text: 'Branded ordering page (roder.com.ng/r/name)', included: true },
      { text: 'Live Kitchen Display (KDS) & audio chime', included: true },
      { text: 'Cash on delivery & manual bank transfer', included: true },
      { text: '1 Owner staff login', included: true },
      { text: '1-tap WhatsApp rider delivery dispatch', included: true },
      { text: '0% commission on orders forever', included: true },
      { text: 'Subdomain (name.roder.com.ng)', included: false },
      { text: 'Automated Paystack card payments', included: false },
      { text: 'Multi-user staff logins (Kitchen, Manager)', included: false },
      { text: 'Rider cash reconciliation & Excel exports', included: false },
      { text: 'Custom brand domain (order.yourbrand.ng)', included: false },
    ],
  },
  {
    id: 'growth',
    name: 'Growth',
    badge: 'Most Popular',
    popular: true,
    tagline: 'For busy restaurants, grills, and bakeries scaling orders.',
    orderCap: Infinity,
    staffCap: GROWTH_STAFF_CAP,
    domainType: 'your-restaurant.roder.com.ng',
    prices: {
      monthly: 15000,
      half_yearly: 76500, // 15% discount
      yearly: 135000, // 25% discount (Save N45,000)
    },
    features: [
      { text: 'Unlimited monthly orders', included: true },
      { text: 'Dedicated Subdomain (name.roder.com.ng)', included: true },
      { text: 'Live Kitchen Display (KDS) & audio chime', included: true },
      { text: 'Automated Paystack card + transfer payments', included: true },
      { text: 'Up to 3 staff logins (Owner, Manager, Kitchen)', included: true },
      { text: '1-tap WhatsApp rider delivery dispatch', included: true },
      { text: 'End-of-day rider cash reconciliation', included: true },
      { text: 'Detailed sales reports & CSV exports', included: true },
      { text: '0% commission on orders', included: true },
      { text: 'Full custom domain (order.yourbrand.ng)', included: false },
      { text: 'Unlimited staff & multi-station KDS', included: false },
      { text: 'Dedicated VIP account onboarding manager', included: false },
    ],
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    badge: 'Full Power',
    tagline: 'For multi-branch food chains, lounges, and high-volume brands.',
    orderCap: Infinity,
    staffCap: Infinity,
    domainType: 'order.yourbrand.ng',
    prices: {
      monthly: 35000,
      half_yearly: 178500, // 15% discount
      yearly: 315000, // 25% discount (Save N105,000)
    },
    features: [
      { text: 'Unlimited monthly orders', included: true },
      { text: 'Full Custom Domain (order.yourbrand.ng)', included: true },
      { text: 'Multi-station Kitchen Display (Grill, Bar, Rice)', included: true },
      { text: 'Automated Paystack card + transfer payments', included: true },
      { text: 'Unlimited staff logins with custom role permissions', included: true },
      { text: '1-tap WhatsApp rider delivery dispatch', included: true },
      { text: 'Multi-rider cash reconciliation & audits', included: true },
      { text: 'Advanced revenue analytics & accounting exports', included: true },
      { text: '0% commission on orders', included: true },
      { text: 'Multiple branch support & shared catalog', included: true },
      { text: 'Dedicated VIP WhatsApp phone & support line', included: true },
      { text: 'Personal onboarding setup by BAMIETECH agent', included: true },
    ],
  },
];

export function getPlan(planId) {
  return PLANS.find((p) => p.id === planId) || PLANS[0];
}

export function getPlanPrice(planId, cycle = 'monthly') {
  const plan = getPlan(planId);
  return plan.prices[cycle] ?? 0;
}

export function calculateSavings(planId, cycle = 'monthly') {
  if (cycle === 'monthly') return 0;
  const plan = getPlan(planId);
  const monthlyCost = plan.prices.monthly;
  if (!monthlyCost) return 0;
  const months = cycle === 'half_yearly' ? 6 : 12;
  const regularTotal = monthlyCost * months;
  const discountedTotal = plan.prices[cycle];
  return Math.max(0, regularTotal - discountedTotal);
}

export function isOrderCapReached(planId, totalOrders) {
  const plan = getPlan(planId);
  if (plan.orderCap === Infinity) return false;
  return totalOrders >= plan.orderCap;
}

export function isStaffLimitReached(planId, currentStaffCount) {
  const plan = getPlan(planId);
  if (plan.staffCap === Infinity) return false;
  return currentStaffCount >= plan.staffCap;
}

export function canUseSubdomain(planId) {
  return planId === 'growth' || planId === 'enterprise';
}

export function canUseCustomDomain(planId) {
  return planId === 'enterprise';
}

