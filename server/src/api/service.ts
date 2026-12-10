// Служебные адреса без входа через Telegram Mini App:
//   POST /api/telegram — сюда Telegram присылает сообщения боту (webhook, проверяем секрет);
//   GET  /api/cron     — cron-job.org дёргает раз в минуту: напоминания, вечерние подсказки, итоги недели;
//   GET  /api/health   — жив ли сервер.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { webhookCallback } from 'grammy';
import { config } from '../config.js';
import { ensureWebhook, getBot, webhookSecret } from '../bot/runtime.js';
import { tick } from '../reminders/scheduler.js';

/** Сравнение паролей без подсказок по времени ответа. */
function sameSecret(given: string, expected: string) {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function serviceRoutes(app: FastifyInstance) {
  app.get('/health', async () => ({ ok: true }));

  const bot = getBot();
  if (bot) {
    // Фото еды ИИ может считать дольше 10 секунд: ждём до 50, потом отвечаем Telegram, чтобы он не слал повторно.
    const secret = webhookSecret();
    const handle = webhookCallback(bot, 'fastify', { secretToken: secret, timeoutMilliseconds: 50_000, onTimeout: 'return' });
    app.post('/telegram', async (req, reply) => {
      // Чужие запросы отсекаем сразу, ещё до того, как бот пойдёт в Telegram.
      const given = req.headers['x-telegram-bot-api-secret-token'];
      if (typeof given !== 'string' || !sameSecret(given, secret)) return reply.code(401).send({ error: 'Нет доступа' });
      return handle(req, reply);
    });
  }

  app.get('/cron', async (req, reply) => {
    const auth = req.headers.authorization ?? '';
    if (!config.cronSecret || !sameSecret(auth, `Bearer ${config.cronSecret}`)) {
      return reply.code(401).send({ error: config.cronSecret ? 'Нет доступа' : 'CRON_SECRET не задан' });
    }
    const started = Date.now();
    const webhook = await ensureWebhook().catch((err: Error) => `ошибка: ${err.message}`);
    if (bot) await tick(bot);
    return { ok: true, webhook, ms: Date.now() - started };
  });
}
