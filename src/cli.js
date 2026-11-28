#!/usr/bin/env node
// cron-forge CLI — parse, explain and schedule cron expressions.
import { parse, describe, nextRuns, getWarnings, explain, CronError } from './cron.js';
import { nextRunsInZone, formatWithOffset } from './zones.js';

const USAGE = `cron-forge — explain cron expressions in English, Japanese and Vietnamese

Usage:
  cron-forge "<expr>"                          full report: description + next runs + warnings
  cron-forge describe "<expr>" [--lang en|ja|vi] [--json]
  cron-forge next "<expr>" [--count N] [--from ISO-date] [--tz IANA-zone] [--json]
  cron-forge check "<expr>" [--lang en|ja|vi] [--strict] [--json]

Examples:
  cron-forge "30 9 * * 1-5"
  cron-forge describe "0 0 1 * *" --lang ja
  cron-forge next "*/15 * * * *" --count 3
  cron-forge next "0 9 * * 1-5" --tz Asia/Tokyo
  cron-forge check "* * * * *" --strict

Options:
  --lang en|ja|vi   description language (default: en)
  --count N         how many next runs to list (default: 5)
  --from ISO-date   start searching from this date (default: now, UTC)
  --tz IANA-zone    list next runs as wall-clock time in this zone, e.g. Asia/Tokyo (default: UTC)
  --strict          check exits 1 when a danger-level warning is found
  --json            machine-readable output
  -h                show this help`;

function fail(message) {
  console.error(`error: ${message}`);
  console.error('Run `cron-forge -h` for usage.');
  process.exit(2);
}

function flagValue(argv, name, fallback) {
  const i = argv.indexOf(name);
  if (i === -1) return fallback;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith('--')) fail(`${name} needs a value`);
  return v;
}

function parseArgs(argv) {
  const flags = {
    json: argv.includes('--json'),
    strict: argv.includes('--strict'),
    lang: flagValue(argv, '--lang', 'en'),
    count: Number(flagValue(argv, '--count', '5')),
    from: flagValue(argv, '--from', null),
    tz: flagValue(argv, '--tz', null),
  };
  if (!['en', 'ja', 'vi'].includes(flags.lang)) fail(`--lang must be en, ja or vi (got "${flags.lang}")`);
  if (!Number.isInteger(flags.count) || flags.count < 1) fail('--count must be a positive integer');
  const args = argv.filter((a) => !a.startsWith('--') && a !== flags.lang && a !== String(flags.count) && a !== flags.from && a !== flags.tz);
  return { flags, args };
}

function printWarnings(warnings) {
  for (const w of warnings) console.log(`  [${w.level}] ${w.code}: ${w.message}`);
}

function cmdDescribe(expr, flags) {
  const parsed = parse(expr);
  const text = describe(parsed, flags.lang);
  if (flags.json) {
    console.log(JSON.stringify({ expression: parsed.expression, macro: parsed.macro, lang: flags.lang, description: text }, null, 2));
  } else {
    console.log(text);
  }
}

function cmdNext(expr, flags) {
  const from = flags.from ? new Date(flags.from) : new Date();
  if (flags.tz) {
    const runs = nextRunsInZone(expr, { from, count: flags.count, timeZone: flags.tz });
    const formatted = runs.map((d) => formatWithOffset(d, flags.tz));
    if (flags.json) {
      console.log(JSON.stringify({ expression: expr, timeZone: flags.tz, nextRuns: formatted }, null, 2));
    } else {
      for (const r of formatted) console.log(r);
    }
    return;
  }
  const runs = nextRuns(expr, { from, count: flags.count });
  if (flags.json) {
    console.log(JSON.stringify({ expression: expr, nextRuns: runs.map((d) => d.toISOString()) }, null, 2));
  } else {
    for (const d of runs) console.log(d.toISOString());
  }
}

function cmdCheck(expr, flags) {
  let parsed;
  try {
    parsed = parse(expr);
  } catch (err) {
    if (err instanceof CronError) {
      if (flags.json) {
        console.log(JSON.stringify({ expression: expr, valid: false, error: err.message }, null, 2));
      } else {
        console.log(`invalid: ${err.message}`);
      }
      process.exit(1);
    }
    throw err;
  }
  const warnings = getWarnings(parsed, flags.lang);
  if (flags.json) {
    console.log(JSON.stringify({ expression: parsed.expression, macro: parsed.macro, valid: true, warnings }, null, 2));
  } else {
    console.log(`valid: ${parsed.expression}`);
    if (warnings.length === 0) {
      console.log('no warnings');
    } else {
      console.log('warnings:');
      printWarnings(warnings);
    }
  }
  if (flags.strict && warnings.some((w) => w.level === 'danger')) process.exit(1);
}

function cmdReport(expr, flags) {
  const result = explain(expr, { lang: flags.lang, from: flags.from ? new Date(flags.from) : new Date(), count: flags.count });
  if (flags.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`Expression: ${result.expression}${result.macro ? ` (${result.macro})` : ''}`);
  console.log(`EN: ${result.descriptions.en}`);
  console.log(`JA: ${result.descriptions.ja}`);
  console.log(`VI: ${result.descriptions.vi}`);
  if (result.nextRuns.length > 0 && flags.tz) {
    const runs = nextRunsInZone(expr, {
      from: flags.from ? new Date(flags.from) : new Date(),
      count: flags.count,
      timeZone: flags.tz,
    });
    console.log(`Next runs (${flags.tz}):`);
    for (const d of runs) console.log(`  ${formatWithOffset(d, flags.tz)}`);
  } else if (result.nextRuns.length > 0) {
    console.log('Next runs (UTC):');
    for (const r of result.nextRuns) console.log(`  ${r}`);
  } else {
    console.log('Next runs: none (@reboot runs at system startup)');
  }
  if (result.warnings.length > 0) {
    console.log('Warnings:');
    printWarnings(result.warnings);
  }
}

function main(argv) {
  const { flags, args } = parseArgs(argv);
  const [cmd, ...rest] = args;
  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log(USAGE);
    return;
  }
  try {
    switch (cmd) {
      case 'describe':
        if (rest.length !== 1) fail('describe needs exactly one expression');
        cmdDescribe(rest[0], flags);
        return;
      case 'next':
        if (rest.length !== 1) fail('next needs exactly one expression');
        cmdNext(rest[0], flags);
        return;
      case 'check':
        if (rest.length !== 1) fail('check needs exactly one expression');
        cmdCheck(rest[0], flags);
        return;
      default: {
        // Bare expression: full report. Join in case the shell split it.
        const expr = [cmd, ...rest].join(' ');
        cmdReport(expr, flags);
      }
    }
  } catch (err) {
    if (err instanceof CronError) fail(err.message);
    throw err;
  }
}

main(process.argv.slice(2));
