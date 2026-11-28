// Tests for cron-forge library: parse, describe (EN/JA/VI), nextRuns, warnings.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parse, describe, nextRuns, getWarnings, explain, isLeapYear, daysInMonth, CronError,
} from '../src/cron.js';

// ---------------------------------------------------------------- parse
test('parse: five plain fields', () => {
  const p = parse('30 9 * * 1-5');
  assert.equal(p.macro, null);
  assert.deepEqual(p.fields.minute.values, [30]);
  assert.deepEqual(p.fields.hour.values, [9]);
  assert.equal(p.fields.dayOfMonth.isStar, true);
  assert.deepEqual(p.fields.dayOfWeek.values, [1, 2, 3, 4, 5]);
});

test('parse: lists, ranges and steps', () => {
  const p = parse('0,30 9-17/2 * * *');
  assert.deepEqual(p.fields.minute.values, [0, 30]);
  assert.deepEqual(p.fields.hour.values, [9, 11, 13, 15, 17]);
  assert.equal(p.fields.hour.step, 2);
});

test('parse: step from star and from a start value', () => {
  assert.deepEqual(parse('*/15 * * * *').fields.minute.values, [0, 15, 30, 45]);
  assert.deepEqual(parse('5/15 * * * *').fields.minute.values, [5, 20, 35, 50]);
});

test('parse: month and weekday names (case-insensitive)', () => {
  const p = parse('0 0 1 JAN MON');
  assert.deepEqual(p.fields.month.values, [1]);
  assert.deepEqual(p.fields.dayOfWeek.values, [1]);
  assert.deepEqual(parse('0 0 * * Sun').fields.dayOfWeek.values, [0]);
});

test('parse: 7 means Sunday, normalised to 0', () => {
  assert.deepEqual(parse('0 0 * * 7').fields.dayOfWeek.values, [0]);
  assert.deepEqual(parse('0 0 * * 0,7').fields.dayOfWeek.values, [0]);
});

test('parse: macros expand to their schedule', () => {
  assert.equal(parse('@daily').macro, '@daily');
  assert.deepEqual(parse('@daily').fields.hour.values, [0]);
  assert.deepEqual(parse('@hourly').fields.minute.values, [0]);
  assert.equal(parse('@hourly').fields.hour.isStar, true);
  assert.equal(parse('@weekly').fields.dayOfWeek.values[0], 0);
  assert.equal(parse('@monthly').fields.dayOfMonth.values[0], 1);
  assert.equal(parse('@yearly').fields.month.values[0], 1);
  assert.equal(parse('@reboot').macro, '@reboot');
  assert.equal(parse('@reboot').fields, null);
});

test('parse: rejects bad expressions', () => {
  const bad = [
    '', '   ', '0 0 * *', // too few fields
    '0 0 * * * *', // seconds field not supported
    '61 * * * *', '0 25 * * *', '0 0 0 * *', '0 0 32 * *', '0 0 * 13 *', '0 0 * * 8',
    '0 0 * * foo', '0 0 * * *x', '@nonsense',
    '10-5 * * * *', // reversed range
    '*/0 * * * *', // zero step
    '0 0 * * 1-', // dangling range
  ];
  for (const expr of bad) {
    assert.throws(() => parse(expr), CronError, expr);
  }
});

// ---------------------------------------------------------------- describe
test('describe: weekday schedule in all three languages', () => {
  const p = parse('30 9 * * 1-5');
  assert.equal(describe(p, 'en'), 'At 09:30, on Monday, Tuesday, Wednesday, Thursday and Friday.');
  assert.equal(describe(p, 'ja'), '毎週月曜日と火曜日と水曜日と木曜日と金曜日の9時30分に実行されます。');
  assert.equal(describe(p, 'vi'), 'Lúc 09:30 vào thứ Hai, thứ Ba, thứ Tư, thứ Năm và thứ Sáu.');
});

test('describe: monthly and yearly schedules', () => {
  assert.equal(describe('0 0 15 * *', 'en'), 'At 00:00, on day 15 of every month.');
  assert.equal(describe('0 0 15 * *', 'ja'), '毎月15日の0時0分に実行されます。');
  assert.equal(describe('0 0 15 * *', 'vi'), 'Lúc 00:00 vào ngày 15 hàng tháng.');
  assert.equal(describe('0 0 1 1 *', 'en'), 'At 00:00, in January, on day 1.');
  assert.equal(describe('0 0 1 1 *', 'vi'), 'Lúc 00:00 vào tháng 1 ngày 1.');
});

test('describe: every-minute and step schedules', () => {
  assert.equal(describe('* * * * *', 'en'), 'Every minute, every day.');
  assert.equal(describe('*/15 * * * *', 'en'), 'Every 15 minutes, every day.');
  assert.equal(describe('*/15 * * * *', 'ja'), '毎日15分ごとに実行されます。');
  assert.equal(describe('*/15 * * * *', 'vi'), 'Mỗi 15 phút hàng ngày.');
  assert.equal(describe('0 * * * *', 'en'), 'At minute 0 of every hour, every day.');
});

test('describe: macros, including @reboot', () => {
  assert.equal(describe('@daily', 'en'), 'At 00:00, every day.');
  assert.equal(describe('@hourly', 'en'), 'At minute 0 of every hour, every day.');
  assert.equal(describe('@reboot', 'en'), 'Runs once when the system starts up (not on a schedule).');
  assert.equal(describe('@reboot', 'ja'), 'システム起動時に1回だけ実行されます（スケジュール実行ではありません）。');
  assert.equal(describe('@reboot', 'vi'), 'Chạy một lần khi hệ thống khởi động (không theo lịch cố định).');
  assert.throws(() => describe('0 0 * * *', 'fr'), CronError);
});

