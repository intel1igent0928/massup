// Язык бота и ответов сервера: русский или английский.
// Текст в коде пишем по-русски, он же ключ перевода: tr('Сегодня') → «Today».
// В шаблоне с числами места помечаем {0}, {1}: tr('{0} кг', 70) → «70 kg».
// Язык живёт в «контексте» запроса: API и бот ставят его в начале, дальше tr() знает его сам.
import { AsyncLocalStorage } from 'node:async_hooks';
import en from './en.js';

export type Lang = 'ru' | 'en';
const RU_LIKE = /^(ru|uk|be|kk|uz|ky|tg|tk)\b/i;

export const isLang = (x: unknown): x is Lang => x === 'ru' || x === 'en';
/** Язык по настройкам Telegram: для стран СНГ русский, для остальных английский. */
export const langFromCode = (code?: string | null): Lang => (!code || RU_LIKE.test(code) ? 'ru' : 'en');

const store = new AsyncLocalStorage<{ lang: Lang }>();
export const lang = (): Lang => store.getStore()?.lang ?? 'ru';
/** Выполнить fn на языке l (для рассылок по людям из cron). */
export const withLang = <T>(l: Lang, fn: () => T): T => store.run({ lang: l }, fn);
/** Сменить язык текущего запроса (узнали язык человека из базы). */
export function setLang(l: string) {
  const s = store.getStore();
  if (s && isLang(l)) s.lang = l;
}

export function trIn(l: Lang, key: string, ...args: unknown[]): string {
  const s = l === 'en' ? (en[key] ?? key) : key;
  return args.length ? s.replace(/\{(\d+)\}/g, (_, i: string) => String(args[Number(i)] ?? '')) : s;
}
export const tr = (key: string, ...args: unknown[]) => trIn(lang(), key, ...args);

export const locale = () => (lang() === 'en' ? 'en-GB' : 'ru-RU');
/** 3 400 по-русски, 3,400 по-английски. */
export const num = (n: number) => Math.round(n).toLocaleString(locale());
/** 70,4 по-русски, 70.4 по-английски. */
export const dec = (n: number, digits = 1) => (lang() === 'en' ? n.toFixed(digits) : n.toFixed(digits).replace('.', ','));

/**
 * Наша стандартная строка на нужном языке: «Breakfast» ↔ «Завтрак».
 * Свой текст человека (не из списка) возвращаем как есть.
 */
export function relang(s: string, to: Lang, known: string[]): string {
  const ru = known.find((k) => k === s || en[k] === s);
  if (!ru) return s;
  return to === 'en' ? (en[ru] ?? ru) : ru;
}
/** Русский ключ для своей строки: «Breakfast» → «Завтрак» (чтобы искать по нему). */
export const canon = (s: string, known: string[]) => relang(s, 'ru', known);
