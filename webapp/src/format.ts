// Форматирование чисел и дат на языке человека: 3 400 и 70,4 по-русски, 3,400 и 70.4 по-английски.
import { DEC, lang, LOCALE, tr } from './i18n';

export const fmt = (n: number) => Math.round(n).toLocaleString(LOCALE);
export const kg = (n: number, digits = 1) => n.toFixed(digits).replace('.', DEC);
export const signedKg = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + kg(Math.abs(n));

const toDate = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

export function dateLong(s: string) {
  const t = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(toDate(s));
  return t.charAt(0).toUpperCase() + t.slice(1);
}
export const dateShort = (s: string) => new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(toDate(s)).replace('.', '');
export const dateDayMonth = (s: string) => new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(toDate(s));
export function monthTitle(ym: string) {
  const t = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(toDate(`${ym}-01`)).replace(' г.', '');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function addDays(s: string, n: number) {
  return new Date(toDate(s).getTime() + n * 86_400_000).toISOString().slice(0, 10);
}
export function daysBetween(a: string, b: string) {
  return Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86_400_000);
}
export function addMonths(ym: string, n: number) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
/** 0 = понедельник … 6 = воскресенье */
export const weekdayMon0 = (s: string) => (toDate(s).getUTCDay() + 6) % 7;

/** 1 неделя, 3 недели, 5 недель. По-английски only one/many: 1 week, 3 weeks. */
export function plural(n: number, one: string, few: string, many: string) {
  if (lang === 'en') return Math.abs(n) === 1 ? one : many;
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}

/** Ближайшее 1 июня в будущем — «к лету». */
export function nextSummer(today: string) {
  const y = Number(today.slice(0, 4));
  const d = `${y}-06-01`;
  return d > addDays(today, 30) ? d : `${y + 1}-06-01`;
}

// ---------- часовые пояса ----------
export const TIMEZONES = ['Asia/Tashkent', 'Asia/Samarkand', 'Asia/Almaty', 'Asia/Bishkek', 'Asia/Dushanbe', 'Europe/Moscow', 'Europe/Istanbul', 'Asia/Dubai', 'Europe/Berlin'];
const TZ_CITY: Record<string, string> = {
  'Asia/Tashkent': tr('Ташкент'),
  'Asia/Samarkand': tr('Самарканд'),
  'Asia/Almaty': tr('Алматы'),
  'Asia/Bishkek': tr('Бишкек'),
  'Asia/Dushanbe': tr('Душанбе'),
  'Europe/Moscow': tr('Москва'),
  'Europe/Istanbul': tr('Стамбул'),
  'Asia/Dubai': tr('Дубай'),
  'Europe/Berlin': tr('Берлин'),
};
export const tzCity = (tz: string) => TZ_CITY[tz] ?? tz.split('/').at(-1)!.replace(/_/g, ' ');
/** «сейчас 17:05 · UTC+5» — чтобы было видно, тот ли пояс. */
export function tzHint(tz: string) {
  try {
    const now = new Date();
    const off = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' }).formatToParts(now).find((p) => p.type === 'timeZoneName')?.value ?? '';
    const time = new Intl.DateTimeFormat(LOCALE, { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(now);
    return tr('сейчас {0} · {1}', time, off.replace('GMT', 'UTC'));
  } catch {
    return tz;
  }
}
export const tzOptions = (current: string) => [...new Set([current, ...TIMEZONES])].map((tz) => ({ value: tz, label: tzCity(tz), hint: tzHint(tz) }));

/** Сегодняшняя дата «ГГГГ-ММ-ДД» в часовом поясе пользователя. */
export const todayIn = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
