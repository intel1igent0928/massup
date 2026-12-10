// Статистика по дням и неделям, подстройка нормы, «чем добрать». Общая для экранов, бота и ИИ-тренера.
import { prisma } from '../db.js';
import { addDays, dayColor, eatenTotal, macros, trainingBonus, trendSeries, withTraining } from '../core/calc.js';
import { DEFAULT_SNACKS, suggestAdjustment, topUp, type DayIntake, type Snack } from '../core/adapt.js';
import { localDate } from '../core/time.js';
import { scaleSlotPlans, type FullUser } from './users.js';
import { sleepAvg } from './sleep.js';

export interface DayTotal extends DayIntake {
  done: number;
  missed: number;
  slots: number;
  color: ReturnType<typeof dayColor>;
}

/** Итоги по каждому дню в диапазоне [from, to]: съедено, отметки приёмов, цвет дня. */
export async function dayTotals(user: FullUser, from: string, to: string): Promise<DayTotal[]> {
  const [baseSlots, checks, entries, lifts] = await Promise.all([
    prisma.mealSlot.findMany({ where: { userId: user.id, enabled: true } }),
    prisma.mealCheck.findMany({ where: { userId: user.id, date: { gte: from, lte: to } } }),
    prisma.foodEntry.findMany({ where: { userId: user.id, date: { gte: from, lte: to } } }),
    prisma.workout.findMany({ where: { userId: user.id, date: { gte: from, lte: to } }, select: { date: true } }),
  ]);
  const gymDays = new Set(lifts.map((l) => l.date));
  const bonus = trainingBonus(user.workoutsPerWeek);
  const out: DayTotal[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const dayBonus = gymDays.has(date) ? bonus : 0;
    const slots = withTraining(baseSlots, dayBonus).slots;
    const dayEntries = entries.filter((e) => e.date === date);
    const dayChecks = checks.filter((c) => c.date === date);
    const withFood = new Set(dayEntries.map((e) => e.slotId));
    const done = slots.filter((s) => withFood.has(s.id) || dayChecks.some((c) => c.slotId === s.id && c.status === 'done'));
    const missed = slots.filter((s) => !withFood.has(s.id) && dayChecks.some((c) => c.slotId === s.id && c.status === 'missed'));
    const eaten = eatenTotal(dayEntries, done);
    out.push({
      date,
      kcal: eaten.kcal,
      protein: eaten.protein,
      done: done.length,
      missed: missed.length,
      slots: slots.length,
      complete: slots.length > 0 && done.length + missed.length >= slots.length,
      color: dayColor({ slots: slots.length, done: done.length, missed: missed.length, kcal: eaten.kcal, norm: (user.goal?.kcal ?? 0) + dayBonus }),
    });
  }
  return out;
}

export async function weightSeries(user: FullUser) {
  const points = await prisma.weighIn.findMany({ where: { userId: user.id }, orderBy: [{ date: 'asc' }, { at: 'asc' }], select: { date: true, weight: true } });
  return trendSeries(points, localDate(user.timezone));
}

// ---------- подстройка нормы ----------
/** Предложение поправить норму или null. Учитывает «Не сейчас» (молчим неделю). */
export async function adjustmentFor(user: FullUser) {
  const g = user.goal;
  if (!g) return null;
  const today = localDate(user.timezone);
  if (user.adjustSnooze && user.adjustSnooze > today) return null;
  // Последняя правка нормы тоже сбрасывает отсчёт: ждём 2 недели, чтобы увидеть эффект.
  const last = await prisma.normChange.findFirst({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } });
  const since = last && last.date > g.startDate ? last.date : g.startDate;
  const [series, intake] = await Promise.all([weightSeries(user), dayTotals(user, addDays(today, -28), addDays(today, -1))]);
  return suggestAdjustment({ kcal: g.kcal, tdee: g.tdee, rate: g.rate, startDate: since, today, series, intake: intake.filter((d) => d.date >= since) });
}

