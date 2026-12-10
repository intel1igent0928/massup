// Gemini (Google) на бесплатном тарифе. Через него идут только еда (фото и текст) и весы:
// бесплатный тариф Google читает присланное, поэтому личное (вопросы тренеру, фото тела) сюда не шлём.
// Ответ приходит строго в JSON по схеме, потом проверяем его той же схемой zod.
import { ApiError, GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { config } from '../config.js';
import type { ImageInput } from './claude.js';
import { locale, tr } from '../i18n.js';

let client: GoogleGenAI | null = null;
const gemini = () => (client ??= new GoogleGenAI({ apiKey: config.geminiKey }));

/** Бесплатный лимит Google на сегодня закончился у всех моделей (он общий на весь бот). */
export class AiDayLimitError extends Error {
  constructor() {
    super(tr('Бесплатный лимит Gemini на сегодня закончился'));
  }
}

/** 429 с дневной квотой (а не «слишком часто в минуту»). Google пишет это в тексте ошибки: …PerDay… */
const isDayLimit = (err: unknown) => err instanceof ApiError && err.status === 429 && /per\s?day/i.test(err.message);
/** Модели нет (переименовали или выключили) — пробуем следующую. */
const isNoModel = (err: unknown) => err instanceof ApiError && err.status === 404;

/** JSON Schema из zod для Gemini: без служебного поля $schema. */
function jsonSchema(schema: z.ZodType) {
  const { $schema: _, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

type Ask<T> = { system: string; text: string; image?: ImageInput; schema: z.ZodType<T>; maxTokens?: number };

async function ask<T>(model: string, q: Ask<T>): Promise<T | null> {
  const parts = [...(q.image ? [{ inlineData: { mimeType: q.image.mediaType, data: q.image.data } }] : []), { text: q.text }];
  const res = await gemini().models.generateContent({
    model,
    contents: [{ role: 'user', parts }],
    config: {
      systemInstruction: q.system,
      responseMimeType: 'application/json',
      responseJsonSchema: jsonSchema(q.schema),
      maxOutputTokens: q.maxTokens ?? 8192,
      httpOptions: { timeout: 45_000 },
    },
  });
  const raw = res.text;
  if (!raw) return null; // Google заблокировал ответ или прислал пустой
  try {
    const parsed = q.schema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Спросить модели по очереди: у каждой модели свой бесплатный дневной лимит.
 * Кончился у первой — идём ко второй. Кончился у всех — AiDayLimitError.
 */
export async function geminiJson<T>(models: string[], q: Ask<T>): Promise<T | null> {
  let dayLimit = false;
  let last: unknown;
  for (const model of [...new Set(models)]) {
    try {
      return await ask(model, q);
    } catch (err) {
      if (isDayLimit(err)) dayLimit = true;
      else if (!isNoModel(err)) throw err;
      last = err;
    }
  }
  if (dayLimit) throw new AiDayLimitError();
  throw last;
}

/** Понятный текст ошибки Gemini или null, если ошибка не от Gemini. */
export function geminiErrorText(err: unknown, resetAt: string): string | null {
  if (err instanceof AiDayLimitError) return tr('Бесплатный лимит ИИ на сегодня закончился 😔 Он обновится {0}. А пока добавь еду вручную или из «Моего».', resetAt);
  if (!(err instanceof ApiError)) return null;
  if (err.status === 429) return tr('ИИ сейчас занят, попробуй через минуту.');
  if ([400, 401, 403].includes(err.status) && /api.?key/i.test(err.message)) return tr('Ключ ИИ не подошёл. Проверь GEMINI_API_KEY в настройках сервера.');
  return tr('ИИ сейчас недоступен, попробуй позже или введи вручную.');
}

/** Когда обновится бесплатный лимит Google: в полночь по Калифорнии. Время показываем по часовому поясу человека. */
export function geminiResetAt(timezone?: string): string {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const minsLeft = 24 * 60 - (get('hour') * 60 + get('minute'));
  if (!timezone) return tr('через {0} ч', Math.max(1, Math.round(minsLeft / 60)));
  const at = new Date(now.getTime() + minsLeft * 60_000);
  try {
    return tr('в {0}', new Intl.DateTimeFormat(locale(), { timeZone: timezone, hour: '2-digit', minute: '2-digit' }).format(at));
  } catch {
    return tr('через {0} ч', Math.max(1, Math.round(minsLeft / 60)));
  }
}
