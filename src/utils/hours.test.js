import { describe, expect, it } from 'vitest';
import { week } from '../data/tenants';
import { openStatus, todayHoursLabel, todayISO, startOfDay, validateSchedule } from './hours';

const at = (iso) => Date.parse(iso); // always give the +01:00 offset so the tests work in any time zone
const base = (hours, over = {}) => ({ name: 'Test', status: 'active', acceptingOrders: true, closedOn: '', hours, ...over });

describe('openStatus', () => {
  const standard = base(week('11:30', '23:00'));

  it('is open inside the window and closed outside it', () => {
    expect(openStatus(standard, at('2026-10-26T12:00:00+01:00')).open).toBe(true);
    expect(openStatus(standard, at('2026-10-26T23:00:00+01:00')).open).toBe(false);
    expect(openStatus(standard, at('2026-10-26T11:29:00+01:00')).open).toBe(false);
    expect(openStatus(standard, at('2026-10-26T11:30:00+01:00')).open).toBe(true);
  });

  it('says when it opens next', () => {
    expect(openStatus(standard, at('2026-10-26T09:00:00+01:00')).message).toBe('Closed now. Opens today at 11:30 AM.');
    expect(openStatus(standard, at('2026-10-26T23:30:00+01:00')).message).toBe('Closed now. Opens tomorrow at 11:30 AM.');
  });

  it('follows Nigerian time whatever the device clock says', () => {
    // 23:30 UTC on Sunday is already 00:30 on Monday in Lagos
    const sundayNightUtc = at('2026-10-25T23:30:00Z');
    expect(todayISO(sundayNightUtc)).toBe('2026-10-26');
    const status = openStatus(standard, sundayNightUtc);
    expect(status.open).toBe(false);
    expect(status.message).toBe('Closed now. Opens today at 11:30 AM.');
    // and 11:00 UTC on Monday is noon in Lagos: open
    expect(openStatus(standard, at('2026-10-26T11:00:00Z')).open).toBe(true);
  });

  it('supports overnight hours that spill into the next morning', () => {
    const night = base(week('18:00', '02:00'));
    expect(openStatus(night, at('2026-10-26T20:00:00+01:00')).open).toBe(true);
    expect(openStatus(night, at('2026-10-27T01:00:00+01:00')).open).toBe(true);
    expect(openStatus(night, at('2026-10-27T03:00:00+01:00')).open).toBe(false);
    expect(openStatus(night, at('2026-10-26T17:00:00+01:00')).open).toBe(false);
  });

  it('handles closed days and finds the next open day', () => {
    const hours = week('10:00', '20:00');
    hours.sun = { open: '10:00', close: '20:00', closed: true };
    const status = openStatus(base(hours), at('2026-10-25T12:00:00+01:00')); // Sunday
    expect(status.open).toBe(false);
    expect(status.message).toBe('Closed now. Opens tomorrow at 10:00 AM.');
  });

  it('respects pause, suspension and a one-day closure', () => {
    const noon = at('2026-10-26T12:00:00+01:00');
    expect(openStatus({ ...standard, acceptingOrders: false }, noon).reason).toBe('paused');
    expect(openStatus({ ...standard, status: 'suspended' }, noon).reason).toBe('suspended');
    const closed = openStatus({ ...standard, closedOn: '2026-10-26' }, noon);
    expect(closed).toMatchObject({ open: false, reason: 'closed_today' });
    expect(closed.message).toContain('tomorrow');
    expect(openStatus({ ...standard, closedOn: '2026-10-25' }, noon).open).toBe(true);
  });
});

describe('helpers', () => {
  it('labels today', () => {
    expect(todayHoursLabel(base(week('11:30', '23:00')), at('2026-10-26T12:00:00+01:00'))).toBe('Today 11:30 AM – 11:00 PM');
    expect(todayHoursLabel(base(week('11:30', '23:00'), { closedOn: '2026-10-26' }), at('2026-10-26T12:00:00+01:00'))).toBe('Closed today');
  });

  it('finds midnight in Lagos', () => {
    expect(startOfDay(at('2026-10-26T15:20:00+01:00'))).toBe(at('2026-10-26T00:00:00+01:00'));
  });

  it('validates schedules', () => {
    expect(validateSchedule(week('09:00', '17:00'))).toBeNull();
    expect(validateSchedule(week('09:00', '09:00'))).toMatch(/cannot be the same/);
    expect(validateSchedule({})).toMatch(/incomplete/);
  });
});
