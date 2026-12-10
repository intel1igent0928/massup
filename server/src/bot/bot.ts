// Telegram-бот: /start, вес и талия текстом, еда текстом или фото (через ИИ), вопросы тренеру,
// кнопки напоминаний и предложения поправить норму.
import { randomUUID } from 'node:crypto';
import { Bot, InlineKeyboard, type Context } from 'grammy';
import { prisma } from '../db.js';
import { config } from '../config.js';
import { hmToMin } from '../core/calc.js';
import { localDate, localHM } from '../core/time.js';
import { ensureUser, type FullUser } from '../services/users.js';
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

const kg = (n: number) => n.toFixed(1).replace('.', ',');
const num = (n: number) => Math.round(n).toLocaleString('ru-RU');

export function parseWeight(text: string): number | null {
  const m = /^\s*(\d{2,3}(?:[.,]\d{1,2})?)\s*(?:кг|kg)?\s*$/i.exec(text);
  if (!m) return null;
  const w = Number(m[1].replace(',', '.'));
  return w >= 30 && w <= 250 ? w : null;
}

/** «талия 78» или «Талия: 79,5 см» → 78 / 79.5 */
export function parseWaist(text: string): number | null {
  const m = /^\s*талия\s*:?\s*(\d{2,3}(?:[.,]\d)?)\s*(?:см)?\s*$/i.exec(text);
  if (!m) return null;
  const cm = Number(m[1].replace(',', '.'));
  return cm >= 40 && cm <= 200 ? cm : null;
}

/** «сон 7», «спал 7,5 часов», «Сон: 8 ч» → 7 / 7.5 / 8 */
export function parseSleep(text: string): number | null {
  const m = /^\s*(?:сон|спал)\s*:?\s*(\d{1,2}(?:[.,]\d)?)\s*(?:ч|час|часа|часов)?\.?\s*$/i.exec(text);
  if (!m) return null;
  const h = Number(m[1].replace(',', '.'));
  return h >= 2 && h <= 14 ? h : null;
}

/** Кнопки под предложением поправить норму. */
export function adjustKeyboard(delta: number) {
  return new InlineKeyboard().text(`✅ ${delta > 0 ? '+' : '−'}${Math.abs(delta)} ккал`, 'a:ok').text('Не сейчас', 'a:no');
}

function appKeyboard(label = 'Открыть MassUp') {
  return config.webappUrl.startsWith('https://') ? new InlineKeyboard().webApp(label, config.webappUrl) : undefined;
}

async function userOf(ctx: Context): Promise<FullUser> {
  return ensureUser(String(ctx.from!.id), ctx.from!.first_name, ctx.chat ? String(ctx.chat.id) : undefined);
}

function weightText(w: number, p: Awaited<ReturnType<typeof progressSummary>>) {
  if (!p) return `Записал ${kg(w)} кг ✅`;
  return `Записал ${kg(w)} кг ✅\nПо тренду ${kg(p.current)} кг, до цели ${kg(p.left)} кг.\n\n${p.comment ?? p.paceText}`;
}

function foodText(r: FoodAnalysis) {
  const lines = r.items.map((i) => `• ${i.name}, ${Math.round(i.grams)} г: ${num(i.kcal)} ккал, Б ${Math.round(i.protein)} / Ж ${Math.round(i.fat)} / У ${Math.round(i.carbs)}`);
  const kcal = r.items.reduce((a, i) => a + i.kcal, 0);
  const protein = r.items.reduce((a, i) => a + i.protein, 0);
  let t = `🍽 Посчитал:\n${lines.join('\n')}\n\nИтого ≈ ${num(kcal)} ккал (${num(r.kcal_min)}–${num(r.kcal_max)}), белок ${Math.round(protein)} г.`;
  if (r.comment) t += `\n${r.comment}`;
  if (r.question) t += `\n\n❓ ${r.question}\nОтветь на это сообщение, и я пересчитаю.`;
  return t;
}

/** Отчёт за неделю в чат, с кнопками, если пора поправить норму. Используется и планировщиком. */
export async function sendWeeklyReport(api: Bot['api'], u: FullUser) {
  const { text, adjustment } = await weeklyReport(u);
  await api.sendMessage(u.chatId!, adjustment ? `${text}\n\n${adjustment.reason}` : text, adjustment ? { reply_markup: adjustKeyboard(adjustment.delta) } : undefined);
}

