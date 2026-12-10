// Telegram-бот: /start, вес и талия текстом, еда текстом или фото (через ИИ), вопросы тренеру,
// кнопки напоминаний и предложения поправить норму.
import { randomUUID } from 'node:crypto';
import { Bot, InlineKeyboard, type Context } from 'grammy';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { hmToMin } from '../core/calc.js';
import { localDate, localHM } from '../core/time.js';
import { ensureUser, setUserLang, type FullUser } from '../services/users.js';
import { addFood, nearestSlot, setSlotStatus, todayLine } from '../services/day.js';
import { progressSummary } from '../services/weight.js';
import { adjustmentFor, applyNorm, snoozeAdjustment } from '../services/stats.js';
import { saveWaist } from '../services/body.js';
import { saveSleep, sleepNote } from '../services/sleep.js';
import { shoppingFor } from '../services/shopping.js';
import { shoppingText } from '../core/shopping.js';
import { markScanSaved, recordBotScan } from '../services/scan.js';
import { aiErrorText, analyzeFood, limitText, readScale, takeAiQuota, type FoodAnalysis, type ImageInput } from '../ai/claude.js';
import { coachChat, isQuestion, weeklyReport, weighInWithComment } from '../ai/coach.js';
import { dec, lang, langFromCode, num, setLang, tr, withLang, type Lang } from '../i18n.js';

const kg = (n: number) => dec(n);

export function parseWeight(text: string): number | null {
  const m = /^\s*(\d{2,3}(?:[.,]\d{1,2})?)\s*(?:кг|kg)?\s*$/i.exec(text);
  if (!m) return null;
  const w = Number(m[1].replace(',', '.'));
  return w >= 30 && w <= 250 ? w : null;
}

/** «талия 78» или «Талия: 79,5 см» → 78 / 79.5 */
export function parseWaist(text: string): number | null {
  const m = /^\s*(?:талия|waist)\s*:?\s*(\d{2,3}(?:[.,]\d)?)\s*(?:см|cm)?\s*$/i.exec(text);
  if (!m) return null;
  const cm = Number(m[1].replace(',', '.'));
  return cm >= 40 && cm <= 200 ? cm : null;
}

/** «сон 7», «спал 7,5 часов», «Сон: 8 ч» → 7 / 7.5 / 8 */
export function parseSleep(text: string): number | null {
  const m = /^\s*(?:сон|спал|sleep|slept)\s*:?\s*(\d{1,2}(?:[.,]\d)?)\s*(?:ч|час|часа|часов|h|hrs?|hours?)?\.?\s*$/i.exec(text);
  if (!m) return null;
  const h = Number(m[1].replace(',', '.'));
  return h >= 2 && h <= 14 ? h : null;
}

/** Кнопки под предложением поправить норму. */
export function adjustKeyboard(delta: number) {
  return new InlineKeyboard().text(tr('✅ {0}{1} ккал', delta > 0 ? '+' : '−', Math.abs(delta)), 'a:ok').text(tr('Не сейчас'), 'a:no');
}

function appKeyboard(label = tr('Открыть MassUp')) {
  return config.webappUrl.startsWith('https://') ? new InlineKeyboard().webApp(label, config.webappUrl) : undefined;
}

async function userOf(ctx: Context): Promise<FullUser> {
  const u = await ensureUser(String(ctx.from!.id), ctx.from!.first_name, ctx.chat ? String(ctx.chat.id) : undefined, ctx.from!.language_code);
  setLang(u.lang);
  return u;
}

/** Кнопка «другой язык» под приветствием. */
function withLangButton(kb: InlineKeyboard | undefined) {
  const k = kb ? kb.row() : new InlineKeyboard();
  return lang() === 'en' ? k.text('🇷🇺 Русский', 'lang:ru') : k.text('🇬🇧 English', 'lang:en');
}

function weightText(w: number, p: Awaited<ReturnType<typeof progressSummary>>) {
  if (!p) return tr('Записал {0} кг ✅', kg(w));
  return tr('Записал {0} кг ✅\nПо тренду {1} кг, до цели {2} кг.\n\n{3}', kg(w), kg(p.current), kg(p.left), p.comment ?? p.paceText);
}

