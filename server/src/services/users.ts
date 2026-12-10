import { z } from 'zod';
import type { Goal, User } from '@prisma/client';
import { prisma } from '../db.js';
import { buildPlan, defaultSlots, PLAN_TEXTS, SLOT_NAMES } from '../core/calc.js';
import { isValidTimezone, localDate } from '../core/time.js';
import { SEED_FAVORITES } from '../core/foods.js';
import { langFromCode, relang, tr, type Lang } from '../i18n.js';
import { EXERCISE_NAMES } from '../core/exercises.js';

export type FullUser = User & { goal: Goal | null };

/** Найти или завести человека. Язык нового — по настройкам его Telegram, потом он выберет сам. */
export async function ensureUser(telegramId: string, firstName?: string, chatId?: string, languageCode?: string): Promise<FullUser> {
  return prisma.user.upsert({
    where: { telegramId },
    create: { telegramId, firstName, chatId, lang: langFromCode(languageCode) },
    update: { ...(firstName ? { firstName } : {}), ...(chatId ? { chatId } : {}) },
    include: { goal: true },
  });
}

const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'время в формате ЧЧ:ММ');
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'дата в формате ГГГГ-ММ-ДД');

export const PlanInputSchema = z.object({
  sex: z.enum(['m', 'f']),
  age: z.number().int().min(14).max(80),
  heightCm: z.number().min(120).max(230),
  weight: z.number().min(30).max(250),
  targetWeight: z.number().min(30).max(250),
  targetDate: ymd,
  stepsLevel: z.enum(['low', 'mid', 'high', 'very']),
  workoutsPerWeek: z.number().int().min(0).max(7),
  timezone: z.string().refine(isValidTimezone, 'неизвестный часовой пояс').default('Asia/Tashkent'),
});

export const ProfileSchema = PlanInputSchema.extend({
  morningAppetite: z.boolean(),
  restrictions: z.string().max(300).default(''),
  wakeTime: hm,
  sleepTime: hm,
});
export type ProfileInput = z.infer<typeof ProfileSchema>;

export function previewPlan(input: z.infer<typeof PlanInputSchema>) {
  if (input.targetWeight <= input.weight) throw new UserError(tr('Цель должна быть больше текущего веса: мы набираем массу.'));
  const today = localDate(input.timezone);
  if (input.targetDate <= today) throw new UserError(tr('Дата цели должна быть в будущем.'));
  return buildPlan({ ...input, today });
}

export class UserError extends Error {}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Норма поменялась — пропорционально пересчитываем план каждого приёма пищи. */
export async function scaleSlotPlans(tx: Tx, userId: number, from: { kcal: number; protein: number }, to: { kcal: number; protein: number }) {
  if (from.kcal <= 0) return;
  const k = to.kcal / from.kcal;
  const kp = to.protein / Math.max(1, from.protein);
  const slots = await tx.mealSlot.findMany({ where: { userId } });
  for (const s of slots) {
    await tx.mealSlot.update({
      where: { id: s.id },
      data: { planKcal: Math.round((s.planKcal * k) / 10) * 10, planProtein: Math.round(s.planProtein * kp) },
    });
  }
}

