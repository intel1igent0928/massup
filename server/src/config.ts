import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Корень проекта (там лежит .env и папка webapp).
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const envFile = path.join(ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const env = process.env;

/** Адрес сайта с https. На Vercel берётся сам (адрес продакшена), иначе PUBLIC_URL. */
/** Число из .env; пустая строка или мусор — значение по умолчанию. */
const numEnv = (name: string, def: number) => {
  const n = Number(env[name]?.trim() || NaN);
  return Number.isFinite(n) && n >= 0 ? n : def;
};

// Какой ИИ работает. Есть ключ Claude — Claude, иначе есть ключ Gemini — Gemini (бесплатный тариф Google).
// AI_PROVIDER=gemini или AI_PROVIDER=claude выбирает явно, если вписаны оба ключа.
const claudeOn = Boolean(env.ANTHROPIC_API_KEY?.trim()) || env.AI_ENABLED === '1';
const geminiKey = env.GEMINI_API_KEY?.trim() ?? '';
const forced = env.AI_PROVIDER?.trim().toLowerCase();
const aiProvider: 'claude' | 'gemini' | null =
  forced === 'gemini' ? (geminiKey ? 'gemini' : null) : forced === 'claude' ? (claudeOn ? 'claude' : null) : claudeOn ? 'claude' : geminiKey ? 'gemini' : null;
const onGemini = aiProvider === 'gemini';

const publicUrl = (env.PUBLIC_URL?.trim() || (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '')).replace(/\/+$/, '');

export const config = {
  botToken: env.BOT_TOKEN?.trim() ?? '',
  publicUrl,
  /** Адрес Mini App для кнопки в боте. На Vercel это тот же сайт. */
  webappUrl: env.WEBAPP_URL?.trim() || publicUrl,
  /** Пароль для /api/cron (его знает только cron-job.org). */
  cronSecret: env.CRON_SECRET?.trim() ?? '',
  port: Number(env.PORT ?? 3000),
  isProd: env.NODE_ENV === 'production',
  /** Вход без Telegram (для проверки в браузере). На сервере всегда выключен. */
  devLogin: env.DEV_LOGIN === '1' && env.NODE_ENV !== 'production',
  devTelegramId: env.DEV_TELEGRAM_ID?.trim() || '1',
  aiProvider,
  /** ИИ считает еду по фото и тексту и читает весы. */
  aiEnabled: aiProvider !== null,
  /**
   * Тренер на ИИ: вопросы, сравнение фото тела, советы, комментарии к весу, отчёт недели.
   * На бесплатном Gemini выключен: туда нельзя слать личное (Google это читает) и лимит общий на всех.
   * Без него советы и отчёт считаются по формулам.
   */
  coachAi: aiProvider === 'claude',
  geminiKey,
  /** Основная модель Gemini для еды. Когда её бесплатный лимит на день кончится, еда пойдёт на запасную. */
  geminiModel: env.GEMINI_MODEL?.trim() || 'gemini-3.8-flash',
  /** Запасная и быстрая модель Gemini (весы). У каждой модели свой дневной лимит. */
  geminiLiteModel: env.GEMINI_LITE_MODEL?.trim() || 'gemini-3.5-flash-lite',
  /** Тестовый режим камеры без ключа: ИИ «отвечает» выдуманными цифрами. Только для проверки экрана, на сервере выключен. */
  aiFake: env.AI_FAKE === '1' && env.NODE_ENV !== 'production',
  /** Лимиты на человека в день. На бесплатном Gemini меньше: его лимит общий на всех. */
  aiPhotoLimit: numEnv('AI_PHOTO_LIMIT', onGemini ? 5 : 20),
  aiTextLimit: numEnv('AI_TEXT_LIMIT', onGemini ? 15 : 60),
  aiChatLimit: numEnv('AI_CHAT_LIMIT', 40),
  webappDist: path.join(ROOT, 'webapp', 'dist'),
  /** Фото на своём компьютере. На Vercel фото лежат в Vercel Blob (см. storage.ts). */
  dataDir: env.DATA_DIR?.trim() || path.join(ROOT, 'server', 'data'),
};
