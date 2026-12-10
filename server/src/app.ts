// Сервер без запуска: API для Mini App, webhook бота и cron.
// Его используют index.ts (свой компьютер) и api/index.ts в корне (Vercel).
import Fastify from 'fastify';
import { apiRoutes } from './api/routes.js';
import { serviceRoutes } from './api/service.js';
import { getBot } from './bot/runtime.js';

export async function buildApp() {
  // На Vercel лимит запроса 4,5 МБ, фото с телефона мы и так сжимаем до ~300 КБ.
  const app = Fastify({ logger: { level: 'info' }, bodyLimit: 10 * 1024 * 1024 });
  getBot(); // чтобы API мог присылать файлы в чат (выгрузка, список покупок)
  app.get('/health', async () => ({ ok: true }));
  await app.register(apiRoutes, { prefix: '/api' });
  await app.register(serviceRoutes, { prefix: '/api' });
  return app;
}