/** Применить новую норму: калории, БЖУ по текущему весу, план приёмов пищи, запись в историю. */
export async function applyNorm(user: FullUser, kcal: number, reason: string, tdee?: number | null) {
  const g = user.goal;
  if (!g) return;
  const today = localDate(user.timezone);
  const series = await weightSeries(user);
  const weight = series.at(-1)?.trend ?? g.startWeight;
  const m = macros(kcal, weight);
  await prisma.$transaction(async (tx) => {
    await tx.goal.update({ where: { userId: user.id }, data: { kcal, ...m, ...(tdee ? { tdee } : {}) } });
    await scaleSlotPlans(tx, user.id, { kcal: g.kcal, protein: g.protein }, { kcal, protein: m.protein });
    await tx.normChange.create({ data: { userId: user.id, date: today, kcalFrom: g.kcal, kcalTo: kcal, reason } });
    // Совет дня пересоберётся с новой нормой.
    await tx.user.update({ where: { id: user.id }, data: { adjustSnooze: null, tipDate: null } });
  });
}

export async function snoozeAdjustment(user: FullUser) {
  await prisma.user.update({ where: { id: user.id }, data: { adjustSnooze: addDays(localDate(user.timezone), 7) } });
}

// ---------- чем добрать ----------
/** Свои гейнеры, частое из «Моего» и запасные варианты. */
export async function snacksFor(user: FullUser): Promise<Snack[]> {
  const [recipes, favs] = await Promise.all([
    prisma.recipe.findMany({ where: { userId: user.id } }),
    prisma.favorite.findMany({ where: { userId: user.id }, orderBy: [{ uses: 'desc' }, { createdAt: 'desc' }], take: 12 }),
  ]);
  return [
    ...recipes.map((r) => ({ name: r.name, kcal: r.kcal, protein: r.protein })),
    ...favs.filter((f) => f.protein >= 10 || f.kcal >= 200).map((f) => ({ name: f.name, kcal: f.kcal, protein: f.protein })),
    ...DEFAULT_SNACKS,
  ];
}

export async function topUpFor(user: FullUser, left: { kcal: number; protein: number }) {
  return topUp(left, await snacksFor(user));
}

// ---------- неделя ----------
/** Сводка за последние 7 дней (включая сегодня) для отчёта и тренера. */
export async function weekStats(user: FullUser) {
  const today = localDate(user.timezone);
  const from = addDays(today, -6);
  const [days, series, workouts, sleep] = await Promise.all([
    dayTotals(user, from, today),
    weightSeries(user),
    prisma.workout.findMany({ where: { userId: user.id, date: { gte: from, lte: today } }, orderBy: { date: 'asc' } }),
    sleepAvg(user.id, from, today),
  ]);
  const logged = days.filter((d) => d.kcal > 0);
  const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
  const slotsTotal = days.reduce((a, d) => a + d.slots, 0);
  const doneTotal = days.reduce((a, d) => a + d.done, 0);
  const trend = new Map(series.map((s) => [s.date, s.trend]));
  const tNow = trend.get(today) ?? null;
  const tWeekAgo = trend.get(addDays(today, -7)) ?? null;
  return {
    from,
    to: today,
    avgKcal: avg(logged.map((d) => d.kcal)),
    avgProtein: avg(logged.map((d) => d.protein)),
    normKcal: user.goal?.kcal ?? 0,
    normProtein: user.goal?.protein ?? 0,
    donePct: slotsTotal ? Math.round((doneTotal / slotsTotal) * 100) : 0,
    green: days.filter((d) => d.color === 'green').length,
    trendNow: tNow,
    weekChange: tNow != null && tWeekAgo != null ? Math.round((tNow - tWeekAgo) * 100) / 100 : null,
    workoutDays: new Set(workouts.map((w) => w.date)).size,
    /** Средний сон за неделю (часы) и сколько ночей отмечено. */
    sleepAvg: sleep.avg,
    sleepNights: sleep.nights,
    days,
  };
}
