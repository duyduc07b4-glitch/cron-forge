---
name: cron-forge
description: Explain five-field cron expressions in plain English, Japanese and Vietnamese, list the next runs in UTC or any IANA time zone, and warn about dangerous or surprising schedules such as every-minute, never-runs and the day-of-month plus day-of-week OR rule. Use when writing, reviewing or debugging a crontab, a CI schedule or any cron string whose meaning or next fire time is unclear. Never use it for six-field expressions with seconds, for actually running jobs, or as a scheduler.
---

# cron-forge

`cron-forge` parses a standard five-field cron expression and answers
three questions about it — what it means in plain language, when it
fires next, and whether it is dangerous or surprising. Descriptions
come in English, Japanese and Vietnamese from the same parse, so a
schedule can be checked with teammates in any of those languages.

Requires Node.js ≥ 18. Zero dependencies, fully offline. Not on npm —
run it in place from a clone of the repository.

## When to use

- Reviewing a crontab, CI workflow schedule or systemd-style cron
  string before committing it.
- Confirming the next few fire times, including in a wall-clock time
  zone such as `Asia/Tokyo` rather than UTC.
- Checking whether a schedule is accidentally every minute, can never
  run (for example 31 April), only runs on leap day, or hits the
  classic trap where restricted day-of-month and day-of-week combine
  with OR instead of AND.

## When NOT to use

- Six-field expressions with a leading seconds field — they are
  rejected with a clear error, not silently misread.
- Executing or scheduling anything — cron-forge only explains,
  lists and warns; it never runs a job.
- Quartz, cronie or other dialect-specific extensions beyond the
  documented syntax (lists, ranges, steps, month and weekday names,
  and the `@yearly` / `@monthly` / `@weekly` / `@daily` / `@midnight`
  / `@hourly` / `@reboot` macros).

## Commands

Run from the repository clone:

```bash
node src/cli.js "30 9 * * 1-5"                                  # full report — descriptions in 3 languages, next runs, warnings
node src/cli.js describe "0 0 1 * *" --lang ja                  # one description, one language (en, ja or vi)
node src/cli.js describe "*/15 * * * *" --lang vi
node src/cli.js describe "@daily" --json                        # machine-readable output
node src/cli.js next "0 9 * * *" --count 3 --from 2026-01-01T00:00:00Z
node src/cli.js next "0 0 29 2 *" --from 2026-01-01T00:00:00Z    # leap-day schedule
node src/cli.js next "0 9 * * 1-5" --tz Asia/Tokyo              # next runs as wall-clock time in that zone
node src/cli.js "30 9 * * 1-5" --tz Asia/Tokyo                  # full report with zoned next runs
node src/cli.js check "* * * * *"                               # validate and list warnings
node src/cli.js check "* * * * *" --strict                      # also exit 1 on a danger-level warning
node src/cli.js -h                                              # help
```

Every command accepts `--json`. The full report also accepts
`--lang`, `--count`, `--from` and `--tz`; `next` defaults to 5 runs
from now in UTC.

Exit codes depend on the command, verified below. `check` on an
invalid expression exits `1` and prints `invalid:` plus the reason,
while `check --strict` exits `1` when a danger-level warning exists
(a plain `check` of a valid but dangerous expression exits `0`).
The report, `describe` and `next` commands exit `2` on an invalid
expression or a bad option (for example an unknown `--lang` or time
zone), with the reason on stderr. Successful runs exit `0`.

## Warnings

| Code | Level | Meaning |
| --- | --- | --- |
| `every-minute` | danger | `* * * * *` — runs 1,440 times a day |
| `very-frequent` | warning | more often than every 15 minutes on average |
| `dom-dow-or` | warning | day-of-month and day-of-week both restricted — cron fires when either matches, not both |
| `never-runs` | danger | the day does not exist in any listed month, such as 31 April |
| `skips-months` | warning | the day does not exist in some listed months |
| `leap-day-only` | info | 29 February only — runs in leap years only |
| `step-one` | info | `*/1` is the same as `*` |
| `sunday-seven` | info | `7` means Sunday, the same as `0` |

## Verified behavior (smoke-tested 30/11/2026, fictional data)

- The full report for `30 9 * * 1-5` printed the English, Japanese
  and Vietnamese descriptions and the next UTC runs starting
  2026-11-30T09:30:00.000Z, exiting 0.
- `describe "0 0 1 * *" --lang ja` and `describe "*/15 * * * *"
  --lang vi` printed the single-language descriptions, and
  `describe "@daily" --json` printed the parsed macro with its
  English description.
- `next "0 0 29 2 *" --from 2026-01-01T00:00:00Z` returned
  2028-02-29 and 2032-02-29 — leap years handled — and `next` with
  `--tz Asia/Tokyo` returned weekday 09:00 wall-clock times with a
  `+09:00` offset, skipping the weekend.
- `check "* * * * *"` reported the `every-minute` danger and exited
  0; the same check with `--strict` exited 1. `check "99 * * * *"`
  exited 1 as invalid, a six-field expression was rejected as
  unsupported, and a bad `--lang` value exited 2.
- `@reboot` reported that it runs once at system startup with no
  scheduled next runs.

## Library use

```js
import { parse, describe, nextRuns, getWarnings, explain } from './src/cron.js';
import { nextRunsInZone, formatWithOffset } from './src/zones.js';

describe('0 0 1 * *', 'en');   // 'At 00:00, on day 1 of every month.'
nextRuns('0 0 29 2 *', { from: new Date('2026-01-01'), count: 2 });
// [2028-02-29T00:00:00.000Z, 2032-02-29T00:00:00.000Z]
getWarnings('* * * * *');      // [{ level: 'danger', code: 'every-minute', ... }]
nextRunsInZone('0 9 * * 1-5', { timeZone: 'Asia/Tokyo', count: 2 });
```

Time zones live in the separate `zones` entry point so the core
stays UTC-only. With a zone, the same fields are matched against
wall-clock time in that zone, and DST transitions keep the local
time — a 09:00 schedule still fires at 09:00 after the jump.

## Limitations

Honest list:

- Five fields only — `minute hour day-of-month month day-of-week`.
  No seconds field and no dialect extensions.
- The UTC core scans minute by minute, so very rare schedules such
  as leap-day-only can take a few seconds to resolve; the time zone
  module scans by day and is fast.
- Day-of-month and day-of-week follow the standard cron OR rule
  when both are restricted; the `dom-dow-or` warning flags it, but
  the tool does not change the meaning.
