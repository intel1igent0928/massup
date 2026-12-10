import { prisma } from '../db.js';
import { dayColor, eatenTotal, hmToMin, partNow, trainingBonus, withTraining } from '../core/calc.js';
import { localDate, localHM } from '../core/time.js';
import type { FullUser } from './users.js';
import { num, tr } from '../i18n.js';

export type SlotStatus = 'pending' | 'done' | 'missed';

export interface FoodItemInput {
  name: string;
  grams?: number | null;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

const fmt = num;

/** Всё про один день: норма, съедено, приёмы пищи с отметками и записями еды. */
export async function getDay(user: FullUser, date: string) {
  const [rawSlots, checks, entries, lifts] = await Promise.all([
    prisma.mealSlot.findMany({ where: { userId: user.id, enabled: true }, orderBy: { time: 'asc' } }),
    prisma.mealCheck.findMany({ where: { userId: user.id, date } }),
    prisma.foodEntry.findMany({ where: { userId: user.id, date }, orderBy: { at: 'asc' } }),
    prisma.workout.count({ where: { userId: user.id, date } }),
  ]);
  // День тренировки = записано хоть одно упражнение. Норма и полдник «после зала» чуть больше.
  const bonus = lifts > 0 ? trainingBonus(user.workoutsPerWeek) : 0;
  const trained = withTraining(rawSlots, bonus);
  const slots = trained.slots;
  const statusBySlot = new Map(checks.map((c) => [c.slotId, c.status]));
  const slotIds = new Set(slots.map((s) => s.id));
  const view = slots.map((s) => {
    const food = entries.filter((e) => e.slotId === s.id);
    const raw = statusBySlot.get(s.id) ?? 'pending';
    const status: SlotStatus = food.length ? 'done' : raw === 'done' || raw === 'missed' ? raw : 'pending';
    return { id: s.id, name: s.name, time: s.time, planText: s.planText, planKcal: s.planKcal, planProtein: s.planProtein, status, food };
  });
  const eaten = eatenTotal(entries, view.filter((s) => s.status === 'done'));
  const g = user.goal;
  const norm = { kcal: (g?.kcal ?? 0) + bonus, protein: g?.protein ?? 0, fat: g?.fat ?? 0, carbs: g?.carbs ?? 0 };
  return {
    date,
    norm,
    training: lifts > 0 ? { bonus, slot: trained.slot } : null,
    eaten,
    slots: view,
    extra: entries.filter((e) => e.slotId == null || !slotIds.has(e.slotId)),
    // Сколько съесть сейчас, чтобы идти по плану (только для сегодня).
    part: date === localDate(user.timezone) ? partNow(view, eaten, hmToMin(localHM(user.timezone))) : null,
    color: dayColor({
      slots: view.length,
      done: view.filter((s) => s.status === 'done').length,
      missed: view.filter((s) => s.status === 'missed').length,
      kcal: eaten.kcal,
      norm: norm.kcal,
    }),
  };
}

export async function setSlotStatus(userId: number, slotId: number, date: string, status: SlotStatus) {
  const slot = await prisma.mealSlot.findFirst({ where: { id: slotId, userId } });
  if (!slot) return null;
  return prisma.mealCheck.upsert({
    where: { slotId_date: { slotId, date } },
    create: { userId, slotId, date, status },
    update: { status, snoozeUntil: null },
  });
}

export async function addFood(userId: number, date: string, slotId: number | null, items: FoodItemInput[], source: string) {
  if (slotId != null && !(await prisma.mealSlot.findFirst({ where: { id: slotId, userId } }))) slotId = null;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  await prisma.foodEntry.createMany({
    data: items.map((i) => ({
      userId,
      date,
      slotId,
      name: i.name.slice(0, 120),
      grams: i.grams ?? null,
      kcal: Math.round(i.kcal),
      protein: r1(i.protein),
      fat: r1(i.fat),
      carbs: r1(i.carbs),
      source,
    })),
  });
  if (slotId != null) await setSlotStatus(userId, slotId, date, 'done');
}

/**
 * Удалить запись еды. Если это была последняя еда в приёме, снимаем и галочку:
 * её поставило добавление еды, а без еды приём снова «не отмечен».
 * Иначе после удаления в «съедено» оставался бы план приёма.
 */
export async function deleteFood(userId: number, id: number) {
  const e = await prisma.foodEntry.findFirst({ where: { id, userId } });
  if (!e) return null;
  await prisma.foodEntry.delete({ where: { id: e.id } });
  if (e.slotId != null) {
    const left = await prisma.foodEntry.count({ where: { userId, date: e.date, slotId: e.slotId } });
    if (left === 0) await prisma.mealCheck.deleteMany({ where: { userId, slotId: e.slotId, date: e.date, status: 'done' } });
  }
  return e.date;
}

/** Одна строка «как дела сегодня» для сообщений бота. */
export async function todayLine(user: FullUser, date: string) {
  const d = await getDay(user, date);
  return tr('Сегодня: {0} из {1} ккал, белок {2} из {3} г', fmt(d.eaten.kcal), fmt(d.norm.kcal), d.eaten.protein, d.norm.protein);
}

/** Ближайший по времени приём пищи — куда по умолчанию записать еду. */
export async function nearestSlot(userId: number, nowMin: number) {
  const slots = await prisma.mealSlot.findMany({ where: { userId, enabled: true } });
  let best: (typeof slots)[number] | null = null;
  let bestDiff = Infinity;
  for (const s of slots) {
    const [h, m] = s.time.split(':').map(Number);
    const diff = Math.abs(h * 60 + m - nowMin);
    if (diff < bestDiff) {
      best = s;
      bestDiff = diff;
    }
  }
  return best;
}
