# cron-forge

Explain cron expressions in plain language — English, Japanese and
Vietnamese — list the next runs, and warn about dangerous schedules.
Zero dependencies, Node.js only.

## Install

```sh
npm install cron-forge
```

Requires Node.js ≥ 18.

## CLI

```sh
# Full report: description in 3 languages + next runs + warnings
cron-forge "30 9 * * 1-5"

# Just the description, in one language
cron-forge describe "0 0 1 * *" --lang ja
cron-forge describe "*/15 * * * *" --lang vi

# Next runs (UTC)
cron-forge next "0 9 * * *" --count 3
cron-forge next "0 0 29 2 *" --from 2026-01-01T00:00:00Z

# Next runs as wall-clock time in another time zone (any IANA zone)
cron-forge next "0 9 * * 1-5" --tz Asia/Tokyo
cron-forge "30 9 * * 1-5" --tz Asia/Tokyo

# Validate and warn (exit 1 on invalid input; --strict also exits 1 on danger)
cron-forge check "* * * * *"
cron-forge check "* * * * *" --strict

# Every command accepts --json for machine-readable output
cron-forge describe "@daily" --json
```

Example output:

```
$ cron-forge "30 9 * * 1-5"
Expression: 30 9 * * 1-5
EN: At 09:30, on Monday, Tuesday, Wednesday, Thursday and Friday.
JA: 毎週月曜日と火曜日と水曜日と木曜日と金曜日の9時30分に実行されます。
VI: Lúc 09:30 vào thứ Hai, thứ Ba, thứ Tư, thứ Năm và thứ Sáu.
Next runs (UTC):
  2026-11-30T09:30:00.000Z
  2026-12-01T09:30:00.000Z
  ...
```

## Library

```js
import { parse, describe, nextRuns, getWarnings, explain } from 'cron-forge';

parse('30 9 * * 1-5');
// { expression: '30 9 * * 1-5', macro: null, fields: { minute: {...}, ... } }

describe('0 0 1 * *', 'en'); // 'At 00:00, on day 1 of every month.'
describe('0 0 1 * *', 'ja'); // '毎月1日の0時0分に実行されます。'
describe('0 0 1 * *', 'vi'); // 'Lúc 00:00 vào ngày 1 hàng tháng.'

nextRuns('0 0 29 2 *', { from: new Date('2026-01-01'), count: 2 });
// [2028-02-29T00:00:00.000Z, 2032-02-29T00:00:00.000Z] — leap years handled

getWarnings('* * * * *');
// [{ level: 'danger', code: 'every-minute', message: 'Runs every minute ...' }]

explain('30 9 * * 1-5', { lang: 'all', count: 3 });
// { expression, macro, description: { en, ja, vi }, warnings, nextRuns: [...] }
```

Time zones live in a separate entry point, so the core stays UTC-only:

```js
import { nextRunsInZone, formatWithOffset } from 'cron-forge/zones';

nextRunsInZone('0 9 * * 1-5', { timeZone: 'Asia/Tokyo', count: 2 });
// [Date, Date] — the next two weekday 09:00 wall-clock times in Tokyo

formatWithOffset(new Date('2026-11-30T00:00:00Z'), 'Asia/Tokyo');
// '2026-11-30T09:00:00+09:00'
```

### Supported syntax

- Five fields: `minute hour day-of-month month day-of-week`
- Lists (`1,15`), ranges (`1-5`), steps (`*/15`, `5/15`, `1-30/2`)
- Names: `jan`–`dec`, `sun`–`sat` (case-insensitive); `7` means Sunday, like `0`
- Macros: `@yearly` / `@annually`, `@monthly`, `@weekly`, `@daily` /
  `@midnight`, `@hourly`, `@reboot` (runs at startup; no next runs)

### Semantics

- When both day-of-month and day-of-week are restricted, cron runs when
  **either** matches (the classic OR rule) — `getWarnings` flags this.
- All times are UTC; `nextRuns` returns `Date` objects strictly after `from`.
- With `--tz <zone>` (or `nextRunsInZone`), the same fields are matched
  against wall-clock time in that IANA zone instead; DST transitions keep
  the local time (a 09:00 schedule still fires at 09:00 after the jump).

### Warnings

| code | level | meaning |
| --- | --- | --- |
| `every-minute` | danger | `* * * * *` — runs 1,440 times a day |
| `very-frequent` | warning | more often than every 15 minutes on average |
| `dom-dow-or` | warning | day-of-month + day-of-week both restricted (OR, not AND) |
| `never-runs` | danger | the day does not exist in any listed month (e.g. 31 April) |
| `skips-months` | warning | the day does not exist in some listed months |
| `leap-day-only` | info | 29 February only — runs in leap years only |
| `step-one` | info | `*/1` is the same as `*` |
| `sunday-seven` | info | `7` means Sunday, same as `0` |

## Development

```sh
npm test   # node:test, 40 tests
```

## Limitations

- Five-field expressions only. Six-field expressions (with a seconds field)
  are rejected with a clear error instead of being silently misread.
- The UTC core scans minute by minute, so very rare schedules (for example
  leap-day-only) can take a few seconds to resolve; the timezone module
  scans by day and is fast.
- Day-of-month/day-of-week combination follows the standard cron OR rule;
  the `dom-dow-or` warning flags expressions where this surprises people.

## License

MIT — Copyright (c) 2026 Nguyen Duy Duc
