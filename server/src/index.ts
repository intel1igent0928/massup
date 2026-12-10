// Запуск на своём компьютере (или обычном сервере): API + раздача Mini App + бот + напоминания в одном процессе.
// На Vercel вместо этого файла работает api/index.ts в корне проекта.
import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import { config } from './config.js';
import { prisma } from './db.js';
import { buildApp } from './app.js';
import { getBot, setupBotMenu } from './bot/runtime.js';
import { startScheduler } from './reminders/scheduler.js';

const app = await buildApp();

if (existsSync(config.webappDist)) {
  await app.register(fastifyStatic, { root: config.webappDist });
  app.setNotFoundHandler((req, reply) =>
    req.url.startsWith('/api') ? reply.code(404).send({ error: 'Не найдено' }) : reply.sendFile('index.html'),
  );
} else {
  app.log.info('Сборки Mini App нет (webapp/dist). Для разработки запускай `npm run dev`, для телефона — `npm run build`.');
}

await app.listen({ port: config.port, host: '0.0.0.0' });

const bot = getBot();
if (!bot) {
  app.log.warn('BOT_TOKEN пустой — бот и напоминания не запущены, работает только API.');
} else {
  // Если у бота стоит webhook, он уже работает на Vercel. Long polling его бы снял, и бот там замолчал бы.
  const hook = await bot.api.getWebhookInfo().catch(() => null);
  if (hook?.url && process.env.FORCE_POLLING !== '1') {
    app.log.warn(
      `Бот уже работает на сервере (${hook.url}), поэтому здесь его не запускаю. ` +
        'Для проверки бота на компьютере сделай отдельного тестового бота у @BotFather и впиши его токен в .env.',
    );
  } else {
    await setupBotMenu(bot);
    const timer = startScheduler(bot);
    bot.start({ onStart: (me) => app.log.info(`Бот @${me.username} запущен`) }).catch((err) => app.log.error(err, 'Бот не запустился — проверь BOT_TOKEN'));

    const stop = async () => {
      clearInterval(timer);
      await bot.stop();
      await app.close();
      await prisma.$disconnect();
      process.exit(0);
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  }
}
