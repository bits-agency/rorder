import { DAYS, DAY_LABELS } from '../data/tenants.js';

// All opening-hours maths uses Nigerian time (WAT, UTC+1, no daylight saving) so a customer
// on a phone with the wrong clock or time zone gets the same answer as the server.
const WAT_OFFSET_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// Shifts a timestamp so the UTC getters read as Lagos wall-clock time.
const wat = (ts) => new Date(ts + WAT_OFFSET_MS);

const toMinutes = (hhmm) => {
  if (!hhmm || typeof hhmm !== 'string' || !hhmm.includes(':')) return 0;
  const [h, m] = hhmm.split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
};

export function formatClock(hhmm) {
  if (!hhmm || typeof hhmm !== 'string' || !hhmm.includes(':')) return '--:--';
  const [h, m] = hhmm.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return '--:--';
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${suffix}`;
}

export const todayISO = (ts = Date.now()) => wat(ts).toISOString().slice(0, 10);
export const dayKey = (ts) => DAYS[wat(ts).getUTCDay()];
export const minutesOfDay = (ts) => wat(ts).getUTCHours() * 60 + wat(ts).getUTCMinutes();

// Calendar arithmetic on 'YYYY-MM-DD' strings (Nigerian dates).
export const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00+01:00`) + n * DAY_MS).toISOString().slice(0, 10);

// Timestamp of 00:00 WAT on the day containing `ts`.
export const startOfDay = (ts = Date.now()) => ts - ((ts + WAT_OFFSET_MS) % DAY_MS);

// A window whose close is not after its open runs past midnight (e.g. 18:00 to 02:00).
const isOvernight = (w) => toMinutes(w.close) <= toMinutes(w.open);

function inWindow(w, minutes) {
  const open = toMinutes(w.open);
  return isOvernight(w) ? minutes >= open : minutes >= open && minutes < toMinutes(w.close);
}

function nextOpening(tenant, now) {
  if (!tenant?.hours) return null;
  const minutes = minutesOfDay(now);
  for (let i = 0; i < 8; i += 1) {
    const ts = now + i * DAY_MS;
    const w = tenant.hours[dayKey(ts)];
    if (!w || w.closed) continue;
    if (i === 0 && minutes >= toMinutes(w.open)) continue;
    const when = i === 0 ? 'today' : i === 1 ? 'tomorrow' : DAY_LABELS[dayKey(ts)];
    return { when, at: formatClock(w.open) };
  }
  return null;
}

// Single source of truth for "can customers order right now?". The server applies the same
// function when an order is placed, so a stale page can never slip an order through.
export function openStatus(tenant, now = Date.now()) {
  if (!tenant) return { open: false, reason: 'hours', message: 'Closed now.' };
  if (tenant.status === 'suspended') {
    return { open: false, reason: 'suspended', message: `${tenant.name} is not available right now.` };
  }
  if (tenant.orderCapReached) {
    return { open: false, reason: 'cap_reached', message: `${tenant.name} is temporarily not taking online orders right now. Tap below to contact them directly.` };
  }
  if (!tenant.acceptingOrders) {
    return { open: false, reason: 'paused', message: `${tenant.name} is not taking orders right now.` };
  }
  const next = nextOpening(tenant, now);
  if (tenant.closedOn && tenant.closedOn === todayISO(now)) {
    const later = nextOpening({ ...tenant, closedOn: '' }, now + DAY_MS);
    return { open: false, reason: 'closed_today', message: `Closed for today.${later ? ` Opens ${later.when} at ${later.at}.` : ''}` };
  }

  const minutes = minutesOfDay(now);
  const today = tenant.hours?.[dayKey(now)];
  const prev = tenant.hours?.[dayKey(now - DAY_MS)];
  const openNow = (today && !today.closed && inWindow(today, minutes))
    || (prev && !prev.closed && isOvernight(prev) && minutes < toMinutes(prev.close));
  if (openNow) return { open: true };

  return { open: false, reason: 'hours', message: next ? `Closed now. Opens ${next.when} at ${next.at}.` : 'Closed now.' };
}

export function todayHoursLabel(tenant, now = Date.now()) {
  const w = tenant?.hours?.[dayKey(now)];
  if (!w || tenant?.closedOn === todayISO(now) || w.closed) return 'Closed today';
  return `Today ${formatClock(w.open)} – ${formatClock(w.close)}`;
}

export function validateSchedule(hours) {
  if (!DAYS.every((d) => hours?.[d])) return 'The weekly schedule is incomplete.';
  if (DAYS.every((d) => hours[d].closed)) return 'Open at least one day, or pause orders instead.';
  for (const d of DAYS) {
    const w = hours[d];
    if (w.closed) continue;
    if (!/^\d\d:\d\d$/.test(w.open) || !/^\d\d:\d\d$/.test(w.close)) return `Set opening and closing times for ${DAY_LABELS[d]}.`;
    if (w.open === w.close) return `${DAY_LABELS[d]}: opening and closing time cannot be the same.`;
  }
  return null;
}
