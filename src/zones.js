// Time-zone aware scheduling for cron-forge.
//
// src/cron.js matches schedules in UTC. This module answers the other
// question users actually ask — "when does 0 9 * * 1-5 fire in Tokyo?" —
// by matching the same parsed fields against wall-clock time in any IANA
// time zone. Zero dependencies: all zone maths is built on Intl.
import { parse, CronError } from './cron.js';

const dtfCache = new Map();

function formatter(timeZone) {
  if (!dtfCache.has(timeZone)) {
    let f;
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      throw new CronError(`unknown time zone "${timeZone}"`);
    }
    dtfCache.set(timeZone, f);
  }
  return dtfCache.get(timeZone);
}

function partsInZone(date, timeZone) {
  const parts = {};
  for (const p of formatter(timeZone).formatToParts(date)) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour % 24,
    minute: parts.minute,
    second: parts.second,
  };
}

// Convert a wall-clock time in `timeZone` to the matching UTC instant:
// guess, read the zoned parts back, correct the difference (handles DST).
function zonedTimeToUtc(year, month, day, hour, minute, timeZone) {
  const target = Date.UTC(year, month - 1, day, hour, minute, 0);
  let utc = target;
  for (let i = 0; i < 3; i++) {
    const p = partsInZone(new Date(utc), timeZone);
    const seen = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = target - seen;
    if (diff === 0) break;
    utc += diff;
  }
  return new Date(utc);
}

// Format an instant as ISO 8601 with the zone's UTC offset, e.g.
// "2026-11-30T09:00:00+09:00" for Asia/Tokyo.
export function formatWithOffset(date, timeZone) {
  const p = partsInZone(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const offsetMin = Math.round((asUtc - date.getTime()) / 60000);
  const sign = offsetMin < 0 ? '-' : '+';
  const abs = Math.abs(offsetMin);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${p.year}-${pad(p.month)}-${pad(p.day)}` +
    `T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

// Next runs of a cron expression as wall-clock time in `timeZone`.
// Day fields follow the same rule as src/cron.js: when both day-of-month
// and day-of-week are restricted, a day matches if EITHER matches (OR).
export function nextRunsInZone(expression, { from = new Date(), count = 5, timeZone } = {}) {
  const parsed = typeof expression === 'string' ? parse(expression) : expression;
  if (parsed.macro === '@reboot') {
    throw new CronError('@reboot runs at system startup — there are no scheduled next runs');
  }
  if (!timeZone) throw new CronError('a time zone is required (e.g. "Asia/Tokyo")');
  if (!Number.isInteger(count) || count < 1) {
    throw new CronError('count must be a positive integer');
  }
  const start = new Date(from);
  if (Number.isNaN(start.getTime())) throw new CronError(`invalid "from" date: ${from}`);
  formatter(timeZone); // validate the zone before doing any work
  const f = parsed.fields;
  const domRestricted = !f.dayOfMonth.isStar;
  const dowRestricted = !f.dayOfWeek.isStar;
  const first = partsInZone(start, timeZone);
  const results = [];
  const MAX_DAYS = 366 * 10 + 2; // mirror the ~10-year horizon of src/cron.js
  for (let offset = 0; offset < MAX_DAYS && results.length < count; offset++) {
    const dayDate = new Date(Date.UTC(first.year, first.month - 1, first.day + offset));
    const y = dayDate.getUTCFullYear();
    const mo = dayDate.getUTCMonth() + 1;
    const d = dayDate.getUTCDate();
    if (!f.month.values.includes(mo)) continue;
    const domHit = f.dayOfMonth.values.includes(d);
    const dowHit = f.dayOfWeek.values.includes(dayDate.getUTCDay());
    let dayHit;
    if (domRestricted && dowRestricted) dayHit = domHit || dowHit;
    else if (domRestricted) dayHit = domHit;
    else if (dowRestricted) dayHit = dowHit;
    else dayHit = true;
    if (!dayHit) continue;
    for (const h of f.hour.values) {
      for (const mi of f.minute.values) {
        const instant = zonedTimeToUtc(y, mo, d, h, mi, timeZone);
        if (instant.getTime() <= start.getTime()) continue;
        if (
          results.length > 0 &&
          instant.getTime() === results[results.length - 1].getTime()
        ) {
          continue; // a DST fold can map two wall times to one instant
        }
        results.push(instant);
        if (results.length >= count) break;
      }
      if (results.length >= count) break;
    }
  }
  if (results.length === 0) {
    throw new CronError('no next run found within 10 years — the expression may never match');
  }
  return results;
}
