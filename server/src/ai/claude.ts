// ИИ: еда по фото или тексту → КБЖУ, фото весов → вес.
// Работает на Claude или на бесплатном Gemini (см. config.aiProvider и gemini.ts).
// Ответы приходят строго в формате JSON (structured outputs), поэтому их не надо «выковыривать» из текста.
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { localDate } from '../core/time.js';
import { geminiErrorText, geminiJson, geminiResetAt } from './gemini.js';
import { lang, tr } from '../i18n.js';

/** Еда и чат — умная модель, весы — быстрая и дешёвая (как в ТЗ). */
export const FOOD_MODEL = 'claude-sonnet-5-5';
export const SCALE_MODEL = 'claude-haiku-5-5';

let client: Anthropic | null = null;
export const ai = () => (client ??= new Anthropic());

export type ImageInput = { mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'; data: string };

/** 'data:image/jpeg;base64,....' → { mediaType, data } */
export function parseDataUrl(url: string): ImageInput | null {
  const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(url);
  return m ? { mediaType: m[1] as ImageInput['mediaType'], data: m[2] } : null;
}

export const FoodAnalysisSchema = z.object({
  is_food: z.boolean(),
  items: z.array(
    z.object({
      name: z.string(),
      grams: z.number(),
      kcal: z.number(),
      protein: z.number(),
      fat: z.number(),
      carbs: z.number(),
    }),
  ),
  kcal_min: z.number(),
  kcal_max: z.number(),
  question: z.string(),
  /** Готовые варианты ответа на вопрос, чтобы ответить одним нажатием. */
  options: z.array(z.string()),
  comment: z.string(),
});
/** Вопрос ИИ и твой ответ (уточнение порции). */
export type FoodQA = { q: string; a: string };
export type FoodAnalysis = z.infer<typeof FoodAnalysisSchema>;

const FOOD_SYSTEM = `Ты считаешь калории для человека, который набирает мышечную массу. Чаще всего это обычная домашняя еда, в том числе узбекская: плов, лагман, шурпа, манты, самса, нон (лепёшка), а ещё каши, яйца, мясо, салаты, молочное, протеиновые коктейли.

По фото или описанию найди каждое блюдо и оцени для съеденной порции: вес в граммах, калории, белки, жиры и углеводы.

Правила:
- Названия по-русски и коротко: «Плов», «Нон, 2 куска», «Чай с сахаром».
- Порцию оценивай по тарелке, ложкам и хлебу рядом. Слова «тарелка», «кусок», «пиала» понимай как обычную домашнюю порцию.
- Считай реалистично для домашней узбекской кухни: плов жирный, около 190 ккал на 100 г; нон около 270 ккал на 100 г.
- kcal_min и kcal_max — честный диапазон калорий для всего приёма пищи.
- Если от ответа заметно зависят калории (больше чем на 150 ккал): размер порции, сколько кусков, жирное ли мясо, на масле ли, что внутри — задай в question ОДИН короткий вопрос, например «Это полная тарелка или половина?», и дай в options 2–4 коротких варианта ответа по 1–3 слова («Полная», «Половина», «С добавкой»). Даже когда спрашиваешь, заполни items своей лучшей оценкой. Если всё ясно, question — пустая строка, options — пустой список.
- comment — одна короткая дружеская фраза по делу (например, сколько тут белка и чем добрать). Без нравоучений и без стыда.
- Если на фото нет еды или текст не про еду: is_food = false, items пустой, остальные числа 0.`;

/** Еда по тексту и/или фото. Возвращает null, если модель отказалась отвечать. */
export async function analyzeFood(input: { text?: string; image?: ImageInput; qa?: FoodQA[] }): Promise<FoodAnalysis | null> {
  if (config.aiFake) return fakeFood(input.qa ?? []);
  let text = input.text?.trim()
    ? `Что я съел: ${input.text.trim()}`
    : 'Оцени еду на фото.';
  if (input.qa?.length) {
    text += '\n\nЯ уже ответил на твои вопросы:\n' + input.qa.map((x) => `— ${x.q}\n  Ответ: ${x.a}`).join('\n');
    text += '\nПересчитай с учётом ответов. ' + (input.qa.length >= 2 ? 'Больше ничего не спрашивай: question — пустая строка, options — пустой список.' : 'Спроси ещё только если без этого ошибка будет больше 150 ккал.');
  }
  if (config.aiProvider === 'gemini') {
    return geminiJson([config.geminiModel, config.geminiLiteModel], { system: FOOD_SYSTEM + aiLangNote(), text, image: input.image, schema: FoodAnalysisSchema });
  }

  const content = input.image
    ? [
        { type: 'image' as const, source: { type: 'base64' as const, media_type: input.image.mediaType, data: input.image.data } },
        { type: 'text' as const, text },
      ]
    : [{ type: 'text' as const, text }];

  const res = await ai().beta.messages.parse({
    model: FOOD_MODEL,
    max_tokens: 8000,
    // Если модель откажется (почти невозможно для еды), сервер сам повторит запрос на запасной модели.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: input.image ? 'medium' : 'low', format: betaZodOutputFormat(FoodAnalysisSchema) },
    system: FOOD_SYSTEM + aiLangNote(),
    messages: [{ role: 'user', content }],
  });
  if (res.stop_reason === 'refusal') return null;
  return res.parsed_output ?? null;
}

const ScaleSchema = z.object({
  is_scale: z.boolean(),
  weight: z.number(),
  unit: z.enum(['kg', 'lb']),
  confidence: z.number(),
});

/** Человек выбрал английский: просим ИИ писать всё, что он увидит, по-английски. */
export const aiLangNote = () =>
  lang() === 'en' ? '\n\nОтвечай по-английски: всё, что увидит человек (названия блюд, вопрос, варианты ответа, комментарий, любой текст), пиши на английском.' : '';

const SCALE_SYSTEM = `На фото должен быть дисплей напольных весов. Прочитай число на дисплее.
unit — "kg", если на дисплее явно не написано lb. confidence от 0 до 1 — насколько ты уверен в цифрах.
Если это не весы или число не разобрать: is_scale = false, weight = 0, confidence = 0.`;

/** Фото весов → вес в кг. null, если на фото не весы или число не разобрать. */
export async function readScale(image: ImageInput): Promise<{ weight: number; confidence: number } | null> {
  const r = config.aiProvider === 'gemini'
    ? await geminiJson([config.geminiLiteModel, config.geminiModel], { system: SCALE_SYSTEM, text: 'Какой вес на весах?', image, schema: ScaleSchema, maxTokens: 2048 })
    : await claudeScale(image);
  if (!r || !r.is_scale || !(r.weight > 0)) return null;
  const kg = r.unit === 'lb' ? r.weight * 0.4536 : r.weight;
  if (kg < 30 || kg > 250) return null;
  return { weight: Math.round(kg * 10) / 10, confidence: Math.max(0, Math.min(1, r.confidence)) };
}

async function claudeScale(image: ImageInput) {
  const res = await ai().messages.parse({
    model: SCALE_MODEL,
    max_tokens: 2000,
    output_config: { effort: 'low', format: zodOutputFormat(ScaleSchema) },
    system: SCALE_SYSTEM,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } },
          { type: 'text', text: 'Какой вес на весах?' },
        ],
      },
    ],
  });
  if (res.stop_reason === 'refusal') return null;
  return res.parsed_output;
}

