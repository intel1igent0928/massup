// Один бот на процесс. На своём компьютере он сам спрашивает Telegram о новых сообщениях (long polling),
// на Vercel Telegram сам присылает их на /api/telegram (webhook).
import { createHash } from 'node:crypto';
import type { Bot } from 'grammy';
import { config } from '../config.js';
import { createBot } from './bot.js';
import { setBotApi } from './botApi.js';

let bot: Bot | null | undefined;

/** Бот или null, если BOT_TOKEN не задан. */
export function getBot(): Bot | null {
  if (bot === undefined) {
    bot = config.botToken ? createBot(config.botToken) : null;
    if (bot) setBotApi(bot.api);
  }
  return bot;
}

/** Секрет, по которому видно, что запрос на /api/telegram пришёл именно от Telegram. Выводится из токена. */
export const webhookSecret = () => createHash('sha256').update(`massup-webhook:${config.botToken}`).digest('hex');

/** Команды в меню бота и кнопка, которая открывает Mini App. */
export async function setupBotMenu(b: Bot) {
  await b.api.setMyCommands([
    { command: 'start', description: 'Начать' },
    { command: 'today', description: 'Сводка за сегодня' },
    { command: 'report', description: 'Итоги недели' },
    { command: 'shop', description: 'Список покупок на неделю' },
    { command: 'help', description: 'Что умеет бот' },
  ]);
  if (config.webappUrl.startsWith('https://')) {
    await b.api.setChatMenuButton({ menu_button: { type: 'web_app', text: 'MassUp', web_app: { url: config.webappUrl } } });
  }
}

/**
 * На Vercel: проверить, что Telegram шлёт сообщения на наш адрес, и поставить его, если нет.
 * Зовётся из /api/cron раз в минуту, поэтому после первого деплоя бот оживает сам.
 */
export async function ensureWebhook(): Promise<string> {
  const b = getBot();
  if (!b) return 'нет BOT_TOKEN';
  if (!config.publicUrl) return 'нет адреса сайта';
  const url = `${config.publicUrl}/api/telegram`;
  const info = await b.api.getWebhookInfo();
  if (info.url === url) return 'ок';
  await b.api.setWebhook(url, { secret_token: webhookSecret() });
  await setupBotMenu(b);
  return 'поставлен';
}