function foodText(r: FoodAnalysis) {
  const lines = r.items.map((i) => tr('• {0}, {1} г: {2} ккал, Б {3} / Ж {4} / У {5}', i.name, Math.round(i.grams), num(i.kcal), Math.round(i.protein), Math.round(i.fat), Math.round(i.carbs)));
  const kcal = r.items.reduce((a, i) => a + i.kcal, 0);
  const protein = r.items.reduce((a, i) => a + i.protein, 0);
  let t = tr('🍽 Посчитал:\n{0}\n\nИтого ≈ {1} ккал ({2}–{3}), белок {4} г.', lines.join('\n'), num(kcal), num(r.kcal_min), num(r.kcal_max), Math.round(protein));
  if (r.comment) t += `\n${r.comment}`;
  if (r.question) t += tr('\n\n❓ {0}\nОтветь на это сообщение, и я пересчитаю.', r.question);
  return t;
}

/** Отчёт за неделю в чат, с кнопками, если пора поправить норму. Используется и планировщиком. */
export async function sendWeeklyReport(api: Bot['api'], u: FullUser) {
  const { text, adjustment } = await weeklyReport(u);
  await api.sendMessage(u.chatId!, adjustment ? `${text}\n\n${adjustment.reason}` : text, adjustment ? { reply_markup: adjustKeyboard(adjustment.delta) } : undefined);
}

