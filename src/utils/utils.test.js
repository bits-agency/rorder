import { describe, expect, it } from 'vitest';
import { brandTokens, contrast, isHexColor } from './color';
import { toCsv } from './csv';
import { detectTenantHost } from './domain';
import { ACTIONS, checkAction, primaryAction, statusFlow } from './orders';
import { calcTotals, deliveryFeeFor, formatNaira, samePhone, waNumber } from './pricing';

describe('pricing', () => {
  it('formats naira and rounds VAT to whole naira', () => {
    expect(formatNaira(54712.5)).toBe('₦54,713');
    expect(formatNaira(undefined)).toBe('₦0');
    expect(calcTotals(4500, 0.075, 1500)).toEqual({ subtotal: 4500, vat: 338, deliveryFee: 1500, total: 6338 });
  });

  it('charges no delivery on an empty cart', () => {
    expect(calcTotals(0, 0.075, 1500).total).toBe(0);
  });

  it('takes the delivery fee from the zone, the flat fee, or nothing for pickup', () => {
    const withZones = { deliveryFee: 1500, zones: [{ id: 'a', fee: 2500 }] };
    expect(deliveryFeeFor(withZones, 'delivery', 'a')).toBe(2500);
    expect(deliveryFeeFor(withZones, 'delivery', 'missing')).toBe(0);
    expect(deliveryFeeFor({ deliveryFee: 1500, zones: [] }, 'delivery')).toBe(1500);
    expect(deliveryFeeFor(withZones, 'pickup', 'a')).toBe(0);
  });

  it('treats differently written Nigerian numbers as the same phone', () => {
    expect(samePhone('+234 801 234 5678', '08012345678')).toBe(true);
    expect(samePhone('+234 801 234 5678', '08012345679')).toBe(false);
    expect(waNumber('0801 234 5678')).toBe('2348012345678');
    expect(waNumber('+234 801 234 5678')).toBe('2348012345678');
  });
});

describe('order lifecycle table', () => {
  const order = (status, orderType = 'delivery') => ({ status, orderType });

  it('has the right flow for delivery and pickup', () => {
    expect(statusFlow('delivery')).toEqual(['placed', 'preparing', 'ready', 'out_for_delivery', 'delivered']);
    expect(statusFlow('pickup')).toEqual(['placed', 'preparing', 'ready', 'collected']);
  });

  it('only allows each role the actions in the spec', () => {
    expect(checkAction('kitchen', 'accept', order('placed')).ok).toBe(true);
    expect(checkAction('kitchen', 'dispatch', order('ready')).ok).toBe(false);
    expect(checkAction('manager', 'dispatch', order('ready')).ok).toBe(true);
    expect(checkAction('kitchen', 'cancel', order('preparing')).ok).toBe(false);
    expect(checkAction('kitchen', 'decline', order('placed')).ok).toBe(true);
    expect(checkAction('customer', 'cancel_by_customer', order('placed')).ok).toBe(true);
    expect(checkAction('customer', 'cancel_by_customer', order('preparing')).ok).toBe(false);
    expect(checkAction('rider', 'deliver', order('out_for_delivery')).ok).toBe(true);
    expect(checkAction('rider', 'accept', order('placed')).ok).toBe(false);
  });

  it('keeps pickup and delivery separate and refuses steps out of order', () => {
    expect(checkAction('owner', 'dispatch', order('ready', 'pickup')).ok).toBe(false);
    expect(checkAction('owner', 'collect', order('ready', 'delivery')).ok).toBe(false);
    expect(checkAction('owner', 'ready', order('placed')).ok).toBe(false);
    expect(checkAction('owner', 'accept', order('delivered')).ok).toBe(false);
    expect(checkAction('owner', 'nonsense', order('placed')).ok).toBe(false);
  });

  it('no action leaves a final state', () => {
    for (const rule of Object.values(ACTIONS)) {
      for (const final of ['delivered', 'collected', 'cancelled', 'expired']) expect(rule.from).not.toContain(final);
    }
  });

  it('suggests exactly one next step per open status', () => {
    expect(primaryAction(order('placed'))).toBe('accept');
    expect(primaryAction(order('preparing'))).toBe('ready');
    expect(primaryAction(order('ready'))).toBe('dispatch');
    expect(primaryAction(order('ready', 'pickup'))).toBe('collect');
    expect(primaryAction(order('out_for_delivery'))).toBe('deliver');
    expect(primaryAction(order('delivered'))).toBeNull();
  });
});

describe('csv export', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(toCsv([['a,b', 'say "hi"', 'two\nlines']])).toBe('﻿"a,b","say ""hi""","two\nlines"');
  });

  it('defuses spreadsheet formulas typed into a name field', () => {
    for (const evil of ['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\t=1']) {
      expect(toCsv([[evil]]).slice(1)).toMatch(/^"?'/);
    }
    expect(toCsv([['plain', 42, null, undefined]])).toBe('﻿plain,42,,');
  });
});

describe('brand colours', () => {
  const samples = ['#f97316', '#ffee00', '#ffffff', '#000000', '#15803d', '#dc2626', '#7c3aed', '#fde68a', '#0ea5e9', '#a3a3a3'];

  it('always picks readable text for buttons, links and chips, whatever colour is chosen', () => {
    for (const hex of samples) {
      const t = brandTokens(hex);
      expect(contrast(t.brand, t.ink), `button text on ${hex}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.strong, '#ffffff'), `link text from ${hex}`).toBeGreaterThanOrEqual(5);
      expect(contrast(t.deep, '#ffffff'), `chip text from ${hex}`).toBeGreaterThanOrEqual(7);
    }
  });

  it('validates colour codes', () => {
    expect(isHexColor('#15803d')).toBe(true);
    expect(isHexColor('#FFF')).toBe(false);
    expect(isHexColor('orange')).toBe(false);
    expect(brandTokens('not a colour').brand).toBe('#f97316');
  });
});

describe('domain and host routing', () => {
  it('extracts tenant slug from subdomains correctly', () => {
    expect(detectTenantHost('afnah.rorder.ng')).toBe('afnah');
    expect(detectTenantHost('asawan.roder.com.ng')).toBe('asawan');
    expect(detectTenantHost('mama-put.localhost')).toBe('mama-put');
    expect(detectTenantHost('roder.com.ng')).toBeNull();
    expect(detectTenantHost('www.roder.com.ng')).toBeNull();
    expect(detectTenantHost('rorder.ng')).toBeNull();
    expect(detectTenantHost('www.rorder.ng')).toBeNull();
    expect(detectTenantHost('localhost')).toBeNull();
    expect(detectTenantHost('127.0.0.1')).toBeNull();
  });

  it('detects custom domains', () => {
    expect(detectTenantHost('order.afnahkitchen.com')).toBe('order.afnahkitchen.com');
    expect(detectTenantHost('food.bukarestaurant.ng')).toBe('food.bukarestaurant.ng');
  });

  it('recognizes staging and cloud platform hosting domains as main platform', () => {
    expect(detectTenantHost('rorder-liwf.onrender.com')).toBeNull();
    expect(detectTenantHost('rorder.onrender.com')).toBeNull();
    expect(detectTenantHost('bamietechdev.web.app')).toBeNull();
    expect(detectTenantHost('afnah.rorder.onrender.com')).toBe('afnah');
    expect(detectTenantHost('rorder.partnerdomain.com', 'rorder.partnerdomain.com')).toBeNull();
  });
});
