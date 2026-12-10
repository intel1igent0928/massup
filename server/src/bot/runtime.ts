// Один бот на процесс. На своём компьютере он сам спрашивает Telegram о новых сообщениях (long polling),
// на Vercel Telegram сам присылает их на /api/telegram (webhook).
import { createHash } from 'node:crypto';
import type { Bot } from 'grammy';
import { config } from '../config.js';
import { createBot } from './bot.js';
import { setBotApi } from './botApi.js';
import { trIn } from '../i18n.js';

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
const COMMANDS: [string, string][] = [
  ['start', 'Начать'],
  ['today', 'Сводка за сегодня'],
  ['report', 'Итоги недели'],
  ['shop', 'Список покупок на неделю'],
  ['language', 'Язык / Language'],
  ['help', 'Что умеет бот'],
];

// Описание бота для тех, у кого Telegram на английском. Русское ставится в @BotFather (см. README).
const ABOUT_EN = 'Muscle gain coach: calorie and protein targets, food from photos, weight, gym and reminders.';
const DESCRIPTION_EN = [
  'I help you gain muscle, not belly fat 💪',
  '',
  '• I work out your daily calories and protein',
  '• Snap your plate and I tell you calories and protein',
  '• I remind you to eat and suggest how to hit your target',
  '• Weight, waist and before/after photos',
  '• Gym log with weight tips',
  '• Weekly summary and shopping list',
  '',
  'Tap Start, the questions take a couple of minutes.',
].join('\n');

export async function setupBotMenu(b: Bot) {
  await b.api.setMyCommands(COMMANDS.map(([command, d]) => ({ command, description: trIn('ru', d) })));
  await b.api.setMyCommands(COMMANDS.map(([command, d]) => ({ command, description: trIn('en', d) })), { language_code: 'en' });
  await b.api.setMyShortDescription(ABOUT_EN, { language_code: 'en' }).catch(() => undefined);
  await b.api.setMyDescription(DESCRIPTION_EN, { language_code: 'en' }).catch(() => undefined);
  if (config.webappUrl.startsWith('https://')) {
    await b.api.setChatMenuButton({ menu_button: { type: 'web_app', text: 'MassUp', web_app: { url: config.webappUrl } } });
  }
}

/**
 * На Vercel: проверить, что Telegram шлёт сообщения на наш адрес, и поставить его, если нет.
 * Зовётся из /api/cron раз в минуту, поэтому после первого деплоя бот оживает сам.
 */
let menuChecked = false;

export async function ensureWebhook(): Promise<string> {
  const b = getBot();
  if (!b) return 'нет BOT_TOKEN';
  if (!config.publicUrl) return 'нет адреса сайта';
  const url = `${config.publicUrl}/api/telegram`;
  const info = await b.api.getWebhookInfo();
  if (info.url === url) {
    // Меню могло устареть после обновления (например, добавили английский) — проверяем раз на запуск.
    if (!menuChecked) {
      menuChecked = true;
      const en = await b.api.getMyCommands({ language_code: 'en' }).catch(() => null);
      if (en && !en.some((c) => c.command === 'language')) await setupBotMenu(b).catch(() => undefined);
    }
    return 'ок';
  }
  await b.api.setWebhook(url, { secret_token: webhookSecret() });
  await setupBotMenu(b);
  return 'поставлен';
}