export function createBot(token: string) {
  const bot = new Bot(token);

  async function offerFood(ctx: Context, u: FullUser, r: FoodAnalysis, sourceText: string, scanId?: number) {
    const id = randomUUID().slice(0, 12);
    await prisma.pendingFood.create({ data: { id, userId: u.id, payload: JSON.stringify({ analysis: r, text: sourceText, scanId }) } });
    const slot = await nearestSlot(u.id, hmToMin(localHM(u.timezone)));
    const kb = new InlineKeyboard();
    if (slot) kb.text(`✅ Записать в «${slot.name}»`, `f:ok:${id}:${slot.id}`).row();
    kb.text(slot ? 'Без приёма' : '✅ Записать', `f:ok:${id}:0`).text('✖ Отмена', `f:no:${id}`);
    await ctx.reply(foodText(r), { reply_markup: kb });
  }

  async function askCoach(ctx: Context, u: FullUser, text: string) {
    // На бесплатном Gemini тренер выключен: туда не шлём личное.
    if (!config.coachAi) return ctx.reply('Вопросы тренеру сейчас выключены. Пришли, что съел («тарелка плова и 2 нона»), фото еды или вес числом, например 70,4.', { reply_markup: appKeyboard() });
    if (!(await takeAiQuota(u.id, u.timezone, 'chat'))) return ctx.reply(limitText('chat'));
    await ctx.replyWithChatAction('typing');
    await ctx.reply(await coachChat(u, text));
  }

  const needForm = (ctx: Context) => ctx.reply('Сначала заполни анкету в приложении 👇', { reply_markup: appKeyboard('Заполнить анкету') });

  bot.command('start', async (ctx) => {
    const u = await userOf(ctx);
    const name = ctx.from?.first_name ?? 'брат';
    if (!u.onboarded) {
      await ctx.reply(
        `Привет, ${name}! Я MassUp 💪 Помогу набрать массу, а не живот.\n\nОткрой приложение: пара минут на анкету, и я посчитаю твою норму калорий, белок и план до цели.` +
          (appKeyboard() ? '' : '\n\n(Кнопка появится, когда в .env будет WEBAPP_URL.)'),
        { reply_markup: appKeyboard('Заполнить анкету') },
      );
      return;
    }
    await ctx.reply(`С возвращением, ${name}!\n${await todayLine(u, localDate(u.timezone))}\n\nПришли вес числом, фото весов, напиши, что съел${config.coachAi ? ', или задай вопрос' : ''}.`, { reply_markup: appKeyboard() });
  });

  bot.command('help', (ctx) =>
    ctx.reply(
      'Что я умею:\n' +
        '• Пришли число, например 70,4, и я запишу вес\n' +
        '• «талия 78» — запишу обхват талии\n' +
        '• «сон 7» — запишу, сколько спал\n' +
        '• Напиши, что съел: «тарелка плова и 2 куска нона», и я посчитаю КБЖУ\n' +
        '• Пришли фото еды или экрана весов, и я распознаю\n' +
        (config.coachAi ? '• Задай вопрос: «чем добрать белок?», «почему вес стоит?» — отвечу как тренер\n' : '') +
        '• Напоминаю поесть по расписанию: жми ✅, ❌ или ⏰\n\n' +
        '/today — сводка за сегодня\n/report — итоги недели\n/shop — список покупок на неделю',
      { reply_markup: appKeyboard() },
    ),
  );

  bot.command('today', async (ctx) => {
    const u = await userOf(ctx);
    if (!u.onboarded) return needForm(ctx);
    const p = await progressSummary(u);
    const goal = p ? `\nВес по тренду ${kg(p.current)} кг, цель ${kg(p.target)} кг, осталось ${kg(p.left)} кг.\n${p.paceText}` : '';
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
      return ctx.reply(`Записал талию ${kg(waist)} см 📏 Сравнение с весом смотри в «Прогрессе».`, { reply_markup: appKeyboard() });
    }
    const sleep = parseSleep(text);
    if (sleep) {
      const h = await saveSleep(u, sleep);
      return ctx.reply(`Записал сон: ${String(h).replace(".", ",")} ч 😴 ${sleepNote(h)}`);
    }

    if (!config.aiEnabled) return ctx.reply('Считать еду и отвечать на вопросы я начну, когда подключишь ИИ. Пока добавляй еду в приложении.', { reply_markup: appKeyboard() });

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
        prompt = `Раньше ты оценил так: ${JSON.stringify(prev.analysis.items)}. Исходное описание: «${prev.text || 'по фото'}». Уточнение: «${text}». Пересчитай с учётом уточнения.`;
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
    if (!config.aiEnabled) return ctx.reply('Фото я начну понимать, когда подключишь ИИ. Вес можно прислать числом, например 70,4.');
    if (!(await takeAiQuota(u.id, u.timezone, 'photo'))) return ctx.reply(`${limitText('photo')} Вес можно прислать числом, например 70,4.`, { reply_markup: appKeyboard() });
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
        const kb = new InlineKeyboard().text(`✅ Да, ${kg(scale.weight)} кг`, `w:ok:${scale.weight}`).text('✏️ Нет', 'w:no');
        await ctx.reply(`На весах ${kg(scale.weight)} кг, верно?`, { reply_markup: kb });
        return;
      }
      const r = await analyzeFood({ image, text: caption });
      if (!r || !r.is_food || !r.items.length) {
        await ctx.reply('Не вижу тут еды 🤔 Напиши словами, что съел, например: «тарелка плова и 2 куска нона».');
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
    if (!p || p.userId !== u.id) return ctx.answerCallbackQuery({ text: 'Уже неактуально' });
    await prisma.pendingFood.delete({ where: { id } });
    if (act === 'no') {
      await ctx.editMessageText(`${original}\n\n✖ Не записал.`);
      return ctx.answerCallbackQuery();
    }
    const { analysis, scanId } = JSON.parse(p.payload) as { analysis: FoodAnalysis; scanId?: number };
    const date = localDate(u.timezone);
    await addFood(u.id, date, Number(slot) || null, analysis.items, 'ai');
    if (scanId) await markScanSaved(u.id, scanId, Number(slot) || null, date);
    await ctx.editMessageText(`${original}\n\n✅ Записал. ${await todayLine(u, date)}`);
    await ctx.answerCallbackQuery({ text: 'Записано ✅' });
  });

  // ----- кнопки под напоминанием -----
  bot.callbackQuery(/^m:(d|x|s):(\d+)$/, async (ctx) => {
    const [, act, idStr] = ctx.match;
    const u = await userOf(ctx);
    const check = await prisma.mealCheck.findUnique({ where: { id: Number(idStr) }, include: { slot: true } });
    if (!check || check.userId !== u.id) return ctx.answerCallbackQuery({ text: 'Уже неактуально' });
    const original = ctx.callbackQuery.message?.text ?? '';
    if (act === 's') {
      await prisma.mealCheck.update({ where: { id: check.id }, data: { status: 'snoozed', snoozeUntil: new Date(Date.now() + 30 * 60_000) } });
      await ctx.editMessageText(`${original}\n\n⏰ Напомню через 30 минут.`);
      return ctx.answerCallbackQuery({ text: 'Напомню через 30 минут' });
    }
    await setSlotStatus(u.id, check.slotId, check.date, act === 'd' ? 'done' : 'missed');
    const line = await todayLine(u, check.date);
    await ctx.editMessageText(
      act === 'd'
        ? `${original}\n\n✅ Отмечено. ${line}\nЕсли съел не по плану, напиши что именно, и я пересчитаю.`
        : `${original}\n\n❌ Пропуск. ${line}\nНичего, доберём на следующем приёме.`,
    );
    await ctx.answerCallbackQuery({ text: act === 'd' ? 'Красава ✅' : 'Отметил пропуск' });
  });

  // ----- вес по фото -----
  bot.callbackQuery(/^w:ok:(\d+(?:\.\d+)?)$/, async (ctx) => {
    const u = await userOf(ctx);
    const w = Number(ctx.match[1]);
    await ctx.answerCallbackQuery({ text: 'Записываю…' });
    await ctx.editMessageText(weightText(w, await weighInWithComment(u, w, 'photo')));
  });
  bot.callbackQuery('w:no', async (ctx) => {
    await ctx.editMessageText('Ок, пришли вес числом, например 70,4.');
    await ctx.answerCallbackQuery();
  });

  // ----- поправить норму (из отчёта за неделю) -----
  bot.callbackQuery('a:ok', async (ctx) => {
    const u = await userOf(ctx);
    const original = ctx.callbackQuery.message?.text ?? '';
    // Пересчитываем заново: со времени отчёта могли прийти новые взвешивания.
    const a = await adjustmentFor(u);
    if (!a) {
      await ctx.editMessageText(`${original}\n\nСейчас менять норму уже не нужно 👍`);
      return ctx.answerCallbackQuery();
    }
    await applyNorm(u, a.kcal, a.reason, a.tdee);
    await ctx.editMessageText(`${original}\n\n✅ Новая норма: ${num(a.kcal)} ккал в день. План приёмов пищи пересчитал.`);
    await ctx.answerCallbackQuery({ text: 'Норма обновлена' });
  });
  bot.callbackQuery('a:no', async (ctx) => {
    const u = await userOf(ctx);
    await snoozeAdjustment(u);
    await ctx.editMessageText(`${ctx.callbackQuery.message?.text ?? ''}\n\nОк, оставляем как есть. Вернусь к этому через неделю.`);
    await ctx.answerCallbackQuery();
  });

  bot.catch((err) => console.error('Ошибка в боте:', err.error));
  return bot;
}
