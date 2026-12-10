// Язык приложения: русский или английский.
// Текст в коде пишем по-русски, он же ключ перевода: tr('Сегодня') → «Today» в английском.
// В шаблоне с числами места помечаем {0}, {1}: tr('{0} кг', 70) → «70 kg».
import en from './en';

export type Lang = 'ru' | 'en';
const KEY = 'massup-lang';
const RU_LIKE = /^(ru|uk|be|kk|uz|ky|tg|tk)\b/i;

/** Язык по Telegram или браузеру: для стран СНГ русский, для остальных английский. */
export function guessLang(): Lang {
  const w = window as unknown as { Telegram?: { WebApp?: { initDataUnsafe?: { user?: { language_code?: string } } } } };
  const code = w.Telegram?.WebApp?.initDataUnsafe?.user?.language_code || navigator.language || 'ru';
  return RU_LIKE.test(code) ? 'ru' : 'en';
}

function stored(): Lang | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'ru' || v === 'en' ? v : null;
  } catch {
    return null;
  }
}

export const lang: Lang = stored() ?? guessLang();
document.documentElement.lang = lang;

export const LOCALE = lang === 'en' ? 'en-GB' : 'ru-RU';
/** Разделитель дробной части: 70,4 по-русски и 70.4 по-английски. */
export const DEC = lang === 'en' ? '.' : ',';

export function tr(key: string, ...args: unknown[]): string {
  let s = key;
  if (lang === 'en') {
    s = en[key] ?? key;
    if (import.meta.env.DEV && !(key in en)) console.warn('[i18n] нет перевода:', key);
  }
  return args.length ? s.replace(/\{(\d+)\}/g, (_, i: string) => String(args[Number(i)] ?? '')) : s;
}

/** Запомнить язык. Если он сменился — перезапускаем приложение, чтобы сменился весь текст. */
export function saveLang(next: Lang) {
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* приватный режим: язык возьмём с сервера */
  }
  if (next !== lang) location.reload();
}
