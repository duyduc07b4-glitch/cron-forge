// CLI tests for cron-forge: run the real binary via node.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));

function run(args) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
}

test('cli: describe prints the English sentence by default', () => {
  const r = run(['describe', '30 9 * * 1-5']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /At 09:30, on Monday/);
});

test('cli: describe --lang ja and --lang vi', () => {
  const ja = run(['describe', '30 9 * * 1-5', '--lang', 'ja']);
  assert.equal(ja.status, 0, ja.stderr);
  assert.match(ja.stdout, /9時30分/);
  const vi = run(['describe', '30 9 * * 1-5', '--lang', 'vi']);
  assert.equal(vi.status, 0, vi.stderr);
  assert.match(vi.stdout, /09:30/);
});

test('cli: describe --json is machine-readable', () => {
  const r = run(['describe', '@daily', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  assert.equal(data.macro, '@daily');
  assert.equal(data.description, 'At 00:00, every day.');
});

test('cli: next lists ISO dates from --from', () => {
  const r = run(['next', '0 0 1 * *', '--from', '2026-01-31T23:00:00Z', '--count', '2']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.stdout.trim().split('\n'), ['2026-02-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z']);
});

test('cli: check reports warnings and exits 0; --strict exits 1 on danger', () => {
  const ok = run(['check', '0 9 * * *']);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /valid: 0 9 \* \* \*/);
  assert.match(ok.stdout, /no warnings/);

  const warn = run(['check', '* * * * *']);
  assert.equal(warn.status, 0, warn.stderr);
  assert.match(warn.stdout, /every-minute/);

  const strict = run(['check', '* * * * *', '--strict']);
  assert.equal(strict.status, 1);
});

test('cli: check rejects an invalid expression with exit 1', () => {
  const r = run(['check', '61 * * * *']);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /invalid: minute value 61 out of range/);
});

test('cli: bare expression prints the full report in three languages', () => {
  const r = run(['0 0 29 2 *', '--from', '2026-01-01T00:00:00Z', '--count', '1']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /EN: At 00:00, in February, on day 29\./);
  assert.match(r.stdout, /JA:/);
  assert.match(r.stdout, /VI:/);
  assert.match(r.stdout, /2028-02-29T00:00:00\.000Z/);
  assert.match(r.stdout, /leap-day-only/);
});

test('cli: -h prints usage and exits 0', () => {
  const r = run(['-h']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /cron-forge — explain cron expressions/);
  assert.match(r.stdout, /describe/);
  assert.match(r.stdout, /next/);
  assert.match(r.stdout, /check/);
});

test('cli: unknown command and bad flags exit 2', () => {
  assert.equal(run(['bogus', '0 0 * * *']).status, 2);
  assert.equal(run(['describe', '0 0 * * *', '--lang', 'fr']).status, 2);
  assert.equal(run(['describe']).status, 2);
});
