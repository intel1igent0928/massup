// Напоминания. Раз в 30 секунд смотрим, у кого сейчас время приёма пищи
// (в его часовом поясе), и шлём сообщение с кнопками ✅ / ❌ / ⏰.
// Всё состояние хранится в базе, поэтому перезапуск сервера ничего не ломает.
import { InlineKeyboard, type Bot } from 'grammy';
import { prisma } from '../db.js';
import { hmToMin, SLOT_NAMES } from '../core/calc.js';
import { inQuiet, isoWeekday, localDate, localHM } from '../core/time.js';
import { getDay, todayLine } from '../services/day.js';
import { topUpFor } from '../services/stats.js';
import { sendWeeklyReport } from '../bot/bot.js';
import { canon, setLang, tr, withLang } from '../i18n.js';

const WINDOW_MIN = 10; // если сервер «проспал» минуту, догоняем в течение 10 минут
const REPEAT_AFTER_MIN = 45; // одно мягкое повторное напоминание
const NUDGE_BEFORE_SLEEP = 150; // вечерняя подсказка «чем добрать» за 2,5 часа до сна
const REPORT_AT = 20 * 60 + 30; // отчёт за неделю в воскресенье в 20:30

/** Попадает ли «сейчас» в окно [at, at + WINDOW_MIN] с учётом перехода через полночь. */
const inWindow = (nowMin: number, atMin: number) => {
  const since = (((nowMin - atMin) % 1440) + 1440) % 1440;
  return since <= WINDOW_MIN;
};

const EMOJI: Record<string, string> = { Завтрак: '🍳', Перекус: '🍌', Обед: '🍛', Полдник: '🥤', Ужин: '🍲', 'Перед сном': '🥛' };

function keyboard(checkId: number) {
  return new InlineKeyboard().text(tr('✅ Поел'), `m:d:${checkId}`).text(tr('❌ Пропустил'), `m:x:${checkId}`).text(tr('⏰ 30 мин'), `m:s:${checkId}`);
}

/** Раз в минуту: напоминания, взвешивания, итоги недели. Каждому — на его языке. */
export function tick(bot: Bot, now = new Date()) {
  return withLang('ru', () => tickAll(bot, now));
}

async function tickAll(bot: Bot, now: Date) {
  const users = await prisma.user.findMany({
    where: { onboarded: true, remindersOn: true, chatId: { not: null } },
    include: { goal: true, slots: { where: { enabled: true } } },
  });
  for (const u of users) {
    setLang(u.lang);
    try {
      const date = localDate(u.timezone, now);
      const nowMin = hmToMin(localHM(u.timezone, now));
      if (inQuiet(nowMin, hmToMin(u.quietFrom), hmToMin(u.quietTo))) continue;

      for (const slot of u.slots) {
        const since = nowMin - hmToMin(slot.time);
        let check = await prisma.mealCheck.findUnique({ where: { slotId_date: { slotId: slot.id, date } } });
        const hasFood = await prisma.foodEntry.count({ where: { userId: u.id, slotId: slot.id, date } });
        if (hasFood) continue;

        let kind: 'first' | 'repeat' | null = null;
        if ((!check || (check.status === 'pending' && !check.remindedAt)) && since >= 0 && since <= WINDOW_MIN) kind = 'first';
        else if (check?.status === 'pending' && check.remindedAt && !check.repeated && now.getTime() - check.remindedAt.getTime() >= REPEAT_AFTER_MIN * 60_000) kind = 'repeat';
        else if (check?.status === 'snoozed' && check.snoozeUntil && check.snoozeUntil <= now) kind = 'repeat';
        if (!kind) continue;

        check = await prisma.mealCheck.upsert({
          where: { slotId_date: { slotId: slot.id, date } },
          create: { userId: u.id, slotId: slot.id, date, status: 'pending', remindedAt: now },
          update: kind === 'first' ? { remindedAt: now } : { status: 'pending', repeated: true, snoozeUntil: null, remindedAt: check?.remindedAt ?? now },
        });
        const e = EMOJI[canon(slot.name, SLOT_NAMES)] ?? '⏰';
        const head = kind === 'first' ? `${e} ${slot.name}, ${slot.time}` : tr('Напоминаю 🙂 {0}', slot.name);
        // В день зала полдник «после зала» больше: берём план из дня, там надбавка уже учтена.
        const plan = (await getDay(u, date)).slots.find((s) => s.id === slot.id) ?? slot;
        const text = tr('{0}\n{1}\n≈ {2} ккал, белок {3} г\n\n{4}', head, plan.planText, plan.planKcal, plan.planProtein, await todayLine(u, date));
        await bot.api.sendMessage(u.chatId!, text, { reply_markup: keyboard(check.id) });
      }

      // Утреннее напоминание взвеситься в выбранные дни недели.
      const days = u.weighDays.split(',').map(Number);
      const wake = hmToMin(u.wakeTime);
      if (days.includes(isoWeekday(date)) && u.lastWeighRemind !== date && nowMin >= wake + 10 && nowMin <= wake + 120) {
        const weighed = await prisma.weighIn.count({ where: { userId: u.id, date } });
        await prisma.user.update({ where: { id: u.id }, data: { lastWeighRemind: date } });
        if (!weighed) {
          const waistThisMonth = await prisma.waist.count({ where: { userId: u.id, date: { startsWith: date.slice(0, 7) } } });
          await bot.api.sendMessage(
            u.chatId!,
            tr('Доброе утро! ⚖️ Взвесься натощак после туалета и пришли число, например 70,4. Можно просто сфоткать экран весов.') +
              (waistThisMonth ? '' : tr('\n\n📏 И раз в месяц — талия: сантиметр на уровне пупка, на выдохе. Пришли, например, «талия 78».')),
          );
        }
      }

      // Вечером: если до сна не хватает калорий или белка — конкретный перекус.
      const sleepMin = hmToMin(u.sleepTime);
      if (u.goal && u.lastNudge !== date && inWindow(nowMin, sleepMin - NUDGE_BEFORE_SLEEP)) {
        await prisma.user.update({ where: { id: u.id }, data: { lastNudge: date } });
        const d = await getDay(u, date);
        const hint = await topUpFor(u, { kcal: d.norm.kcal - d.eaten.kcal, protein: d.norm.protein - d.eaten.protein });
        if (hint) await bot.api.sendMessage(u.chatId!, tr('🌙 До сна ещё есть время. {0}', hint.text));
      }

      // Воскресенье вечером — итоги недели (если 20:30 попадает в тихие часы, то за полчаса до них).
      const quietFrom = hmToMin(u.quietFrom);
      const reportMin = inQuiet(REPORT_AT, quietFrom, hmToMin(u.quietTo)) ? quietFrom - 30 : REPORT_AT;
      if (u.goal && isoWeekday(date) === 7 && u.lastReport !== date && inWindow(nowMin, reportMin)) {
        await prisma.user.update({ where: { id: u.id }, data: { lastReport: date } });
        await sendWeeklyReport(bot.api, u);
      }
    } catch (err) {
      console.error(`Напоминание для пользователя ${u.id} не отправилось:`, err);
    }
  }
}

export function startScheduler(bot: Bot) {
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      await tick(bot);
    } catch (err) {
      console.error('Ошибка планировщика:', err);
    } finally {
      busy = false;
    }
  };
  void run();
  return setInterval(run, 30_000);
}
