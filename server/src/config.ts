import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Корень проекта (там лежит .env и папка webapp).
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const envFile = path.join(ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const env = process.env;

/** Адрес сайта с https. На Vercel берётся сам (адрес продакшена), иначе PUBLIC_URL. */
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
  aiEnabled: Boolean(env.ANTHROPIC_API_KEY?.trim()) || env.AI_ENABLED === '1',
  /** Тестовый режим камеры без ключа: ИИ «отвечает» выдуманными цифрами. Только для проверки экрана, на сервере выключен. */
  aiFake: env.AI_FAKE === '1' && env.NODE_ENV !== 'production',
  aiPhotoLimit: Number(env.AI_PHOTO_LIMIT ?? 20),
  aiTextLimit: Number(env.AI_TEXT_LIMIT ?? 60),
  aiChatLimit: Number(env.AI_CHAT_LIMIT ?? 40),
  webappDist: path.join(ROOT, 'webapp', 'dist'),
  /** Фото на своём компьютере. На Vercel фото лежат в Vercel Blob (см. storage.ts). */
  dataDir: env.DATA_DIR?.trim() || path.join(ROOT, 'server', 'data'),
};