// ---------------------------------------------------------------- nextRuns
test('nextRuns: basic daily schedule', () => {
  const runs = nextRuns('0 9 * * *', { from: new Date('2026-11-28T10:00:00Z'), count: 3 });
  assert.deepEqual(runs.map((d) => d.toISOString()), [
    '2026-11-29T09:00:00.000Z',
    '2026-11-30T09:00:00.000Z',
    '2026-12-01T09:00:00.000Z',
  ]);
});

test('nextRuns: strictly after "from", even on an exact match', () => {
  const runs = nextRuns('0 9 * * *', { from: new Date('2026-11-28T09:00:00Z'), count: 1 });
  assert.equal(runs[0].toISOString(), '2026-11-29T09:00:00.000Z');
});

test('nextRuns: crosses a month boundary', () => {
  const runs = nextRuns('0 0 1 * *', { from: new Date('2026-01-31T23:00:00Z'), count: 2 });
  assert.deepEqual(runs.map((d) => d.toISOString()), ['2026-02-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z']);
});

test('nextRuns: crosses a year boundary', () => {
  const runs = nextRuns('0 0 1 1 *', { from: new Date('2026-12-31T23:59:00Z'), count: 1 });
  assert.equal(runs[0].toISOString(), '2027-01-01T00:00:00.000Z');
});

test('nextRuns: leap day only in leap years', () => {
  assert.equal(isLeapYear(2028), true);
  assert.equal(isLeapYear(2027), false);
  assert.equal(isLeapYear(2100), false);
  assert.equal(isLeapYear(2000), true);
  assert.equal(daysInMonth(2027, 2), 28);
  assert.equal(daysInMonth(2028, 2), 29);
  const runs = nextRuns('0 0 29 2 *', { from: new Date('2026-01-01T00:00:00Z'), count: 2 });
  assert.deepEqual(runs.map((d) => d.toISOString()), ['2028-02-29T00:00:00.000Z', '2032-02-29T00:00:00.000Z']);
});

test('nextRuns: day-of-month OR day-of-week when both are restricted', () => {
  // 2026-01-01 is a Thursday and day 1; next Monday is 2026-01-05.
  const runs = nextRuns('0 0 1 * 1', { from: new Date('2025-12-31T12:00:00Z'), count: 3 });
  assert.deepEqual(runs.map((d) => d.toISOString()), [
    '2026-01-01T00:00:00.000Z',
    '2026-01-05T00:00:00.000Z',
    '2026-01-12T00:00:00.000Z',
  ]);
});

test('nextRuns: @reboot has no next runs', () => {
  assert.throws(() => nextRuns('@reboot'), CronError);
  assert.throws(() => nextRuns('0 0 31 2 *'), CronError); // 31 February never happens
});

// ---------------------------------------------------------------- warnings
test('warnings: every-minute is danger', () => {
  const w = getWarnings('* * * * *');
  assert.equal(w.length, 1);
  assert.equal(w[0].level, 'danger');
  assert.equal(w[0].code, 'every-minute');
});

test('warnings: frequent schedules, DOM/DOW confusion, leap day', () => {
  const frequent = getWarnings('*/10 * * * *');
  assert.ok(frequent.some((w) => w.code === 'very-frequent' && w.level === 'warning'));
  assert.ok(getWarnings('0 9 * * *').length === 0, 'plain daily job has no warnings');

  const both = getWarnings('0 0 1 * 1');
  assert.ok(both.some((w) => w.code === 'dom-dow-or'));

  const leap = getWarnings('0 0 29 2 *');
  assert.ok(leap.some((w) => w.code === 'leap-day-only'));
});

test('warnings: impossible and skipped days', () => {
  const never = getWarnings('0 0 31 4 *');
  assert.ok(never.some((w) => w.code === 'never-runs' && w.level === 'danger'));

  const skips = getWarnings('0 0 31 1,4 *');
  assert.ok(skips.some((w) => w.code === 'skips-months' && w.level === 'warning'));
  assert.ok(!skips.some((w) => w.code === 'never-runs'));
});

test('warnings: cosmetic notes and localisation', () => {
  const step = getWarnings('*/1 * * * *');
  assert.ok(step.some((w) => w.code === 'step-one' && w.level === 'info'));
  const sunday = getWarnings('0 0 * * 7');
  assert.ok(sunday.some((w) => w.code === 'sunday-seven'));

  const ja = getWarnings('* * * * *', 'ja');
  assert.match(ja[0].message, /毎分/);
  const vi = getWarnings('* * * * *', 'vi');
  assert.match(vi[0].message, /mỗi phút/);
});

// ---------------------------------------------------------------- explain
test('explain: bundles description, warnings and next runs', () => {
  const e = explain('30 9 * * 1-5', { lang: 'all', from: new Date('2026-11-28T10:00:00Z'), count: 2 });
  assert.equal(e.expression, '30 9 * * 1-5');
  assert.equal(e.description.en, 'At 09:30, on Monday, Tuesday, Wednesday, Thursday and Friday.');
  assert.match(e.description.ja, /9時30分/);
  assert.match(e.description.vi, /09:30/);
  assert.deepEqual(e.nextRuns, ['2026-11-30T09:30:00.000Z', '2026-12-01T09:30:00.000Z']);
  assert.deepEqual(e.warnings, []);
});
