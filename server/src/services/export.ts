// Экспорт данных в CSV (открывается в Excel и Google Таблицах).
import { prisma } from '../db.js';
import { localDate } from '../core/time.js';
import { dayTotals } from './stats.js';
import type { FullUser } from './users.js';

/** Одна ячейка CSV: кавычки, если внутри точка с запятой, кавычка или перенос строки. */
export function cell(v: unknown): string {
  const s = v == null ? '' : typeof v === 'number' ? String(v).replace('.', ',') : String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Разделитель «;» и BOM — так русский Excel сразу открывает файл правильно. */
export function toCsv(header: string[], rows: unknown[][]): string {
  return '﻿' + [header, ...rows].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';
}

export async function exportFiles(user: FullUser) {
  const today = localDate(user.timezone);
  const [weighIns, foods, waists, workouts, sleeps] = await Promise.all([
    prisma.weighIn.findMany({ where: { userId: user.id }, orderBy: [{ date: 'asc' }, { at: 'asc' }] }),
    prisma.foodEntry.findMany({ where: { userId: user.id }, orderBy: { at: 'asc' }, include: { slot: true } }),
    prisma.waist.findMany({ where: { userId: user.id }, orderBy: { date: 'asc' } }),
    prisma.workout.findMany({ where: { userId: user.id }, orderBy: [{ date: 'asc' }, { at: 'asc' }] }),
    prisma.sleep.findMany({ where: { userId: user.id } }),
  ]);
  const first = [weighIns[0]?.date, foods[0]?.date, user.goal?.startDate].filter(Boolean).sort()[0] ?? today;
  const days = await dayTotals(user, first, today);
  const weightBy = new Map(weighIns.map((w) => [w.date, w.weight]));
  const waistBy = new Map(waists.map((w) => [w.date, w.cm]));
  const gymDays = new Set(workouts.map((w) => w.date));
  const sleepBy = new Map(sleeps.map((s) => [s.date, s.hours]));

  return [
    {
      name: 'massup-days.csv',
      csv: toCsv(
        ['Дата', 'Вес, кг', 'Съедено, ккал', 'Белок, г', 'Норма, ккал', 'Поел приёмов', 'Пропустил', 'День', 'Зал', 'Талия, см', 'Сон, ч'],
        days.map((d) => [
          d.date,
          weightBy.get(d.date) ?? '',
          d.kcal || '',
          d.protein || '',
          user.goal?.kcal ?? '',
          d.done,
          d.missed,
          { green: 'по плану', yellow: 'почти', red: 'недобор', none: '' }[d.color],
          gymDays.has(d.date) ? 'да' : '',
          waistBy.get(d.date) ?? '',
          sleepBy.get(d.date) ?? '',
        ]),
      ),
    },
    {
      name: 'massup-food.csv',
      csv: toCsv(
        ['Дата', 'Приём', 'Что', 'Граммы', 'Ккал', 'Белки', 'Жиры', 'Углеводы', 'Источник'],
        foods.map((f) => [f.date, f.slot?.name ?? '', f.name, f.grams ?? '', f.kcal, f.protein, f.fat, f.carbs, f.source]),
      ),
    },
    {
      name: 'massup-gym.csv',
      csv: toCsv(['Дата', 'Упражнение', 'Вес, кг', 'Повторы', 'Подходы'], workouts.map((w) => [w.date, w.exercise, w.weight, w.reps, w.sets])),
    },
  ];
}
