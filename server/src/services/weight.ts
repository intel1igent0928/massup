import { prisma } from '../db.js';
import { addDays, daysBetween, paceFor, paceText, trendSeries, weeklyChange } from '../core/calc.js';
import { localDate } from '../core/time.js';
import type { FullUser } from './users.js';
import { dayTotals } from './stats.js';
import { tr } from '../i18n.js';

const r1 = (n: number) => Math.round(n * 10) / 10;

export async function addWeighIn(user: FullUser, weight: number, source: 'manual' | 'photo' | 'bot', photoFileId?: string) {
  const date = localDate(user.timezone);
  // Одно взвешивание в день: повторное за сегодня заменяет прежнее («изменить»).
  const existing = await prisma.weighIn.findFirst({ where: { userId: user.id, date }, orderBy: { at: 'desc' } });
  if (existing) {
    await prisma.weighIn.update({ where: { id: existing.id }, data: { weight: r1(weight), source, photoFileId: photoFileId ?? null, comment: null, at: new Date() } });
  } else {
    await prisma.weighIn.create({ data: { userId: user.id, date, weight: r1(weight), source, photoFileId } });
  }
  return progressSummary(user);
}

/** Сводка по цели: старт → сейчас (по тренду) → цель, темп и комментарий. */
export async function progressSummary(user: FullUser) {
  const points = await prisma.weighIn.findMany({ where: { userId: user.id }, orderBy: [{ date: 'asc' }, { at: 'asc' }], select: { date: true, weight: true, comment: true } });
  const today = localDate(user.timezone);
  const series = trendSeries(points, today);
  const g = user.goal;
  const last = points.at(-1) ?? null;
  const current = series.at(-1)?.trend ?? g?.startWeight ?? null;
  const weekly = weeklyChange(series);
  const recent = points.filter((p) => daysBetween(p.date, today) < 7);
  const avg7 = recent.length ? r1(recent.reduce((a, p) => a + p.weight, 0) / recent.length) : null;
  if (!g || current == null) return null;
  const span = g.targetWeight - g.startWeight;
  const pct = span > 0 ? Math.min(1, Math.max(0, (current - g.startWeight) / span)) : 0;
  const pace = paceFor(weekly, g.rate);
  // Норму недавно поправили — не советуем то же самое ещё раз, ждём эффекта.
  const change = await prisma.normChange.findFirst({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } });
  const recentChange = change && daysBetween(change.date, today) < 14 && pace !== 'on' && pace !== 'unknown' ? change : null;
  return {
    start: g.startWeight,
    startDate: g.startDate,
    target: g.targetWeight,
    targetDate: g.targetDate,
    current: r1(current),
    last: last?.weight ?? null,
    lastDate: last?.date ?? null,
    weighedToday: last?.date === today,
    avg7,
    weekly,
    rate: g.rate,
    pct,
    left: r1(Math.max(0, g.targetWeight - current)),
    daysLeft: Math.max(0, daysBetween(today, g.targetDate)),
    pace,
    paceText: recentChange
      ? tr('{0}. Норму поправили {1}.{2} ({3}{4} ккал), эффект будет виден через 1–2 недели.', paceText(pace, weekly, g.rate).split('.')[0], recentChange.date.slice(8, 10), recentChange.date.slice(5, 7), recentChange.kcalTo > recentChange.kcalFrom ? '+' : '−', Math.abs(recentChange.kcalTo - recentChange.kcalFrom))
      : paceText(pace, weekly, g.rate),
    /** Комментарий тренера к последнему взвешиванию (если оно было за последние 3 дня). */
    comment: last && last.comment && daysBetween(last.date, today) <= 3 ? last.comment : null,
  };
}

/** Данные для экрана «Прогресс»: взвешивания, тренд, план, календарь месяца. */
export async function getProgress(user: FullUser, month: string) {
  const today = localDate(user.timezone);
  const weighIns = await prisma.weighIn.findMany({ where: { userId: user.id }, orderBy: [{ date: 'asc' }, { at: 'asc' }] });
  const series = trendSeries(weighIns, today);
  const g = user.goal;

  const first = `${month}-01`;
  const [y, m] = month.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lastDay = addDays(first, daysInMonth - 1);
  const recentFrom = addDays(today, -13);
  const totals = await dayTotals(user, first < recentFrom ? first : recentFrom, lastDay > today ? lastDay : today);
  const byDate = new Map(totals.map((t) => [t.date, t]));
  const days = [];
  for (let i = 0; i < daysInMonth; i++) {
    const date = addDays(first, i);
    const t = byDate.get(date);
    if (date > today || !t) days.push({ date, color: 'future' as const, kcal: 0 });
    else days.push({ date, color: date === today ? ('today' as const) : t.color, kcal: t.kcal });
  }
  // Калории и белок за 14 дней для графика.
  const recent = totals.filter((t) => t.date >= recentFrom && t.date <= today).map((t) => ({ date: t.date, kcal: t.kcal, protein: t.protein }));

  // Серия зелёных дней подряд (до вчера включительно).
  let streak = 0;
  for (let i = days.length - 1; i >= 0; i--) {
    const d = days[i];
    if (d.color === 'future' || d.color === 'today') continue;
    if (d.color === 'green') streak++;
    else break;
  }

  return {
    today,
    weighIns: weighIns.map((w) => ({ id: w.id, date: w.date, weight: w.weight, source: w.source })).reverse(),
    series,
    plan: g ? { startDate: g.startDate, start: g.startWeight, targetDate: g.targetDate, target: g.targetWeight } : null,
    month,
    days,
    streak,
    recent,
    norm: g ? { kcal: g.kcal, protein: g.protein } : null,
    summary: await progressSummary(user),
  };
}
