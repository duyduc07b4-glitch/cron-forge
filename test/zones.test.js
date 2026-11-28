import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextRuns } from '../src/cron.js';
import { nextRunsInZone, formatWithOffset } from '../src/zones.js';

const zoned = (expr, opts) =>
  nextRunsInZone(expr, opts).map((d) => formatWithOffset(d, opts.timeZone));

test('zone: daily 09:00 in Asia/Tokyo (from exactly a run instant)', () => {
  // 2026-11-28T00:00:00Z is exactly 09:00 JST, so the next run is tomorrow.
  const runs = zoned('0 9 * * *', {
    from: new Date('2026-11-28T00:00:00Z'),
    count: 2,
    timeZone: 'Asia/Tokyo',
  });
  assert.deepEqual(runs, ['2026-11-29T09:00:00+09:00', '2026-11-30T09:00:00+09:00']);
});

test('zone: weekday 09:30 in Asia/Tokyo skips the weekend', () => {
  const runs = zoned('30 9 * * 1-5', {
    from: new Date('2026-11-27T00:00:00Z'), // Friday 09:00 JST
    count: 2,
    timeZone: 'Asia/Tokyo',
  });
  assert.deepEqual(runs, ['2026-11-27T09:30:00+09:00', '2026-11-30T09:30:00+09:00']);
});

test('zone: UTC zone agrees with the UTC core', () => {
  const opts = { from: new Date('2026-11-27T10:00:00Z'), count: 3 };
  const a = nextRunsInZone('0 9 * * 1-5', { ...opts, timeZone: 'UTC' }).map((d) =>
    d.toISOString(),
  );
  const b = nextRuns('0 9 * * 1-5', opts).map((d) => d.toISOString());
  assert.deepEqual(a, b);
});

test('zone: wall-clock time survives the US spring-forward jump', () => {
  // DST starts 2027-03-14 in America/New_York: offset flips -05:00 -> -04:00
  // but a 09:00 schedule must keep firing at 09:00 local.
  const runs = zoned('0 9 * * *', {
    from: new Date('2027-03-13T00:00:00Z'),
    count: 3,
    timeZone: 'America/New_York',
  });
  assert.deepEqual(runs, [
    '2027-03-13T09:00:00-05:00',
    '2027-03-14T09:00:00-04:00',
    '2027-03-15T09:00:00-04:00',
  ]);
});

test('zone: leap day in Asia/Tokyo', () => {
  const runs = zoned('0 0 29 2 *', {
    from: new Date('2027-06-01T00:00:00Z'),
    count: 1,
    timeZone: 'Asia/Tokyo',
  });
  assert.deepEqual(runs, ['2028-02-29T00:00:00+09:00']);
});

test('zone: February 31 never matches, in any zone', () => {
  assert.throws(
    () =>
      nextRunsInZone('0 0 31 2 *', {
        from: new Date('2026-01-01T00:00:00Z'),
        count: 1,
        timeZone: 'Asia/Tokyo',
      }),
    /never match/,
  );
});

test('zone: unknown zone and @reboot are clear errors', () => {
  assert.throws(
    () => nextRunsInZone('0 9 * * *', { timeZone: 'Mars/Olympus' }),
    /unknown time zone "Mars\/Olympus"/,
  );
  assert.throws(() => nextRunsInZone('@reboot', { timeZone: 'UTC' }), /system startup/);
});

test('formatWithOffset renders negative offsets', () => {
  assert.equal(
    formatWithOffset(new Date('2026-11-28T14:00:00Z'), 'America/New_York'),
    '2026-11-28T09:00:00-05:00',
  );
});