/** Сохраняет профиль и цель, создаёт расписание еды и стартовое «Моё». Гейнер каждый собирает сам, если хочет. */
export async function saveProfile(user: User, input: ProfileInput): Promise<FullUser> {
  const plan = previewPlan(input);
  const today = localDate(input.timezone);
  await prisma.$transaction(async (tx) => {
    const old = await tx.goal.findUnique({ where: { userId: user.id } });
    await tx.user.update({
      where: { id: user.id },
      data: {
        onboarded: true,
        sex: input.sex,
        age: input.age,
        heightCm: input.heightCm,
        stepsLevel: input.stepsLevel,
        workoutsPerWeek: input.workoutsPerWeek,
        morningAppetite: input.morningAppetite,
        restrictions: input.restrictions,
        wakeTime: input.wakeTime,
        sleepTime: input.sleepTime,
        timezone: input.timezone,
      },
    });
    const goalData = {
      startWeight: input.weight,
      startDate: today,
      targetWeight: input.targetWeight,
      targetDate: input.targetDate,
      tdee: plan.tdee,
      kcal: plan.kcal,
      protein: plan.protein,
      fat: plan.fat,
      carbs: plan.carbs,
      rate: plan.rate,
    };
    await tx.goal.upsert({ where: { userId: user.id }, create: { userId: user.id, ...goalData }, update: goalData });
    if (old && old.kcal !== plan.kcal) {
      await tx.normChange.create({ data: { userId: user.id, date: today, kcalFrom: old.kcal, kcalTo: plan.kcal, reason: tr('Новая цель или данные в анкете.') } });
    }

    if (!(await tx.weighIn.findFirst({ where: { userId: user.id, date: today } }))) {
      await tx.weighIn.create({ data: { userId: user.id, date: today, weight: input.weight, source: 'manual' } });
    }

    const slots = await tx.mealSlot.findMany({ where: { userId: user.id } });
    if (!slots.length) {
      const rows = defaultSlots({ ...plan, morningAppetite: input.morningAppetite, wakeTime: input.wakeTime, sleepTime: input.sleepTime });
      await tx.mealSlot.createMany({ data: rows.map((r) => ({ ...r, userId: user.id })) });
    } else if (old && old.kcal > 0) {
      await scaleSlotPlans(tx, user.id, old, plan);
    }

    if (!(await tx.favorite.count({ where: { userId: user.id } }))) {
      await tx.favorite.createMany({ data: SEED_FAVORITES.map((f) => ({ ...f, name: tr(f.name), userId: user.id })) });
    }
  });
  return prisma.user.findUniqueOrThrow({ where: { id: user.id }, include: { goal: true } });
}

export function publicUser(u: FullUser) {
  return {
    firstName: u.firstName,
    onboarded: u.onboarded,
    timezone: u.timezone,
    lang: u.lang,
    profile: {
      sex: u.sex,
      age: u.age,
      heightCm: u.heightCm,
      stepsLevel: u.stepsLevel,
      workoutsPerWeek: u.workoutsPerWeek,
      morningAppetite: u.morningAppetite,
      restrictions: u.restrictions,
      wakeTime: u.wakeTime,
      sleepTime: u.sleepTime,
    },
    settings: { quietFrom: u.quietFrom, quietTo: u.quietTo, weighDays: u.weighDays.split(',').filter(Boolean).map(Number), remindersOn: u.remindersOn, todayHide: u.todayHide.split(',').filter(Boolean) },
    goal: u.goal
      ? {
          startWeight: u.goal.startWeight,
          startDate: u.goal.startDate,
          targetWeight: u.goal.targetWeight,
          targetDate: u.goal.targetDate,
          tdee: u.goal.tdee,
          kcal: u.goal.kcal,
          protein: u.goal.protein,
          fat: u.goal.fat,
          carbs: u.goal.carbs,
          rate: u.goal.rate,
        }
      : null,
  };
}

/**
 * Сменить язык. Наши стандартные названия переводим на новый язык: приёмы пищи и подсказки к ним,
 * стартовое «Моё», упражнения из каталога (и в истории зала, чтобы она не потерялась).
 * То, что человек написал сам, не трогаем.
 */
export async function setUserLang(user: FullUser, to: Lang) {
  await prisma.user.update({ where: { id: user.id }, data: { lang: to } });
  user.lang = to;
  const [slots, favs, mine] = await Promise.all([
    prisma.mealSlot.findMany({ where: { userId: user.id } }),
    prisma.favorite.findMany({ where: { userId: user.id } }),
    prisma.myExercise.findMany({ where: { userId: user.id } }),
  ]);
  const favNames = SEED_FAVORITES.map((f) => f.name);
  await Promise.all([
    ...slots
      .map((s) => ({ s, name: relang(s.name, to, SLOT_NAMES), planText: relang(s.planText, to, PLAN_TEXTS) }))
      .filter((x) => x.name !== x.s.name || x.planText !== x.s.planText)
      .map((x) => prisma.mealSlot.update({ where: { id: x.s.id }, data: { name: x.name, planText: x.planText } })),
    ...favs
      .filter((f) => relang(f.name, to, favNames) !== f.name)
      .map((f) => prisma.favorite.update({ where: { id: f.id }, data: { name: relang(f.name, to, favNames) } })),
  ]);
  for (const e of mine) {
    const name = relang(e.name, to, EXERCISE_NAMES);
    if (name === e.name) continue;
    try {
      await prisma.$transaction([
        prisma.myExercise.update({ where: { id: e.id }, data: { name } }),
        prisma.workout.updateMany({ where: { userId: user.id, exercise: e.name }, data: { exercise: name } }),
      ]);
    } catch {
      /* такое имя уже есть (записывал на обоих языках) — оставляем как было */
    }
  }
}