/** Дневной лимит запросов к ИИ на человека, чтобы не улетели деньги. true — можно. */
export async function takeAiQuota(userId: number, timezone: string, kind: 'photo' | 'text' | 'chat'): Promise<boolean> {
  const date = localDate(timezone);
  const limit = kind === 'photo' ? config.aiPhotoLimit : kind === 'chat' ? config.aiChatLimit : config.aiTextLimit;
  const row = await prisma.aiUsage.upsert({
    where: { userId_date_kind: { userId, date, kind } },
    create: { userId, date, kind, count: 1 },
    update: { count: { increment: 1 } },
  });
  return row.count <= limit;
}

/** Что сказать, когда дневной лимит человека закончился. */
export function limitText(kind: 'photo' | 'text' | 'chat'): string {
  if (kind === 'photo') return tr('На сегодня лимит фото закончился ({0} в день). Завтра снова можно, а пока добавь еду вручную или из «Моего».', config.aiPhotoLimit);
  if (kind === 'text') return tr('На сегодня лимит ИИ закончился ({0} запросов в день). Добавь еду вручную или из «Моего».', config.aiTextLimit);
  return tr('На сегодня лимит вопросов тренеру закончился. Завтра продолжим 💪');
}

/** Понятный текст ошибки для человека, без технических подробностей. timezone — чтобы сказать, когда обновится бесплатный лимит. */
export function aiErrorText(err: unknown, timezone?: string): string {
  const g = geminiErrorText(err, geminiResetAt(timezone));
  if (g) return g;
  if (err instanceof Anthropic.AuthenticationError) return tr('Ключ ИИ не подошёл. Проверь ANTHROPIC_API_KEY в настройках сервера.');
  if (err instanceof Anthropic.RateLimitError) return tr('ИИ сейчас перегружен, попробуй через минуту.');
  if (err instanceof Anthropic.APIError) return tr('ИИ сейчас недоступен, попробуй позже или введи вручную.');
  return tr('Не получилось посчитать. Попробуй ещё раз или введи вручную.');
}

/** Тестовый режим (AI_FAKE=1): всегда «плов», первый раз спрашивает про порцию. Цифры выдуманные. */
function fakeFood(qa: FoodQA[]): FoodAnalysis {
  const a = qa.at(-1)?.a.toLowerCase() ?? '';
  const k = /полов/.test(a) ? 0.5 : /добав|больш/.test(a) ? 1.4 : 1;
  const r = (n: number) => Math.round(n * 10) / 10;
  const items = [
    { name: tr('Плов'), grams: 350 * k, kcal: 665 * k, protein: r(22 * k), fat: r(30 * k), carbs: r(75 * k) },
    { name: tr('Нон, 1 кусок'), grams: 100, kcal: 270, protein: 9, fat: 3, carbs: 52 },
    { name: tr('Салат с маслом'), grams: 120, kcal: 110, protein: 1.5, fat: 9, carbs: 5 },
  ];
  const total = items.reduce((s, i) => s + i.kcal, 0);
  const ask = qa.length === 0;
  return {
    is_food: true,
    items,
    kcal_min: Math.round(total * 0.85),
    kcal_max: Math.round(total * 1.15),
    question: ask ? tr('Это полная тарелка плова или половина?') : '',
    options: ask ? [tr('Полная'), tr('Половина'), tr('Большая, с добавкой')] : [],
    comment: tr('Тестовый режим без ИИ: цифры выдуманные, это только проверка камеры.'),
  };
}
