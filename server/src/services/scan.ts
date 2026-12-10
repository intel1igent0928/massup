// «Камера»: фото или описание еды → ИИ считает (если что-то неясно, переспрашивает) →
// ты выбираешь приём пищи → еда записывается в день, а снимок остаётся в истории.
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { FoodScan } from '@prisma/client';
import { prisma } from '../db.js';
import { deleteFile, getFile, putFile } from '../storage.js';
import { localDate } from '../core/time.js';
import { analyzeFood, type FoodAnalysis, type FoodQA, type ImageInput } from '../ai/claude.js';
import { addFood, getDay, type FoodItemInput } from './day.js';
import { UserError, type FullUser } from './users.js';
import { tr } from '../i18n.js';

/** Сколько раз ИИ может переспросить про одну тарелку. Дальше считает как есть. */
export const MAX_QUESTIONS = 2;
/** Сколько снимков показываем в истории. */
const HISTORY = 60;

// Лежат рядом с фото тела (photos/<id>/food), поэтому удаляются вместе с аккаунтом.
const scanKey = (userId: number, file: string) => `photos/${userId}/food/${file}`;
/** Старые записи хранили только имя файла. */
const scanRef = (userId: number, file: string) => (file.includes('/') ? file : scanKey(userId, file));
const saveImage = (userId: number, image: ImageInput) => putFile(scanKey(userId, `${randomUUID()}.${EXT[image.mediaType]}`), Buffer.from(image.data, 'base64'), image.mediaType);
const EXT: Record<ImageInput['mediaType'], string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const MIME: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

const r1 = (n: number) => Math.round(n * 10) / 10;
const totals = (items: { kcal: number; protein: number }[]) => ({
  kcal: Math.round(items.reduce((s, i) => s + i.kcal, 0)),
  protein: r1(items.reduce((s, i) => s + i.protein, 0)),
});

export type ScanStatus = 'asking' | 'ready' | 'saved';

/** Как снимок видит приложение. */
export function scanView(s: FoodScan) {
  const result = s.result ? (JSON.parse(s.result) as FoodAnalysis) : null;
  const asking = s.status === 'asking' && Boolean(result?.question);
  return {
    id: s.id,
    createdAt: s.createdAt.toISOString(),
    date: s.date,
    hasPhoto: Boolean(s.file),
    text: s.text,
    status: s.status as ScanStatus,
    question: asking ? result!.question : '',
    options: asking ? (result!.options ?? []).slice(0, 4) : [],
    qa: JSON.parse(s.qa) as FoodQA[],
    analysis: result ? { isFood: result.is_food, items: result.items, kcalMin: result.kcal_min, kcalMax: result.kcal_max, comment: result.comment } : null,
    slotName: s.slotName,
    savedDate: s.savedDate,
    kcal: s.kcal,
    protein: s.protein,
  };
}
export type ScanView = ReturnType<typeof scanView>;

async function findScan(userId: number, id: number) {
  const s = await prisma.foodScan.findFirst({ where: { id, userId } });
  if (!s) throw new UserError(tr('Этого снимка уже нет в истории.'));
  return s;
}

async function imageOf(s: FoodScan): Promise<ImageInput | undefined> {
  if (!s.file) return undefined;
  const ext = path.extname(s.file).slice(1);
  const buf = await getFile(scanRef(s.userId, s.file));
  return buf ? { mediaType: (MIME[ext] ?? 'image/jpeg') as ImageInput['mediaType'], data: buf.toString('base64') } : undefined;
}

/** Спросить ИИ и сохранить ответ. Вопрос остаётся, только если это еда и лимит вопросов не исчерпан. */
async function analyze(s: FoodScan, image: ImageInput | undefined, qa: FoodQA[]) {
  const r = await analyzeFood({ text: s.text, image, qa });
  if (!r) throw new UserError(tr('ИИ не смог разобрать. Попробуй описать словами.'));
  const asks = r.is_food && r.items.length > 0 && Boolean(r.question.trim()) && qa.length < MAX_QUESTIONS;
  if (!asks) {
    r.question = '';
    r.options = [];
  }
  const t = totals(r.is_food ? r.items : []);
  const saved = await prisma.foodScan.update({
    where: { id: s.id },
    data: { result: JSON.stringify(r), qa: JSON.stringify(qa), status: asks ? 'asking' : 'ready', kcal: t.kcal, protein: t.protein },
  });
  return scanView(saved);
}

