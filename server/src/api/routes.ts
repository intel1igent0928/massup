// REST API для Mini App. Каждый запрос подписан initData от Telegram (см. auth.ts).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { validateInitData } from '../auth.js';
import { isValidTimezone, localDate, localHM } from '../core/time.js';
import { basicPlan, hmToMin } from '../core/calc.js';
import { INGREDIENTS, isKnownIngredient, recipeTotals } from '../core/foods.js';
import { ensureUser, PlanInputSchema, previewPlan, ProfileSchema, publicUser, saveProfile, setUserLang, UserError, type FullUser } from '../services/users.js';
import { addFood, deleteFood, getDay, setSlotStatus } from '../services/day.js';
import { getProgress, progressSummary } from '../services/weight.js';
import { adjustmentFor, applyNorm, snoozeAdjustment, topUpFor } from '../services/stats.js';
import { bodyData, deleteAccount, deletePhoto, readPhoto, savePhoto, saveWaist, saveWorkout, setMyExercises, workoutDay } from '../services/body.js';
import { exportFiles } from '../services/export.js';
import { saveSleep, sleepNote, sleepOn } from '../services/sleep.js';
import { sendShopping, shoppingFor } from '../services/shopping.js';
import { answerScan, deleteScan, listScans, saveScan, scanPhoto, startScan } from '../services/scan.js';
import { aiErrorText, analyzeFood, limitText, parseDataUrl, readScale, takeAiQuota } from '../ai/claude.js';
import { chatHistory, coachChat, comparePhotos, dailyTip, weighInWithComment } from '../ai/coach.js';
import { getBotApi } from '../bot/botApi.js';
import { InputFile } from 'grammy';
import { isLang, tr, trIn, withLang, type Lang } from '../i18n.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: FullUser;
    /** Язык ответа: из заголовка x-lang (приложение) или из профиля. */
    lang: Lang;
  }
}

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Что можно спрятать на «Сегодня». */
const TODAY_PARTS = ['tip', 'sleep', 'goal', 'hint', 'gym'] as const;
const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const FoodItem = z.object({
  name: z.string().min(1).max(120),
  grams: z.number().min(0).max(5000).nullable().optional(),
  kcal: z.number().min(0).max(10000),
  protein: z.number().min(0).max(1000),
  fat: z.number().min(0).max(1000),
  carbs: z.number().min(0).max(2000),
});

function body<T extends z.ZodType>(schema: T, req: FastifyRequest): z.infer<T> {
  const r = schema.safeParse(req.body);
  if (!r.success) throw new UserError(tr('Проверь данные: ') + r.error.issues.map((i) => tr(i.message)).join('; '));
  return r.data;
}

const idParam = (req: FastifyRequest) => Number((req.params as { id: string }).id);

async function authenticate(req: FastifyRequest, reply: FastifyReply) {
  const header = req.headers.authorization ?? '';
  const asked = req.headers['x-lang'];
  req.lang = isLang(asked) ? asked : 'ru';
  if (config.devLogin && header === 'dev') {
    req.user = await ensureUser(config.devTelegramId, 'Тест', undefined, req.lang);
  } else {
    const tg = header.startsWith('tma ') ? validateInitData(header.slice(4), config.botToken) : null;
    if (!tg) return reply.code(401).send({ error: trIn(req.lang, 'Открой приложение через бота в Telegram.') });
    req.user = await ensureUser(String(tg.id), tg.first_name, undefined, tg.language_code);
  }
  if (!isLang(asked) && isLang(req.user.lang)) req.lang = req.user.lang;
}

