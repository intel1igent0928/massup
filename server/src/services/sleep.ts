// Сон: одна отметка утром «сколько спал». Тренер учитывает в советах, итоги недели показывают среднее.
import { prisma } from '../db.js';
import { localDate } from '../core/time.js';
import type { FullUser } from './users.js';
import { tr } from '../i18n.js';

/** Оценка сна простыми словами. Для роста мышц нужно 7–9 часов. */
export function sleepNote(hours: number) {
  if (hours < 6) return tr('Мало. Мышцы растут во сне, попробуй лечь на час раньше.');
  if (hours < 7) return tr('Чуть маловато, лучше 7–9 часов.');
  if (hours <= 9.5) return tr('То что надо для роста 💪');
  return tr('Много, но не страшно.');
}

/** Сохранить сон за ночь перед `date` (по умолчанию сегодня). Округляем до получаса. */
export async function saveSleep(user: FullUser, hours: number, date = localDate(user.timezone)) {
  const h = Math.round(hours * 2) / 2;
  await prisma.sleep.upsert({
    where: { userId_date: { userId: user.id, date } },
    create: { userId: user.id, date, hours: h },
    update: { hours: h },
  });
  return h;
}

export async function sleepOn(userId: number, date: string) {
  return (await prisma.sleep.findUnique({ where: { userId_date: { userId, date } } }))?.hours ?? null;
}

/** Средний сон за период: null, если не отмечал. */
export async function sleepAvg(userId: number, from: string, to: string) {
  const rows = await prisma.sleep.findMany({ where: { userId, date: { gte: from, lte: to } }, select: { hours: true } });
  if (!rows.length) return { avg: null, nights: 0 };
  return { avg: Math.round((rows.reduce((a, r) => a + r.hours, 0) / rows.length) * 10) / 10, nights: rows.length };
}
