// Vercel: все запросы /api/* приходят сюда (см. vercel.json) и идут в тот же сервер, что и на компьютере.
// Сервер собирается один раз на запуск функции, дальше переиспользуется.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildApp } from '../server/src/app.js';

const ready = buildApp().then(async (app) => {
  await app.ready();
  return app;
});

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const app = await ready;
  app.server.emit('request', req, res);
}