/** Новый снимок: сохраняем фото и сразу считаем. Если ИИ упал, ничего не остаётся. */
export async function startScan(user: FullUser, input: { image?: ImageInput; text?: string }) {
  const file = input.image ? await saveImage(user.id, input.image) : null;
  const s = await prisma.foodScan.create({ data: { userId: user.id, date: localDate(user.timezone), file, text: input.text?.slice(0, 500) ?? '' } });
  try {
    return await analyze(s, input.image, []);
  } catch (err) {
    await deleteScan(user.id, s.id);
    throw err;
  }
}

/** Ответ на вопрос ИИ. Пустой ответ = «не знаю, считай как есть». */
export async function answerScan(user: FullUser, id: number, answer: string) {
  const s = await findScan(user.id, id);
  if (s.status !== 'asking' || !s.result) return scanView(s);
  const a = answer.trim().slice(0, 200);
  if (!a) return scanView(await prisma.foodScan.update({ where: { id: s.id }, data: { status: 'ready' } }));
  const prev = JSON.parse(s.result) as FoodAnalysis;
  const qa = [...(JSON.parse(s.qa) as FoodQA[]), { q: prev.question, a }];
  return analyze(s, await imageOf(s), qa);
}

/** Записать в приём пищи. items — то, что ты оставил и поправил. */
export async function saveScan(user: FullUser, id: number, input: { slotId: number | null; date: string; items: FoodItemInput[] }) {
  const s = await findScan(user.id, id);
  await addFood(user.id, input.date, input.slotId, input.items, 'ai');
  const slot = input.slotId != null ? await prisma.mealSlot.findFirst({ where: { id: input.slotId, userId: user.id } }) : null;
  const prev = s.result ? (JSON.parse(s.result) as FoodAnalysis) : null;
  const items = input.items.map((i) => ({ name: i.name.slice(0, 120), grams: i.grams ?? 0, kcal: Math.round(i.kcal), protein: r1(i.protein), fat: r1(i.fat), carbs: r1(i.carbs) }));
  const result: FoodAnalysis = { is_food: true, kcal_min: 0, kcal_max: 0, comment: '', ...prev, items, question: '', options: [] };
  const t = totals(items);
  const saved = await prisma.foodScan.update({
    where: { id: s.id },
    data: { status: 'saved', slotName: slot?.name ?? null, savedDate: input.date, result: JSON.stringify(result), kcal: t.kcal, protein: t.protein },
  });
  return { scan: scanView(saved), day: await getDay(user, input.date) };
}

export async function listScans(userId: number) {
  const rows = await prisma.foodScan.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: HISTORY });
  return rows.map(scanView);
}

export async function scanPhoto(userId: number, id: number) {
  const s = await prisma.foodScan.findFirst({ where: { id, userId } });
  if (!s?.file) return null;
  const ext = path.extname(s.file).slice(1);
  const buf = await getFile(scanRef(userId, s.file));
  return buf ? { buf, type: MIME[ext] ?? 'image/jpeg' } : null;
}

/** Убрать из истории. Еда, которую уже записал в день, остаётся. */
export async function deleteScan(userId: number, id: number) {
  const s = await prisma.foodScan.findFirst({ where: { id, userId } });
  if (!s) return;
  await prisma.foodScan.delete({ where: { id: s.id } });
  if (s.file) await deleteFile(scanRef(userId, s.file));
}

/** Фото из бота тоже попадает в историю (уже посчитанное). */
export async function recordBotScan(user: FullUser, image: ImageInput, text: string, r: FoodAnalysis) {
  const file = await saveImage(user.id, image);
  const t = totals(r.items);
  const s = await prisma.foodScan.create({
    data: { userId: user.id, date: localDate(user.timezone), file, text: text.slice(0, 500), result: JSON.stringify(r), status: 'ready', kcal: t.kcal, protein: t.protein },
  });
  return s.id;
}

/** Бот записал еду с фото — отмечаем снимок в истории. */
export async function markScanSaved(userId: number, id: number, slotId: number | null, date: string) {
  const slot = slotId != null ? await prisma.mealSlot.findFirst({ where: { id: slotId, userId } }) : null;
  await prisma.foodScan.updateMany({ where: { id, userId }, data: { status: 'saved', slotName: slot?.name ?? null, savedDate: date } });
}
