// cron-forge — parse, explain (EN/JA/VI) and schedule cron expressions.
// Zero dependencies. All times are UTC.
export class CronError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CronError';
  }
}

export const MACROS = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
  '@reboot': null, // runs at system startup; no schedule to compute
};

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

const FIELDS = [
  { key: 'minute', min: 0, max: 59, names: null },
  { key: 'hour', min: 0, max: 23, names: null },
  { key: 'dayOfMonth', min: 1, max: 31, names: null },
  { key: 'month', min: 1, max: 12, names: MONTH_NAMES },
  { key: 'dayOfWeek', min: 0, max: 7, names: DAY_NAMES },
];

export function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function daysInMonth(year, month) {
  // month: 1-12
  return [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

function parseValue(token, field) {
  const lower = token.toLowerCase();
  if (field.names) {
    const idx = field.names.findIndex((n) => n === lower || n.startsWith(lower));
    if (idx !== -1) return idx + (field.key === 'month' ? 1 : 0);
  }
  if (!/^\d+$/.test(token)) throw new CronError(`invalid value "${token}" in ${field.key} field`);
  const n = Number(token);
  if (n < field.min || n > field.max) {
    throw new CronError(`${field.key} value ${n} out of range ${field.min}-${field.max}`);
  }
  return n;
}

// Parse one field into { values: number[], isStar: boolean, raw: string, step: number|null }
function parseField(raw, field) {
  const text = raw.trim().toLowerCase();
  if (text === '') throw new CronError(`empty ${field.key} field`);
  const values = new Set();
  let step = null;
  let isStar = false;

  for (const part of text.split(',')) {
    if (part === '') throw new CronError(`empty list item in ${field.key} field`);
    let base = part;
    let stepPart = null;
    const slash = part.indexOf('/');
    if (slash !== -1) {
      base = part.slice(0, slash);
      stepPart = part.slice(slash + 1);
      if (base === '') throw new CronError(`missing range before "/" in ${field.key} field`);
      if (!/^\d+$/.test(stepPart) || Number(stepPart) < 1) {
        throw new CronError(`invalid step "${stepPart}" in ${field.key} field (must be a positive integer)`);
      }
      step = Number(stepPart);
    }
    let start;
    let end;
    if (base === '*') {
      isStar = true;
      start = field.min;
      end = field.max;
    } else if (base.includes('-')) {
      const [a, b] = base.split('-');
      if (b === undefined || b === '' || a === '') throw new CronError(`invalid range "${base}" in ${field.key} field`);
      start = parseValue(a, field);
      end = parseValue(b, field);
      if (start > end) throw new CronError(`range ${base} is reversed in ${field.key} field`);
    } else {
      start = parseValue(base, field);
      end = stepPart === null ? start : field.max;
    }
    const s = stepPart === null ? 1 : Number(stepPart);
    for (let v = start; v <= end; v += s) values.add(v);
  }

  // Day-of-week 7 is Sunday, same as 0 — normalise.
  if (field.key === 'dayOfWeek' && values.has(7)) {
    values.delete(7);
    values.add(0);
  }
  return { values: [...values].sort((a, b) => a - b), isStar: isStar && step === null, raw, step };
}

export function parse(expression) {
  if (typeof expression !== 'string' || expression.trim() === '') {
    throw new CronError('empty cron expression');
  }
  const text = expression.trim().replace(/\s+/g, ' ');
  const lower = text.toLowerCase();
  if (lower.startsWith('@')) {
    if (!(lower in MACROS)) throw new CronError(`unknown macro "${text}"`);
    if (lower === '@reboot') {
      return { expression: text, macro: '@reboot', fields: null };
    }
    const parsed = parse(MACROS[lower]);
    return { ...parsed, expression: text, macro: lower };
  }
  const parts = text.split(' ');
  if (parts.length < 5) throw new CronError(`expected 5 fields, got ${parts.length} in "${text}"`);
  if (parts.length > 5) throw new CronError(`expected 5 fields, got ${parts.length} in "${text}" (seconds field is not supported)`);
  const fields = {};
  FIELDS.forEach((f, i) => {
    fields[f.key] = parseField(parts[i], f);
  });
  return { expression: text, macro: null, fields };
}

// ---------------------------------------------------------------------------
// Matching / next runs
// ---------------------------------------------------------------------------

function matches(date, parsed) {
  const f = parsed.fields;
  if (date.getUTCMinutes() !== undefined && !f.minute.values.includes(date.getUTCMinutes())) return false;
  if (!f.hour.values.includes(date.getUTCHours())) return false;
  if (!f.month.values.includes(date.getUTCMonth() + 1)) return false;
  const domRestricted = !f.dayOfMonth.isStar;
  const dowRestricted = !f.dayOfWeek.isStar;
  const domMatch = f.dayOfMonth.values.includes(date.getUTCDate());
  const dowMatch = f.dayOfWeek.values.includes(date.getUTCDay());
  if (domRestricted && dowRestricted) return domMatch || dowMatch; // classic cron OR rule
  if (domRestricted) return domMatch;
  if (dowRestricted) return dowMatch;
  return true;
}

const MAX_MINUTES_SCAN = 5_260_000; // ~10 years

export function nextRuns(expression, { from = new Date(), count = 5 } = {}) {
  const parsed = typeof expression === 'string' ? parse(expression) : expression;
  if (parsed.macro === '@reboot') {
    throw new CronError('@reboot runs at system startup — there are no scheduled next runs');
  }
  if (!Number.isInteger(count) || count < 1) throw new CronError('count must be a positive integer');
  const start = new Date(from);
  if (Number.isNaN(start.getTime())) throw new CronError(`invalid "from" date: ${from}`);
  const cursor = new Date(start);
  cursor.setUTCSeconds(0, 0);
  if (cursor <= start) cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);
  const out = [];
  let scanned = 0;
  while (out.length < count) {
    if (scanned++ > MAX_MINUTES_SCAN) {
      throw new CronError('no next run found within 10 years — the expression may never match');
    }
    if (matches(cursor, parsed)) out.push(new Date(cursor));
    cursor.setUTCMinutes(cursor.getUTCMinutes() + 1);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Human-readable descriptions (EN / JA / VI)
// ---------------------------------------------------------------------------

const MONTHS = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ja: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'],
  vi: ['tháng 1', 'tháng 2', 'tháng 3', 'tháng 4', 'tháng 5', 'tháng 6', 'tháng 7', 'tháng 8', 'tháng 9', 'tháng 10', 'tháng 11', 'tháng 12'],
};
const WEEKDAYS = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  ja: ['日曜日', '月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日'],
  vi: ['Chủ nhật', 'thứ Hai', 'thứ Ba', 'thứ Tư', 'thứ Năm', 'thứ Sáu', 'thứ Bảy'],
};

function joinList(items, lang) {
  if (items.length === 1) return items[0];
  if (lang === 'ja') return items.join('と');
  if (lang === 'vi') return items.slice(0, -1).join(', ') + ' và ' + items[items.length - 1];
  return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

function fieldKind(field) {
  if (field.isStar) return 'star';
  if (field.step !== null) {
    const raw = field.raw;
    if (raw.startsWith('*/')) return 'step';
    if (/^\d+\//.test(raw)) return 'start-step';
    return 'range-step';
  }
  if (field.values.length === 1) return 'single';
  if (/^\d+-\d+$/.test(field.raw)) return 'range';
  return 'list';
}

// Time-of-day phrase per language.
function timePhrase(f, lang) {
  const m = f.minute;
  const h = f.hour;
  const mk = fieldKind(m);
  const hk = fieldKind(h);
  const pad = (n) => String(n).padStart(2, '0');

  if (lang === 'en') {
    if (mk === 'single' && hk === 'single') return `at ${pad(h.values[0])}:${pad(m.values[0])}`;
    if (mk === 'single' && hk === 'star') return `at minute ${m.values[0]} of every hour`;
    if (mk === 'single' && hk === 'step') return `at minute ${m.values[0]} every ${h.step} hours`;
    if (mk === 'single') return `at minute ${m.values[0]} of ${hourListPhrase(h, lang)}`;
    if (mk === 'star' && hk === 'single') return `every minute of hour ${h.values[0]}`;
    if (mk === 'star' && hk === 'star') return 'every minute';
    if (mk === 'star' && hk === 'step') return `every minute, every ${h.step} hours`;
    if (mk === 'step' && hk === 'star') return `every ${m.step} minutes`;
    if (mk === 'step' && hk === 'single') return `every ${m.step} minutes of hour ${h.values[0]}`;
    if (mk === 'list' && hk === 'star') return `at minutes ${joinList(m.values.map(String), lang)} of every hour`;
    if (mk === 'list' && hk === 'single') return `at minutes ${joinList(m.values.map(String), lang)} of hour ${h.values[0]}`;
    if (mk === 'range') return `every minute from ${m.values[0]} to ${m.values[m.values.length - 1]} of every hour`;
    return `at ${minuteGeneric(m, lang)} ${hourGeneric(h, lang)}`;
  }
  if (lang === 'ja') {
    if (mk === 'single' && hk === 'single') return `${h.values[0]}時${m.values[0]}分`;
    if (mk === 'single' && hk === 'star') return `毎時${m.values[0]}分`;
    if (mk === 'single' && hk === 'step') return `${h.step}時間ごとの${m.values[0]}分`;
    if (mk === 'single') return `${hourListPhrase(h, lang)}の${m.values[0]}分`;
    if (mk === 'star' && hk === 'single') return `${h.values[0]}時台の毎分`;
    if (mk === 'star' && hk === 'star') return '毎分';
    if (mk === 'star' && hk === 'step') return `${h.step}時間ごとの毎分`;
    if (mk === 'step' && hk === 'star') return `${m.step}分ごと`;
    if (mk === 'step' && hk === 'single') return `${h.values[0]}時台の${m.step}分ごと`;
    if (mk === 'list' && hk === 'star') return `毎時${joinList(m.values.map(String), lang)}分`;
    if (mk === 'list' && hk === 'single') return `${h.values[0]}時${joinList(m.values.map(String), lang)}分`;
    if (mk === 'range') return `毎時${m.values[0]}分から${m.values[m.values.length - 1]}分まで毎分`;
    return `${minuteGeneric(m, lang)}${hourGeneric(h, lang)}`;
  }
  // vi
  if (mk === 'single' && hk === 'single') return `lúc ${pad(h.values[0])}:${pad(m.values[0])}`;
  if (mk === 'single' && hk === 'star') return `vào phút ${m.values[0]} của mỗi giờ`;
  if (mk === 'single' && hk === 'step') return `vào phút ${m.values[0]} mỗi ${h.step} giờ`;
  if (mk === 'single') return `vào phút ${m.values[0]} của ${hourListPhrase(h, lang)}`;
  if (mk === 'star' && hk === 'single') return `mỗi phút trong giờ ${h.values[0]}`;
  if (mk === 'star' && hk === 'star') return 'mỗi phút';
  if (mk === 'star' && hk === 'step') return `mỗi phút, mỗi ${h.step} giờ`;
  if (mk === 'step' && hk === 'star') return `mỗi ${m.step} phút`;
  if (mk === 'step' && hk === 'single') return `mỗi ${m.step} phút trong giờ ${h.values[0]}`;
  if (mk === 'list' && hk === 'star') return `vào các phút ${joinList(m.values.map(String), lang)} mỗi giờ`;
  if (mk === 'list' && hk === 'single') return `vào các phút ${joinList(m.values.map(String), lang)} trong giờ ${h.values[0]}`;
  if (mk === 'range') return `mỗi phút từ ${m.values[0]} đến ${m.values[m.values.length - 1]} mỗi giờ`;
  return `${minuteGeneric(m, lang)} ${hourGeneric(h, lang)}`;
}

function hourListPhrase(h, lang) {
  const k = fieldKind(h);
  if (lang === 'en') {
    if (k === 'list') return `hours ${joinList(h.values.map(String), lang)}`;
    if (k === 'range') return `hours ${h.values[0]}–${h.values[h.values.length - 1]}`;
    if (k === 'range-step') return `every ${h.step} hours from ${h.values[0]} to ${h.values[h.values.length - 1]}`;
    return hourGeneric(h, lang);
  }
  if (lang === 'ja') {
    if (k === 'list') return joinList(h.values.map((v) => `${v}時`), lang);
    if (k === 'range') return `${h.values[0]}時から${h.values[h.values.length - 1]}時まで`;
    if (k === 'range-step') return `${h.values[0]}時から${h.values[h.values.length - 1]}時まで${h.step}時間ごと`;
    return hourGeneric(h, lang);
  }
  if (k === 'list') return `các giờ ${joinList(h.values.map(String), lang)}`;
  if (k === 'range') return `các giờ từ ${h.values[0]} đến ${h.values[h.values.length - 1]}`;
  if (k === 'range-step') return `mỗi ${h.step} giờ từ ${h.values[0]} đến ${h.values[h.values.length - 1]}`;
  return hourGeneric(h, lang);
}

function minuteGeneric(m, lang) {
  const k = fieldKind(m);
  if (lang === 'en') {
    if (k === 'step') return `every ${m.step} minutes`;
    if (k === 'range-step') return `every ${m.step} minutes from ${m.values[0]} to ${m.values[m.values.length - 1]}`;
    if (k === 'start-step') return `every ${m.step} minutes starting at ${m.values[0]}`;
    if (k === 'list') return `minutes ${joinList(m.values.map(String), lang)}`;
    return `minute ${m.values[0]}`;
  }
  if (lang === 'ja') {
    if (k === 'step') return `${m.step}分ごと`;
    if (k === 'range-step') return `${m.values[0]}分から${m.values[m.values.length - 1]}分まで${m.step}分ごと`;
    if (k === 'start-step') return `${m.values[0]}分から${m.step}分ごと`;
    if (k === 'list') return `${joinList(m.values.map(String), lang)}分`;
    return `${m.values[0]}分`;
  }
  if (k === 'step') return `mỗi ${m.step} phút`;
  if (k === 'range-step') return `mỗi ${m.step} phút từ ${m.values[0]} đến ${m.values[m.values.length - 1]}`;
  if (k === 'start-step') return `mỗi ${m.step} phút bắt đầu từ ${m.values[0]}`;
  if (k === 'list') return `các phút ${joinList(m.values.map(String), lang)}`;
  return `phút ${m.values[0]}`;
}

function hourGeneric(h, lang) {
  const k = fieldKind(h);
  if (lang === 'en') {
    if (k === 'star') return 'of every hour';
    if (k === 'step') return `every ${h.step} hours`;
    if (k === 'range-step') return `every ${h.step} hours from ${h.values[0]} to ${h.values[h.values.length - 1]}`;
    if (k === 'start-step') return `every ${h.step} hours starting at ${h.values[0]}`;
    if (k === 'list') return `of hours ${joinList(h.values.map(String), lang)}`;
    if (k === 'range') return `of hours ${h.values[0]}–${h.values[h.values.length - 1]}`;
    return `of hour ${h.values[0]}`;
  }
  if (lang === 'ja') {
    if (k === 'star') return '毎時';
    if (k === 'step') return `${h.step}時間ごと`;
    if (k === 'range-step') return `${h.values[0]}時から${h.values[h.values.length - 1]}時まで${h.step}時間ごと`;
    if (k === 'start-step') return `${h.values[0]}時から${h.step}時間ごと`;
    if (k === 'list') return joinList(h.values.map((v) => `${v}時`), lang);
    if (k === 'range') return `${h.values[0]}時から${h.values[h.values.length - 1]}時まで`;
    return `${h.values[0]}時`;
  }
  if (k === 'star') return 'mỗi giờ';
  if (k === 'step') return `mỗi ${h.step} giờ`;
  if (k === 'range-step') return `mỗi ${h.step} giờ từ ${h.values[0]} đến ${h.values[h.values.length - 1]}`;
  if (k === 'start-step') return `mỗi ${h.step} giờ bắt đầu từ ${h.values[0]}`;
  if (k === 'list') return `các giờ ${joinList(h.values.map(String), lang)}`;
  if (k === 'range') return `các giờ từ ${h.values[0]} đến ${h.values[h.values.length - 1]}`;
  return `giờ ${h.values[0]}`;
}

// Day/month phrase per language.
function dayPhrase(f, lang) {
  const dom = f.dayOfMonth;
  const mon = f.month;
  const dow = f.dayOfWeek;
  const domRestricted = !dom.isStar;
  const monRestricted = !mon.isStar;
  const dowRestricted = !dow.isStar;
  const monthNames = joinList(mon.values.map((v) => MONTHS[lang][v - 1]), lang);
  const dowNames = joinList(dow.values.map((v) => WEEKDAYS[lang][v]), lang);
  const domText = (d) => (lang === 'ja' ? `${d}日` : lang === 'vi' ? `ngày ${d}` : `day ${d}`);

  if (lang === 'en') {
    if (!domRestricted && !monRestricted && !dowRestricted) return 'every day';
    let s = '';
    if (monRestricted) s += `in ${monthNames}`;
    if (domRestricted && dowRestricted) {
      s += (s ? ', ' : '') + `on ${domText(dom.values[0])} of the month or on ${dowNames}`;
      if (dom.values.length > 1) s = s.replace(domText(dom.values[0]), `days ${joinList(dom.values.map(String), lang)}`);
    } else if (domRestricted) {
      const days = dom.values.length === 1 ? domText(dom.values[0]) : `days ${joinList(dom.values.map(String), lang)}`;
      s += (s ? ', ' : '') + (monRestricted ? `on ${days}` : `on ${days} of every month`);
    } else if (dowRestricted) {
      s += (s ? ', ' : '') + `on ${dowNames}`;
    } else {
      s += (s ? ', ' : '') + 'every day';
    }
    return s;
  }
  if (lang === 'ja') {
    if (!domRestricted && !monRestricted && !dowRestricted) return '毎日';
    let s = '';
    if (monRestricted) s += `${monthNames}の`;
    if (domRestricted && dowRestricted) {
      s += `${dom.values.length === 1 ? domText(dom.values[0]) : joinList(dom.values.map((d) => domText(d)), lang)}または毎週${dowNames}`;
    } else if (domRestricted) {
      s += dom.values.length === 1 ? domText(dom.values[0]) : joinList(dom.values.map((d) => domText(d)), lang);
      if (!monRestricted) s = `毎月${s}`;
    } else if (dowRestricted) {
      s += `毎週${dowNames}`;
    } else {
      s += '毎日';
    }
    return s;
  }
  // vi
  if (!domRestricted && !monRestricted && !dowRestricted) return 'hàng ngày';
  let s = '';
  if (monRestricted) s += `vào ${monthNames}`;
  if (domRestricted && dowRestricted) {
    const days = dom.values.length === 1 ? domText(dom.values[0]) : `các ngày ${joinList(dom.values.map(String), lang)}`;
    s += (s ? ' ' : '') + `${days} hoặc vào ${dowNames}`;
  } else if (domRestricted) {
    const days = dom.values.length === 1 ? domText(dom.values[0]) : `các ngày ${joinList(dom.values.map(String), lang)}`;
    s += (s ? ' ' : '') + (monRestricted ? days : `vào ${days} hàng tháng`);
  } else if (dowRestricted) {
    s += (s ? ' ' : '') + `vào ${dowNames}`;
  } else {
    s += (s ? ' ' : '') + 'hàng ngày';
  }
  return s;
}

const REBOOT_TEXT = {
  en: 'Runs once when the system starts up (not on a schedule).',
  ja: 'システム起動時に1回だけ実行されます（スケジュール実行ではありません）。',
  vi: 'Chạy một lần khi hệ thống khởi động (không theo lịch cố định).',
};

export function describe(expression, lang = 'en') {
  const parsed = typeof expression === 'string' ? parse(expression) : expression;
  if (!['en', 'ja', 'vi'].includes(lang)) throw new CronError(`unsupported language "${lang}" (use en, ja or vi)`);
  if (parsed.macro === '@reboot') return REBOOT_TEXT[lang];
  const time = timePhrase(parsed.fields, lang);
  const day = dayPhrase(parsed.fields, lang);
  if (lang === 'en') {
    const cap = (time[0].toUpperCase() + time.slice(1)).replace(/^At /, 'At ');
    return `${cap}, ${day}.`;
  }
  if (lang === 'ja') return day === '毎日' ? `毎日${time}に実行されます。` : `${day}の${time}に実行されます。`;
  const cap = time[0].toUpperCase() + time.slice(1);
  return `${cap} ${day}.`;
}

// ---------------------------------------------------------------------------
// Warnings
// ---------------------------------------------------------------------------

const WARNING_MESSAGES = {
  'every-minute': {
    en: 'Runs every minute (1,440 times a day) — almost certainly a mistake; use a wider interval.',
    ja: '毎分実行されます（1日1,440回）——ほぼ確実に設定ミスです。もっと広い間隔にしてください。',
    vi: 'Chạy mỗi phút (1.440 lần/ngày) — gần như chắc chắn là nhầm; hãy dùng khoảng cách lớn hơn.',
  },
  'very-frequent': {
    en: 'Runs {n} times an hour — check that this frequency is really needed.',
    ja: '1時間に{n}回実行されます——本当にこの頻度が必要か確認してください。',
    vi: 'Chạy {n} lần mỗi giờ — hãy kiểm tra xem có thật sự cần tần suất này không.',
  },
  'dom-dow-or': {
    en: 'Day-of-month and day-of-week are both restricted: cron runs when EITHER matches (OR, not AND) — a common surprise.',
    ja: '日と曜日の両方が指定されています：cronはどちらか一方に一致すれば実行されます（ANDではなくOR）——よくある誤解です。',
    vi: 'Cả ngày-trong-tháng và thứ-trong-tuần đều bị giới hạn: cron chạy khi MỘT TRONG HAI khớp (OR, không phải AND) — đây là điểm hay gây nhầm lẫn.',
  },
  'leap-day-only': {
    en: 'Runs only on 29 February, i.e. only in leap years.',
    ja: '2月29日にのみ実行されます。つまり、うるう年にしか実行されません。',
    vi: 'Chỉ chạy vào ngày 29 tháng 2, tức là chỉ vào năm nhuận.',
  },
  'never-runs': {
    en: 'Never runs: day {day} does not exist in {months}.',
    ja: '実行されません：{months}には{day}日が存在しません。',
    vi: 'Không bao giờ chạy: tháng {months} không có ngày {day}.',
  },
  'skips-months': {
    en: 'Day {day} does not exist in {months}, so those months are skipped.',
    ja: '{months}には{day}日がないため、その月はスキップされます。',
    vi: 'Tháng {months} không có ngày {day} nên các tháng đó sẽ bị bỏ qua.',
  },
  'step-one': {
    en: '"*/1" is the same as "*" — the step adds nothing.',
    ja: '「*/1」は「*」と同じです——ステップは意味がありません。',
    vi: '"*/1" giống hệt "*" — bước nhảy này không có tác dụng gì.',
  },
  'sunday-seven': {
    en: '"7" means Sunday, the same as "0".',
    ja: '「7」は日曜日を意味し、「0」と同じです。',
    vi: '"7" nghĩa là Chủ nhật, giống như "0".',
  },
};

function warn(code, level, lang, vars = {}) {
  let message = WARNING_MESSAGES[code][lang];
  for (const [k, v] of Object.entries(vars)) message = message.replaceAll(`{${k}}`, String(v));
  return { level, code, message };
}

export function getWarnings(expression, lang = 'en') {
  const parsed = typeof expression === 'string' ? parse(expression) : expression;
  if (!['en', 'ja', 'vi'].includes(lang)) throw new CronError(`unsupported language "${lang}" (use en, ja or vi)`);
  if (parsed.macro === '@reboot') return [];
  const out = [];
  const f = parsed.fields;

  // Frequency warnings.
  const minutePerHour = f.minute.values.length;
  const hourPerDay = f.hour.values.length;
  if (f.minute.isStar && f.hour.isStar) {
    out.push(warn('every-minute', 'danger', lang));
  } else if (f.minute.isStar && hourPerDay === 1) {
    out.push(warn('very-frequent', 'warning', lang, { n: 60 }));
  } else if (minutePerHour * hourPerDay >= 96) {
    // More often than every 15 minutes on average.
    out.push(warn('very-frequent', 'warning', lang, { n: Math.round((minutePerHour * hourPerDay) / 24) }));
  }

  // DOM + DOW both restricted -> OR semantics surprise.
  if (!f.dayOfMonth.isStar && !f.dayOfWeek.isStar) {
    out.push(warn('dom-dow-or', 'warning', lang));
  }

  // Impossible / skipped days.
  const domValues = f.dayOfMonth.values;
  if (!f.dayOfMonth.isStar) {
    for (const d of domValues) {
      const monthsWithout = f.month.values.filter((m) => d > daysInMonth(2024, m)); // 2024 is a leap year: generous
      if (monthsWithout.length > 0) {
        const names = joinList(monthsWithout.map((m) => MONTHS[lang][m - 1]), lang);
        if (monthsWithout.length === f.month.values.length) {
          out.push(warn('never-runs', 'danger', lang, { day: d, months: names }));
        } else {
          out.push(warn('skips-months', 'warning', lang, { day: d, months: names }));
        }
      }
    }
    if (f.month.values.length === 1 && f.month.values[0] === 2 && domValues.includes(29) && !domValues.some((d) => d < 29)) {
      out.push(warn('leap-day-only', 'info', lang));
    }
  }

  // Cosmetic notes.
  if (Object.values(f).some((fld) => fld.raw.includes('*/1'))) {
    out.push(warn('step-one', 'info', lang));
  }
  if (f.dayOfWeek.raw.includes('7')) {
    out.push(warn('sunday-seven', 'info', lang));
  }
  return out;
}

// Convenience: everything at once.
export function explain(expression, { lang = 'en', from = new Date(), count = 5 } = {}) {
  const parsed = parse(expression);
  const descriptions = {
    en: describe(parsed, 'en'),
    ja: describe(parsed, 'ja'),
    vi: describe(parsed, 'vi'),
  };
  return {
    expression: parsed.expression,
    macro: parsed.macro,
    description: lang === 'all' ? descriptions : descriptions[lang] ?? descriptions.en,
    descriptions,
    warnings: getWarnings(parsed, lang === 'all' ? 'en' : lang),
    nextRuns: parsed.macro === '@reboot' ? [] : nextRuns(parsed, { from, count }).map((d) => d.toISOString()),
  };
}