export async function apiRoutes(app: FastifyInstance) {
  app.decorateRequest('user', null as unknown as FullUser);
  app.decorateRequest('lang', 'ru');
  // Каждый ответ — на языке человека: tr() внутри обработчика узнаёт язык сам.
  app.addHook('onRoute', (route) => {
    const handler = route.handler;
    route.handler = function (req, reply) {
      return withLang(req.lang, () => handler.call(this, req, reply));
    };
  });
  app.addHook('preHandler', authenticate);
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof UserError) return reply.code(400).send({ error: err.message });
    app.log.error(err);
    return reply.code(500).send({ error: trIn(req.lang, 'Что-то сломалось на сервере. Попробуй ещё раз.') });
  });

  app.post('/lang', async (req) => {
    const b = body(z.object({ lang: z.enum(['ru', 'en']) }), req);
    await setUserLang(req.user, b.lang);
    return { ok: true };
  });

  const today = (u: FullUser) => localDate(u.timezone);

  // ---------- профиль и цель ----------
  app.get('/me', async (req) => {
    const last = await prisma.weighIn.findFirst({ where: { userId: req.user.id }, orderBy: [{ date: 'desc' }, { at: 'desc' }], select: { weight: true } });
    return {
      user: publicUser(req.user),
      aiEnabled: config.aiEnabled,
      aiProvider: config.aiFake && !config.aiEnabled ? 'fake' : config.aiProvider,
      cameraAi: config.aiEnabled || config.aiFake,
      coachAi: config.coachAi,
      photoLimit: config.aiPhotoLimit,
      today: today(req.user),
      lastWeight: last?.weight ?? null,
    };
  });

  app.post('/plan/preview', async (req) => previewPlan(body(PlanInputSchema, req)));

  app.post('/profile', async (req) => {
    const u = await saveProfile(req.user, body(ProfileSchema, req));
    return { user: publicUser(u) };
  });

  app.put('/settings', async (req) => {
    const s = body(
      z.object({
        timezone: z.string().refine(isValidTimezone).optional(),
        quietFrom: hm.optional(),
        quietTo: hm.optional(),
        weighDays: z.array(z.number().int().min(1).max(7)).optional(),
        remindersOn: z.boolean().optional(),
        todayHide: z.array(z.enum(TODAY_PARTS)).optional(),
      }),
      req,
    );
    const u = await prisma.user.update({
      where: { id: req.user.id },
      data: { ...s, weighDays: s.weighDays ? [...new Set(s.weighDays)].sort().join(',') : undefined, todayHide: s.todayHide ? [...new Set(s.todayHide)].join(',') : undefined },
      include: { goal: true },
    });
    return { user: publicUser(u) };
  });

  // ---------- день ----------
  app.get('/today', async (req) => {
    const q = req.query as { date?: string };
    const date = q.date && ymd.safeParse(q.date).success ? q.date : today(req.user);
    const isToday = date === today(req.user);
    const [day, progress, adjust, gym, sleepHours] = await Promise.all([
      getDay(req.user, date),
      progressSummary(req.user),
      isToday ? adjustmentFor(req.user) : null,
      prisma.workout.findMany({ where: { userId: req.user.id, date }, orderBy: { at: 'asc' }, select: { exercise: true, weight: true, reps: true, sets: true } }),
      sleepOn(req.user.id, date),
    ]);
    // Вечером, если не добрал, подсказываем, чем закрыть норму.
    const evening = isToday && hmToMin(localHM(req.user.timezone)) >= 17 * 60;
    const hint = evening ? await topUpFor(req.user, { kcal: day.norm.kcal - day.eaten.kcal, protein: day.norm.protein - day.eaten.protein }) : null;
    const sleep = sleepHours != null ? { hours: sleepHours, note: sleepNote(sleepHours) } : null;
    return { day, progress, adjust, gym, hint: hint?.text ?? null, sleep };
  });

  // ---------- сон ----------
  app.post('/sleep', async (req) => {
    const b = body(z.object({ hours: z.number().min(2).max(14), date: ymd.optional() }), req);
    const hours = await saveSleep(req.user, b.hours, b.date);
    return { hours, note: sleepNote(hours) };
  });

  // ---------- список покупок ----------
  app.get('/shopping', async (req) => shoppingFor(req.user));
  app.post('/shopping/send', async (req) => ({ sent: await sendShopping(req.user) }));

  app.post('/slots/:id/status', async (req) => {
    const b = body(z.object({ date: ymd, status: z.enum(['pending', 'done', 'missed']) }), req);
    if (!(await setSlotStatus(req.user.id, idParam(req), b.date, b.status))) throw new UserError(tr('Такого приёма пищи нет.'));
    return getDay(req.user, b.date);
  });

  // Базовые подсказки к приёмам (обычные продукты) — чтобы вернуть их одним нажатием.
  app.get('/slots/basic', async (req) => {
    const slots = await prisma.mealSlot.findMany({ where: { userId: req.user.id } });
    return { texts: Object.fromEntries(slots.map((s) => [s.name, basicPlan(s.name, req.user.morningAppetite)]).filter(([, t]) => t)) };
  });

  app.get('/slots', async (req) => prisma.mealSlot.findMany({ where: { userId: req.user.id }, orderBy: { time: 'asc' } }));

  app.put('/slots', async (req) => {
    const list = body(
      z.array(
        z.object({
          id: z.number().int().optional(),
          name: z.string().min(1).max(40),
          time: hm,
          planText: z.string().max(200).default(''),
          planKcal: z.number().int().min(0).max(5000),
          planProtein: z.number().int().min(0).max(300),
          enabled: z.boolean(),
        }),
      ).max(12),
      req,
    );
    const uid = req.user.id;
    const keep = list.filter((s) => s.id).map((s) => s.id!);
    await prisma.$transaction(async (tx) => {
      await tx.mealSlot.deleteMany({ where: { userId: uid, id: { notIn: keep } } });
      for (const s of list) {
        const { id, ...data } = s;
        if (id) await tx.mealSlot.updateMany({ where: { id, userId: uid }, data });
        else await tx.mealSlot.create({ data: { ...data, userId: uid } });
      }
    });
    return prisma.mealSlot.findMany({ where: { userId: uid }, orderBy: { time: 'asc' } });
  });

  // ---------- вес ----------
  app.post('/weight', async (req) => {
    const b = body(z.object({ weight: z.number().min(30).max(250), source: z.enum(['manual', 'photo']).default('manual') }), req);
    return { progress: await weighInWithComment(req.user, b.weight, b.source) };
  });

  app.delete('/weight/:id', async (req) => {
    await prisma.weighIn.deleteMany({ where: { id: idParam(req), userId: req.user.id } });
    return { ok: true };
  });

  app.get('/progress', async (req) => {
    const q = req.query as { month?: string };
    const month = q.month && /^\d{4}-\d{2}$/.test(q.month) ? q.month : today(req.user).slice(0, 7);
    return getProgress(req.user, month);
  });

  // ---------- еда ----------
  app.post('/food', async (req) => {
    const b = body(
      z.object({ date: ymd, slotId: z.number().int().nullable(), items: z.array(FoodItem).min(1).max(20), source: z.string().max(20).default('manual') }),
      req,
    );
    await addFood(req.user.id, b.date, b.slotId, b.items, b.source);
    return getDay(req.user, b.date);
  });

  app.delete('/food/:id', async (req) => {
    const date = await deleteFood(req.user.id, idParam(req));
    if (!date) throw new UserError(tr('Запись не найдена.'));
    return getDay(req.user, date);
  });

  app.get('/favorites', async (req) => prisma.favorite.findMany({ where: { userId: req.user.id }, orderBy: [{ uses: 'desc' }, { createdAt: 'desc' }] }));

  app.post('/favorites', async (req) => {
    const f = body(FoodItem, req);
    return prisma.favorite.create({ data: { ...f, grams: f.grams ?? null, kcal: Math.round(f.kcal), userId: req.user.id } });
  });

  app.post('/favorites/:id/use', async (req) => {
    await prisma.favorite.updateMany({ where: { id: idParam(req), userId: req.user.id }, data: { uses: { increment: 1 } } });
    return { ok: true };
  });

  app.delete('/favorites/:id', async (req) => {
    await prisma.favorite.deleteMany({ where: { id: idParam(req), userId: req.user.id } });
    return { ok: true };
  });

  // ---------- гейнеры и рецепты ----------
  app.get('/ingredients', async () => INGREDIENTS.map((i) => ({ ...i, name: tr(i.name), unit: i.unit && { ...i.unit, label: tr(i.unit.label) } })));

  const RecipeBody = z.object({
    name: z.string().min(1).max(60),
    ingredients: z.array(z.object({ id: z.string().refine(isKnownIngredient), grams: z.number().min(1).max(2000) })).min(1).max(15),
  });
  const recipeView = (r: { id: number; name: string; ingredients: string; kcal: number; protein: number; fat: number; carbs: number }) => ({
    ...r,
    ingredients: JSON.parse(r.ingredients) as { id: string; grams: number }[],
  });

  app.get('/recipes', async (req) => (await prisma.recipe.findMany({ where: { userId: req.user.id }, orderBy: { createdAt: 'asc' } })).map(recipeView));

  app.post('/recipes', async (req) => {
    const b = body(RecipeBody, req);
    const t = recipeTotals(b.ingredients);
    const r = await prisma.recipe.create({
      data: { userId: req.user.id, name: b.name, ingredients: JSON.stringify(b.ingredients), kcal: t.kcal, protein: t.protein, fat: t.fat, carbs: t.carbs },
    });
    return recipeView(r);
  });

  app.put('/recipes/:id', async (req) => {
    const b = body(RecipeBody, req);
    const t = recipeTotals(b.ingredients);
    await prisma.recipe.updateMany({
      where: { id: idParam(req), userId: req.user.id },
      data: { name: b.name, ingredients: JSON.stringify(b.ingredients), kcal: t.kcal, protein: t.protein, fat: t.fat, carbs: t.carbs },
    });
    return { ok: true };
  });

  app.delete('/recipes/:id', async (req) => {
    await prisma.recipe.deleteMany({ where: { id: idParam(req), userId: req.user.id } });
    return { ok: true };
  });

  // ---------- ИИ ----------
  app.post('/ai/food', async (req, reply) => {
    if (!config.aiEnabled) return reply.code(400).send({ error: tr('ИИ не подключён. Нужен ключ ИИ на сервере, а пока добавь еду вручную.') });
    const b = body(z.object({ text: z.string().max(500).optional(), image: z.string().max(8_000_000).optional() }), req);
    const image = b.image ? parseDataUrl(b.image) : undefined;
    if (!b.text?.trim() && !image) throw new UserError(tr('Напиши, что съел, или пришли фото.'));
    if (!(await takeAiQuota(req.user.id, req.user.timezone, image ? 'photo' : 'text'))) throw new UserError(limitText(image ? 'photo' : 'text'));
    try {
      const result = await analyzeFood({ text: b.text, image: image ?? undefined });
      if (!result) throw new UserError(tr('ИИ не смог разобрать. Попробуй описать словами.'));
      return result;
    } catch (err) {
      if (err instanceof UserError) throw err;
      req.log.error(err);
      throw new UserError(aiErrorText(err, req.user.timezone));
    }
  });

  // ---------- камера: фото еды → вопрос ИИ → запись в приём → история ----------
  /** Ошибки ИИ превращаем в понятный текст. */
  async function viaAi<T>(req: FastifyRequest, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if (err instanceof UserError) throw err;
      req.log.error(err);
      throw new UserError(aiErrorText(err, req.user.timezone));
    }
  }

  app.get('/scans', async (req) => ({ scans: await listScans(req.user.id) }));

  app.post('/scans', async (req, reply) => {
    if (!config.aiEnabled && !config.aiFake) return reply.code(400).send({ error: tr('ИИ не подключён. Нужен ключ в .env на сервере, а пока добавляй еду вручную.') });
    const b = body(z.object({ text: z.string().max(500).optional(), image: z.string().max(8_000_000).optional() }), req);
    const image = b.image ? parseDataUrl(b.image) : null;
    if (b.image && !image) throw new UserError(tr('Не получилось прочитать фото. Попробуй ещё раз.'));
    if (!b.text?.trim() && !image) throw new UserError(tr('Сфоткай еду или напиши, что съел.'));
    if (!(await takeAiQuota(req.user.id, req.user.timezone, image ? 'photo' : 'text'))) throw new UserError(limitText(image ? 'photo' : 'text'));
    return viaAi(req, () => startScan(req.user, { image: image ?? undefined, text: b.text?.trim() }));
  });

  // Уточнения не тратят дневной лимит: их не больше двух на одну тарелку.
  app.post('/scans/:id/answer', async (req) => {
    const b = body(z.object({ answer: z.string().max(200).default('') }), req);
    return viaAi(req, () => answerScan(req.user, idParam(req), b.answer));
  });

  app.post('/scans/:id/save', async (req) => {
    const b = body(z.object({ date: ymd, slotId: z.number().int().nullable(), items: z.array(FoodItem).min(1).max(20) }), req);
    return saveScan(req.user, idParam(req), b);
  });

  app.get('/scans/:id/photo', async (req, reply) => {
    const p = await scanPhoto(req.user.id, idParam(req));
    if (!p) return reply.code(404).send({ error: tr('Фото не найдено') });
    return reply.type(p.type).header('Cache-Control', 'private, max-age=86400').send(p.buf);
  });

  app.delete('/scans/:id', async (req) => {
    await deleteScan(req.user.id, idParam(req));
    return { ok: true };
  });

  app.post('/ai/weight', async (req, reply) => {
    if (!config.aiEnabled) return reply.code(400).send({ error: tr('ИИ не подключён. Введи вес вручную.') });
    const b = body(z.object({ image: z.string().max(8_000_000) }), req);
    const image = parseDataUrl(b.image);
    if (!image) throw new UserError(tr('Не получилось прочитать фото.'));
    if (!(await takeAiQuota(req.user.id, req.user.timezone, 'photo'))) throw new UserError(tr('На сегодня лимит фото закончился ({0} в день). Введи вес вручную.', config.aiPhotoLimit));
    try {
      const r = await readScale(image);
      if (!r) throw new UserError(tr('Не вижу цифр на весах. Сфоткай экран ближе или введи вручную.'));
      return r;
    } catch (err) {
      if (err instanceof UserError) throw err;
      req.log.error(err);
      throw new UserError(aiErrorText(err, req.user.timezone));
    }
  });

  // ---------- ИИ-тренер ----------
  /** Вопросы тренеру и сравнение фото тела работают только на Claude (на бесплатном Gemini выключены). */
  const needCoach = (reply: FastifyReply) =>
    reply.code(400).send({ error: config.aiEnabled ? tr('Вопросы тренеру сейчас выключены. Еду ИИ считает в «Камере».') : tr('ИИ не подключён. Нужен ключ ИИ на сервере (см. README).') });

  app.get('/coach', async (req) => ({ messages: await chatHistory(req.user.id), aiEnabled: config.coachAi }));

  app.post('/coach', async (req, reply) => {
    if (!config.coachAi) return needCoach(reply);
    const b = body(z.object({ text: z.string().trim().min(1).max(1000) }), req);
    if (!(await takeAiQuota(req.user.id, req.user.timezone, 'chat'))) throw new UserError(tr('На сегодня лимит сообщений тренеру закончился. Завтра продолжим 💪'));
    try {
      return { reply: await coachChat(req.user, b.text) };
    } catch (err) {
      req.log.error(err);
      throw new UserError(aiErrorText(err, req.user.timezone));
    }
  });

  app.delete('/coach', async (req) => {
    await prisma.coachMessage.deleteMany({ where: { userId: req.user.id } });
    return { ok: true };
  });

  app.get('/coach/tip', async (req) => ({ tip: await dailyTip(req.user) }));

  // ---------- подстройка нормы ----------
  app.post('/norm/adjust', async (req) => {
    const b = body(z.object({ action: z.enum(['apply', 'snooze']) }), req);
    if (b.action === 'snooze') {
      await snoozeAdjustment(req.user);
      return { ok: true };
    }
    const a = await adjustmentFor(req.user);
    if (!a) throw new UserError(tr('Сейчас менять норму не нужно.'));
    await applyNorm(req.user, a.kcal, a.reason, a.tdee);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id }, include: { goal: true } });
    return { user: publicUser(u) };
  });

  app.get('/norm/history', async (req) =>
    prisma.normChange.findMany({ where: { userId: req.user.id }, orderBy: { createdAt: 'desc' }, take: 20, select: { date: true, kcalFrom: true, kcalTo: true, reason: true } }),
  );

  // ---------- тренировки ----------
  app.get('/workouts', async (req) => {
    const q = req.query as { date?: string };
    return workoutDay(req.user, q.date && ymd.safeParse(q.date).success ? q.date : today(req.user));
  });

  app.put('/workouts', async (req) => {
    const b = body(
      z.object({ date: ymd, exercise: z.string().trim().min(1).max(40), weight: z.number().min(0).max(500), reps: z.number().int().min(1).max(100), sets: z.number().int().min(1).max(20) }),
      req,
    );
    await saveWorkout(req.user.id, b.date, b);
    return workoutDay(req.user, b.date);
  });

  // Свои упражнения целиком: что выбрал из каталога и что вписал сам.
  app.put('/exercises', async (req) => {
    const b = body(z.object({ date: ymd, names: z.array(z.string().trim().min(1).max(40)).max(40) }), req);
    await setMyExercises(req.user.id, b.names);
    return workoutDay(req.user, b.date);
  });

  app.delete('/workouts/:id', async (req) => {
    const w = await prisma.workout.findFirst({ where: { id: idParam(req), userId: req.user.id } });
    if (!w) throw new UserError(tr('Запись не найдена.'));
    await prisma.workout.delete({ where: { id: w.id } });
    return workoutDay(req.user, w.date);
  });

  // ---------- тело: талия и фото ----------
  app.get('/body', async (req) => bodyData(req.user));

  app.post('/waist', async (req) => {
    const b = body(z.object({ cm: z.number().min(40).max(200) }), req);
    await saveWaist(req.user, Math.round(b.cm * 10) / 10);
    return bodyData(req.user);
  });

  app.delete('/waist/:id', async (req) => {
    await prisma.waist.deleteMany({ where: { id: idParam(req), userId: req.user.id } });
    return bodyData(req.user);
  });

  app.post('/photos', async (req) => {
    const b = body(z.object({ image: z.string().max(8_000_000) }), req);
    const img = parseDataUrl(b.image);
    if (!img || img.mediaType !== 'image/jpeg') throw new UserError(tr('Не получилось прочитать фото.'));
    await savePhoto(req.user, Buffer.from(img.data, 'base64'));
    return bodyData(req.user);
  });

  app.get('/photos/:id', async (req, reply) => {
    const buf = await readPhoto(req.user.id, idParam(req));
    if (!buf) return reply.code(404).send({ error: tr('Фото не найдено') });
    return reply.type('image/jpeg').header('Cache-Control', 'private, max-age=86400').send(buf);
  });

  app.delete('/photos/:id', async (req) => {
    await deletePhoto(req.user.id, idParam(req));
    return bodyData(req.user);
  });

  app.post('/photos/compare', async (req, reply) => {
    if (!config.coachAi) return needCoach(reply);
    const b = body(z.object({ a: z.number().int(), b: z.number().int() }), req);
    const rows = await prisma.bodyPhoto.findMany({ where: { userId: req.user.id, id: { in: [b.a, b.b] } } });
    const pa = rows.find((r) => r.id === b.a);
    const pb = rows.find((r) => r.id === b.b);
    const [fa, fb] = await Promise.all([readPhoto(req.user.id, b.a), readPhoto(req.user.id, b.b)]);
    if (!pa || !pb || !fa || !fb) throw new UserError(tr('Фото не найдены.'));
    if (!(await takeAiQuota(req.user.id, req.user.timezone, 'photo'))) throw new UserError(tr('На сегодня лимит фото закончился.'));
    try {
      const jpeg = (buf: Buffer) => ({ mediaType: 'image/jpeg' as const, data: buf.toString('base64') });
      return { reply: await comparePhotos(req.user, { date: pa.date, image: jpeg(fa) }, { date: pb.date, image: jpeg(fb) }) };
    } catch (err) {
      req.log.error(err);
      throw new UserError(aiErrorText(err, req.user.timezone));
    }
  });

  // ---------- мои данные ----------
  app.post('/export', async (req) => {
    const files = await exportFiles(req.user);
    const bot = getBotApi();
    if (bot && req.user.chatId) {
      for (const f of files) await bot.sendDocument(req.user.chatId, new InputFile(Buffer.from(f.csv, 'utf8'), f.name));
      return { sent: true, files: [] };
    }
    return { sent: false, files };
  });

  // «Сбросить»: анкета начнётся с первого экрана (язык, цель, вес). Записи — вес, еда, зал — остаются.
  app.post('/reset', async (req) => {
    const u = await prisma.user.update({ where: { id: req.user.id }, data: { onboarded: false }, include: { goal: true } });
    return { user: publicUser(u) };
  });

  app.delete('/account', async (req) => {
    await deleteAccount(req.user.id);
    return { ok: true };
  });
}
