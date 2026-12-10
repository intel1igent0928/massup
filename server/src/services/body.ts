// Этап 5: тренировки, талия, фото тела.
import { randomUUID } from 'node:crypto';
import { prisma } from '../db.js';
import { deleteFile, deleteFolder, getFile, putFile } from '../storage.js';
import { nextTarget, waistNote } from '../core/adapt.js';
import { localDate } from '../core/time.js';
import { weightSeries } from './stats.js';
import type { FullUser } from './users.js';

import { EXERCISE_CATALOG, exerciseName } from '../core/exercises.js';
import { tr } from '../i18n.js';

/**
 * Свои упражнения по порядку. В первый раз берём те, что уже записывал:
 * если ещё ничего не записывал, список пустой и человек выбирает сам из каталога.
 */
export async function myExercises(user: FullUser) {
  if (!user.gymSetup) {
    const done = await prisma.workout.findMany({ where: { userId: user.id }, distinct: ['exercise'], select: { exercise: true } });
    await prisma.$transaction([
      ...done.map((d, i) => prisma.myExercise.upsert({ where: { userId_name: { userId: user.id, name: d.exercise } }, create: { userId: user.id, name: d.exercise, sort: i }, update: {} })),
      prisma.user.update({ where: { id: user.id }, data: { gymSetup: true } }),
    ]);
    user.gymSetup = true;
  }
  const rows = await prisma.myExercise.findMany({ where: { userId: user.id }, orderBy: [{ sort: 'asc' }, { id: 'asc' }] });
  return rows.map((r) => r.name);
}

/** Сохранить свой список целиком (добавил, убрал, поменял порядок). */
export async function setMyExercises(userId: number, names: string[]) {
  const list = [...new Set(names.map(exerciseName).filter(Boolean))].slice(0, 40);
  await prisma.$transaction([
    prisma.myExercise.deleteMany({ where: { userId, name: { notIn: list } } }),
    ...list.map((name, sort) => prisma.myExercise.upsert({ where: { userId_name: { userId, name } }, create: { userId, name, sort }, update: { sort } })),
    prisma.user.update({ where: { id: userId }, data: { gymSetup: true } }),
  ]);
}

// ---------- тренировки ----------
/** Упражнения за день + для каждого: что было в прошлый раз и что делать сегодня. */
export async function workoutDay(user: FullUser, date: string) {
  const [today, history] = await Promise.all([
    prisma.workout.findMany({ where: { userId: user.id, date }, orderBy: { at: 'asc' } }),
    prisma.workout.findMany({ where: { userId: user.id, date: { lt: date } }, orderBy: { date: 'desc' } }),
  ]);
  const lastBy = new Map<string, (typeof history)[number]>();
  for (const w of history) if (!lastBy.has(w.exercise)) lastBy.set(w.exercise, w);
  const mine = await myExercises(user);
  const tip = (exercise: string) => {
    const last = lastBy.get(exercise);
    return last ? { last: { date: last.date, weight: last.weight, reps: last.reps, sets: last.sets }, next: nextTarget(last) } : { last: null, next: null };
  };
  return {
    date,
    items: today.map((w) => ({ id: w.id, exercise: w.exercise, weight: w.weight, reps: w.reps, sets: w.sets, ...tip(w.exercise) })),
    exercises: mine.map((name) => ({ name, ...tip(name) })),
    catalog: EXERCISE_CATALOG.map((g) => ({ name: tr(g.name), items: g.items.map((x) => tr(x)) })),
  };
}

export async function saveWorkout(userId: number, date: string, w: { exercise: string; weight: number; reps: number; sets: number }) {
  w = { ...w, exercise: exerciseName(w.exercise) };
  // Записал новое упражнение — оно сразу попадает в «мои».
  const last = await prisma.myExercise.findFirst({ where: { userId }, orderBy: { sort: 'desc' } });
  await prisma.myExercise.upsert({ where: { userId_name: { userId, name: w.exercise } }, create: { userId, name: w.exercise, sort: (last?.sort ?? -1) + 1 }, update: {} });
  await prisma.workout.upsert({
    where: { userId_date_exercise: { userId, date, exercise: w.exercise } },
    create: { userId, date, ...w },
    update: { weight: w.weight, reps: w.reps, sets: w.sets },
  });
}

/** Прогресс по силовым: первый и последний рабочий вес в каждом упражнении. */
export async function strength(userId: number) {
  const rows = await prisma.workout.findMany({ where: { userId }, orderBy: { date: 'asc' } });
  const by = new Map<string, typeof rows>();
  for (const r of rows) by.set(r.exercise, [...(by.get(r.exercise) ?? []), r]);
  return [...by.entries()]
    .map(([exercise, list]) => ({
      exercise,
      first: { date: list[0].date, weight: list[0].weight, reps: list[0].reps },
      last: { date: list[list.length - 1].date, weight: list[list.length - 1].weight, reps: list[list.length - 1].reps },
      sessions: list.length,
    }))
    .sort((a, b) => b.sessions - a.sessions);
}

// ---------- тело: талия и фото ----------
/** Все файлы человека лежат под photos/<id>/ — так их легко удалить вместе с аккаунтом. */
const userFolder = (userId: number) => `photos/${userId}`;
/** Старые записи хранили только имя файла. */
const bodyRef = (userId: number, file: string) => (file.includes('/') ? file : `${userFolder(userId)}/${file}`);

export async function bodyData(user: FullUser) {
  const [waists, photos, series, lifts] = await Promise.all([
    prisma.waist.findMany({ where: { userId: user.id }, orderBy: { date: 'asc' } }),
    prisma.bodyPhoto.findMany({ where: { userId: user.id }, orderBy: { date: 'asc' } }),
    weightSeries(user),
    strength(user.id),
  ]);
  const trend = new Map(series.map((s) => [s.date, s.trend]));
  const today = localDate(user.timezone);
  const month = today.slice(0, 7);
  return {
    waists: waists.map((w) => ({ id: w.id, date: w.date, cm: w.cm })),
    waistNote: waistNote(waists, (d) => trend.get(d) ?? null),
    waistDue: !waists.some((w) => w.date.startsWith(month)),
    photos: photos.map((p) => ({ id: p.id, date: p.date })),
    lifts,
  };
}

export async function saveWaist(user: FullUser, cm: number) {
  const date = localDate(user.timezone);
  await prisma.waist.upsert({ where: { userId_date: { userId: user.id, date } }, create: { userId: user.id, date, cm }, update: { cm } });
}

/** Сохраняет JPEG (только байты фото, без имени файла от пользователя). */
export async function savePhoto(user: FullUser, jpeg: Buffer) {
  const file = await putFile(`${userFolder(user.id)}/${randomUUID()}.jpg`, jpeg);
  return prisma.bodyPhoto.create({ data: { userId: user.id, date: localDate(user.timezone), file } });
}

export async function readPhoto(userId: number, id: number) {
  const p = await prisma.bodyPhoto.findFirst({ where: { id, userId } });
  if (!p) return null;
  return getFile(bodyRef(userId, p.file));
}

export async function deletePhoto(userId: number, id: number) {
  const p = await prisma.bodyPhoto.findFirst({ where: { id, userId } });
  if (!p) return;
  await prisma.bodyPhoto.delete({ where: { id: p.id } });
  await deleteFile(bodyRef(userId, p.file));
}

/** Удаление аккаунта: все записи (каскадом) и папка с фото. */
export async function deleteAccount(userId: number) {
  await prisma.user.delete({ where: { id: userId } });
  await deleteFolder(userFolder(userId));
}