export function createBot(token: string) {
  const bot = new Bot(token);
  // Язык ответа: сначала по Telegram, а userOf() поправит на тот, что человек выбрал.
  bot.use((ctx, next) => withLang(langFromCode(ctx.from?.language_code), next));

  async function offerFood(ctx: Context, u: FullUser, r: FoodAnalysis, sourceText: string, scanId?: number) {
    const id = randomUUID().slice(0, 12);
    await prisma.pendingFood.create({ data: { id, userId: u.id, payload: JSON.stringify({ analysis: r, text: sourceText, scanId }) } });
    const slot = await nearestSlot(u.id, hmToMin(localHM(u.timezone)));
    const kb = new InlineKeyboard();
    if (slot) kb.text(tr('✅ Записать в «{0}»', slot.name), `f:ok:${id}:${slot.id}`).row();
    kb.text(slot ? tr('Без приёма') : tr('✅ Записать'), `f:ok:${id}:0`).text(tr('✖ Отмена'), `f:no:${id}`);
    await ctx.reply(foodText(r), { reply_markup: kb });
  }

  async function askCoach(ctx: Context, u: FullUser, text: string) {
    // На бесплатном Gemini тренер выключен: туда не шлём личное.
    if (!config.coachAi) return ctx.reply(tr('Вопросы тренеру сейчас выключены. Пришли, что съел («тарелка плова и 2 нона»), фото еды или вес числом, например 70,4.'), { reply_markup: appKeyboard() });
    if (!(await takeAiQuota(u.id, u.timezone, 'chat'))) return ctx.reply(limitText('chat'));
    await ctx.replyWithChatAction('typing');
    await ctx.reply(await coachChat(u, text));
  }

  const needForm = (ctx: Context) => ctx.reply(tr('Сначала заполни анкету в приложении 👇'), { reply_markup: appKeyboard(tr('Заполнить анкету')) });

  async function sendStart(ctx: Context, u: FullUser) {
    const name = ctx.from?.first_name ?? tr('брат');
    if (!u.onboarded) {
      await ctx.reply(
        tr('Привет, {0}! Я MassUp 💪 Помогу набрать массу, а не живот.\n\nОткрой приложение: пара минут на анкету, и я посчитаю твою норму калорий, белок и план до цели.', name) +
          (appKeyboard() ? '' : tr('\n\n(Кнопка появится, когда в .env будет WEBAPP_URL.)')),
        { reply_markup: withLangButton(appKeyboard(tr('Заполнить анкету'))) },
      );
      return;
    }
    await ctx.reply(tr('С возвращением, {0}!\n{1}\n\nПришли вес числом, фото весов, напиши, что съел{2}.', name, await todayLine(u, localDate(u.timezone)), config.coachAi ? tr(', или задай вопрос') : ''), { reply_markup: appKeyboard() });
  }
  bot.command('start', async (ctx) => sendStart(ctx, await userOf(ctx)));

  const LANG_KB = () => new InlineKeyboard().text('🇷🇺 Русский', 'lang:ru').text('🇬🇧 English', 'lang:en');
  bot.command('language', (ctx) => ctx.reply('Выбери язык 👇\nChoose your language 👇', { reply_markup: LANG_KB() }));
  bot.callbackQuery(/^lang:(ru|en)$/, async (ctx) => {
    const to = ctx.match[1] as Lang;
    const u = await userOf(ctx);
    await setUserLang(u, to);
    setLang(to);
    await ctx.answerCallbackQuery(to === 'en' ? 'English 🇬🇧' : 'Русский 🇷🇺');
    await sendStart(ctx, u);
  });

  bot.command('help', (ctx) =>
    ctx.reply(
      tr('Что я умею:\n') +
        tr('• Пришли число, например 70,4, и я запишу вес\n') +
        tr('• «талия 78» — запишу обхват талии\n') +
        tr('• «сон 7» — запишу, сколько спал\n') +
        tr('• Напиши, что съел: «тарелка плова и 2 куска нона», и я посчитаю КБЖУ\n') +
        tr('• Пришли фото еды или экрана весов, и я распознаю\n') +
        (config.coachAi ? tr('• Задай вопрос: «чем добрать белок?», «почему вес стоит?» — отвечу как тренер\n') : '') +
        tr('• Напоминаю поесть по расписанию: жми ✅, ❌ или ⏰\n\n') +
        tr('/today — сводка за сегодня\n/report — итоги недели\n/shop — список покупок на неделю\n/language — сменить язык'),
      { reply_markup: appKeyboard() },
    ),
  );

  bot.command('today', async (ctx) => {
    const u = await userOf(ctx);
    if (!u.onboarded) return needForm(ctx);
    const p = await progressSummary(u);
    const goal = p ? tr('\nВес по тренду {0} кг, цель {1} кг, осталось {2} кг.\n{3}', kg(p.current), kg(p.target), kg(p.left), p.paceText) : '';
    await ctx.reply(`${await todayLine(u, localDate(u.timezone))}${goal}`, { reply_markup: appKeyboard() });
  });

  bot.command('report', async (ctx) => {
    const u = await userOf(ctx);
    if (!u.onboarded) return needForm(ctx);
    await ctx.replyWithChatAction('typing');
    try {
      await sendWeeklyReport(ctx.api, u);
    } catch (err) {
      console.error(err);
      await ctx.reply(aiErrorText(err, u.timezone));
    }
  });

  bot.command('shop', async (ctx) => {
    const u = await userOf(ctx);
    if (!u.onboarded) return needForm(ctx);
    await ctx.reply(shoppingText((await shoppingFor(u)).groups), { reply_markup: appKeyboard() });
  });

  bot.on('message:text', async (ctx) => {
    const text = ctx.message.text.trim();
    if (text.startsWith('/')) return;
    const u = await userOf(ctx);
    if (!u.onboarded) return needForm(ctx);

    const w = parseWeight(text);
    if (w) {
      await ctx.replyWithChatAction('typing');
      return ctx.reply(weightText(w, await weighInWithComment(u, w, 'bot')));
    }
    const waist = parseWaist(text);
    if (waist) {
      await saveWaist(u, waist);
      return ctx.reply(tr('Записал талию {0} см 📏 Сравнение с весом смотри в «Прогрессе».', kg(waist)), { reply_markup: appKeyboard() });
    }
    const sleep = parseSleep(text);
    if (sleep) {
      const h = await saveSleep(u, sleep);
      return ctx.reply(tr('Записал сон: {0} ч 😴 {1}', String(h).replace(".", ","), sleepNote(h)));
    }

    if (!config.aiEnabled) return ctx.reply(tr('Считать еду и отвечать на вопросы я начну, когда подключишь ИИ. Пока добавляй еду в приложении.'), { reply_markup: appKeyboard() });

    const isReply = ctx.message.reply_to_message?.from?.id === ctx.me.id;
    const last = isReply ? await prisma.pendingFood.findFirst({ where: { userId: u.id }, orderBy: { createdAt: 'desc' } }) : null;
    try {
      // Вопрос (и это не уточнение порции) — сразу к тренеру.
      if (!last && isQuestion(text)) return await askCoach(ctx, u, text);

      if (!(await takeAiQuota(u.id, u.timezone, 'text'))) return ctx.reply(limitText('text'), { reply_markup: appKeyboard() });
      // Ответ на сообщение с подсчётом = уточнение порции.
      let prompt = text;
      if (last) {
        const prev = JSON.parse(last.payload) as { analysis: FoodAnalysis; text: string };
        prompt = tr('Раньше ты оценил так: {0}. Исходное описание: «{1}». Уточнение: «{2}». Пересчитай с учётом уточнения.', JSON.stringify(prev.analysis.items), prev.text || tr('по фото'), text);
      }
      await ctx.replyWithChatAction('typing');
      const r = await analyzeFood({ text: prompt });
      if (r && r.is_food && r.items.length) return await offerFood(ctx, u, r, text);
      // Не еда — значит, человек что-то спрашивает или рассказывает. Отвечает тренер.
      return await askCoach(ctx, u, text);
    } catch (err) {
      console.error(err);
      await ctx.reply(aiErrorText(err, u.timezone));
    }
  });

  bot.on('message:photo', async (ctx) => {
    const u = await userOf(ctx);
    if (!u.onboarded) return needForm(ctx);
    if (!config.aiEnabled) return ctx.reply(tr('Фото я начну понимать, когда подключишь ИИ. Вес можно прислать числом, например 70,4.'));
    if (!(await takeAiQuota(u.id, u.timezone, 'photo'))) return ctx.reply(tr('{0} Вес можно прислать числом, например 70,4.', limitText('photo')), { reply_markup: appKeyboard() });
    await ctx.replyWithChatAction('typing');
    try {
      const photo = ctx.message.photo.at(-1)!;
      const file = await ctx.api.getFile(photo.file_id);
      const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`);
      const image: ImageInput = { mediaType: 'image/jpeg', data: Buffer.from(await res.arrayBuffer()).toString('base64') };
      const caption = ctx.message.caption ?? '';

      // Сначала быстро проверяем, не весы ли это (дешёвая модель), потом считаем еду.
      const scale = /ед|съел|обед|ужин|завтрак/i.test(caption) ? null : await readScale(image);
      if (scale) {
        const kb = new InlineKeyboard().text(tr('✅ Да, {0} кг', kg(scale.weight)), `w:ok:${scale.weight}`).text(tr('✏️ Нет'), 'w:no');
        await ctx.reply(tr('На весах {0} кг, верно?', kg(scale.weight)), { reply_markup: kb });
        return;
      }
      const r = await analyzeFood({ image, text: caption });
      if (!r || !r.is_food || !r.items.length) {
        await ctx.reply(tr('Не вижу тут еды 🤔 Напиши словами, что съел, например: «тарелка плова и 2 куска нона».'));
        return;
      }
      // Снимок сохраняем в историю «Камеры» в приложении.
      const scanId = await recordBotScan(u, image, caption, r).catch((e) => (console.error(e), undefined));
      await offerFood(ctx, u, r, caption, scanId);
    } catch (err) {
      console.error(err);
      await ctx.reply(aiErrorText(err, u.timezone));
    }
  });

  // ----- кнопки под подсчётом еды -----
  bot.callbackQuery(/^f:(ok|no):([\w-]+)(?::(\d+))?$/, async (ctx) => {
    const [, act, id, slot] = ctx.match;
    const u = await userOf(ctx);
    const p = await prisma.pendingFood.findUnique({ where: { id } });
    const original = ctx.callbackQuery.message?.text ?? '';
    if (!p || p.userId !== u.id) return ctx.answerCallbackQuery({ text: tr('Уже неактуально') });
    await prisma.pendingFood.delete({ where: { id } });
    if (act === 'no') {
      await ctx.editMessageText(tr('{0}\n\n✖ Не записал.', original));
      return ctx.answerCallbackQuery();
    }
    const { analysis, scanId } = JSON.parse(p.payload) as { analysis: FoodAnalysis; scanId?: number };
    const date = localDate(u.timezone);
    await addFood(u.id, date, Number(slot) || null, analysis.items, 'ai');
    if (scanId) await markScanSaved(u.id, scanId, Number(slot) || null, date);
    await ctx.editMessageText(tr('{0}\n\n✅ Записал. {1}', original, await todayLine(u, date)));
    await ctx.answerCallbackQuery({ text: tr('Записано ✅') });
  });

  // ----- кнопки под напоминанием -----
  bot.callbackQuery(/^m:(d|x|s):(\d+)$/, async (ctx) => {
    const [, act, idStr] = ctx.match;
    const u = await userOf(ctx);
    const check = await prisma.mealCheck.findUnique({ where: { id: Number(idStr) }, include: { slot: true } });
    if (!check || check.userId !== u.id) return ctx.answerCallbackQuery({ text: tr('Уже неактуально') });
    const original = ctx.callbackQuery.message?.text ?? '';
    if (act === 's') {
      await prisma.mealCheck.update({ where: { id: check.id }, data: { status: 'snoozed', snoozeUntil: new Date(Date.now() + 30 * 60_000) } });
      await ctx.editMessageText(tr('{0}\n\n⏰ Напомню через 30 минут.', original));
      return ctx.answerCallbackQuery({ text: tr('Напомню через 30 минут') });
    }
    await setSlotStatus(u.id, check.slotId, check.date, act === 'd' ? 'done' : 'missed');
    const line = await todayLine(u, check.date);
    await ctx.editMessageText(
      act === 'd'
        ? tr('{0}\n\n✅ Отмечено. {1}\nЕсли съел не по плану, напиши что именно, и я пересчитаю.', original, line)
        : tr('{0}\n\n❌ Пропуск. {1}\nНичего, доберём на следующем приёме.', original, line),
    );
    await ctx.answerCallbackQuery({ text: act === 'd' ? tr('Красава ✅') : tr('Отметил пропуск') });
  });

  // ----- вес по фото -----
  bot.callbackQuery(/^w:ok:(\d+(?:\.\d+)?)$/, async (ctx) => {
    const u = await userOf(ctx);
    const w = Number(ctx.match[1]);
    await ctx.answerCallbackQuery({ text: tr('Записываю…') });
    await ctx.editMessageText(weightText(w, await weighInWithComment(u, w, 'photo')));
  });
  bot.callbackQuery('w:no', async (ctx) => {
    await ctx.editMessageText(tr('Ок, пришли вес числом, например 70,4.'));
    await ctx.answerCallbackQuery();
  });

  // ----- поправить норму (из отчёта за неделю) -----
  bot.callbackQuery('a:ok', async (ctx) => {
    const u = await userOf(ctx);
    const original = ctx.callbackQuery.message?.text ?? '';
    // Пересчитываем заново: со времени отчёта могли прийти новые взвешивания.
    const a = await adjustmentFor(u);
    if (!a) {
      await ctx.editMessageText(tr('{0}\n\nСейчас менять норму уже не нужно 👍', original));
      return ctx.answerCallbackQuery();
    }
    await applyNorm(u, a.kcal, a.reason, a.tdee);
    await ctx.editMessageText(tr('{0}\n\n✅ Новая норма: {1} ккал в день. План приёмов пищи пересчитал.', original, num(a.kcal)));
    await ctx.answerCallbackQuery({ text: tr('Норма обновлена') });
  });
  bot.callbackQuery('a:no', async (ctx) => {
    const u = await userOf(ctx);
    await snoozeAdjustment(u);
    await ctx.editMessageText(tr('{0}\n\nОк, оставляем как есть. Вернусь к этому через неделю.', ctx.callbackQuery.message?.text ?? ''));
    await ctx.answerCallbackQuery();
  });

  bot.catch((err) => console.error('Ошибка в боте:', err.error));
  return bot;
}
