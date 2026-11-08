import { describe, expect, it } from 'vitest';
import {
  PLANS,
  calculateSavings,
  canUseCustomDomain,
  canUseSubdomain,
  isOrderCapReached,
  isStaffLimitReached,
} from './plans';

describe('Subscription Plans & Billing Logic', () => {
  it('defines 3 distinct tiers with exact pricing and features', () => {
    expect(PLANS).toHaveLength(3);
    const [free, growth, enterprise] = PLANS;

    expect(free.id).toBe('free');
    expect(free.orderCap).toBe(25);
    expect(free.staffCap).toBe(1);
    expect(free.prices.monthly).toBe(0);

    expect(growth.id).toBe('growth');
    expect(growth.orderCap).toBe(Infinity);
    expect(growth.staffCap).toBe(3);
    expect(growth.prices.monthly).toBe(15000);
    expect(growth.prices.half_yearly).toBe(76500);
    expect(growth.prices.yearly).toBe(135000);

    expect(enterprise.id).toBe('enterprise');
    expect(enterprise.orderCap).toBe(Infinity);
    expect(enterprise.staffCap).toBe(Infinity);
    expect(enterprise.prices.monthly).toBe(35000);
    expect(enterprise.prices.half_yearly).toBe(178500);
    expect(enterprise.prices.yearly).toBe(315000);
  });

  it('correctly calculates discounts and savings for 6-month and 1-year billing', () => {
    // Growth monthly is 15,000
    // 6-month regular is 90,000, discounted is 76,500 -> Saves 13,500
    expect(calculateSavings('growth', 'half_yearly')).toBe(13500);
    // 1-year regular is 180,000, discounted is 135,000 -> Saves 45,000 (3 months free)
    expect(calculateSavings('growth', 'yearly')).toBe(45000);

    // Enterprise monthly is 35,000
    // 6-month regular is 210,000, discounted is 178,500 -> Saves 31,500
    expect(calculateSavings('enterprise', 'half_yearly')).toBe(31500);
    // 1-year regular is 420,000, discounted is 315,000 -> Saves 105,000
    expect(calculateSavings('enterprise', 'yearly')).toBe(105000);

    // Free tier savings is always 0
    expect(calculateSavings('free', 'yearly')).toBe(0);
    expect(calculateSavings('growth', 'monthly')).toBe(0);
  });

  it('enforces Freemium 25 orders cap strictly', () => {
    expect(isOrderCapReached('free', 0)).toBe(false);
    expect(isOrderCapReached('free', 24)).toBe(false);
    expect(isOrderCapReached('free', 25)).toBe(true);
    expect(isOrderCapReached('free', 26)).toBe(true);

    // Paid plans never cap orders
    expect(isOrderCapReached('growth', 1000)).toBe(false);
    expect(isOrderCapReached('enterprise', 50000)).toBe(false);
  });

  it('enforces staff limit per tier', () => {
    // Free has 1 staff cap
    expect(isStaffLimitReached('free', 0)).toBe(false);
    expect(isStaffLimitReached('free', 1)).toBe(true);
    expect(isStaffLimitReached('free', 2)).toBe(true);

    // Growth has 3 staff cap
    expect(isStaffLimitReached('growth', 2)).toBe(false);
    expect(isStaffLimitReached('growth', 3)).toBe(true);

    // Enterprise has unlimited staff
    expect(isStaffLimitReached('enterprise', 50)).toBe(false);
  });

  it('enforces domain privileges per tier', () => {
    expect(canUseSubdomain('free')).toBe(false);
    expect(canUseSubdomain('growth')).toBe(true);
    expect(canUseSubdomain('enterprise')).toBe(true);

    expect(canUseCustomDomain('free')).toBe(false);
    expect(canUseCustomDomain('growth')).toBe(false);
    expect(canUseCustomDomain('enterprise')).toBe(true);
  });
});
