// ИИ-тренер (этап 4): чат с контекстом, комментарий после взвешивания, отчёт за неделю, совет дня,
// сравнение фото тела. Умная модель — Sonnet 5.5 (с запасной моделью на стороне сервера), быстрые мелочи — Haiku 5.5.
// Всё это только на Claude (config.coachAi). На бесплатном Gemini советы и отчёт считаются по формулам.
import { prisma } from '../db.js';
import { config } from '../config.js';
import { localDate, localHM } from '../core/time.js';
import { addDays, daysBetween } from '../core/calc.js';
import { getDay } from '../services/day.js';
import { addWeighIn, progressSummary } from '../services/weight.js';
import { adjustmentFor, weekStats, weightSeries } from '../services/stats.js';
import { strength } from '../services/body.js';
import { sleepOn } from '../services/sleep.js';
import type { FullUser } from '../services/users.js';
import { ai, aiLangNote, FOOD_MODEL, SCALE_MODEL, takeAiQuota, type ImageInput } from './claude.js';
import { dec, num, tr } from '../i18n.js';

const kg = (n: number, d = 1) => dec(n, d);
const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + kg(Math.abs(n));
const ddmm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

const STEPS: Record<string, string> = { low: 'до 5 тыс.', mid: 'около 8 тыс.', high: 'около 12 тыс.', very: '15 тыс. и больше' };

const COACH_SYSTEM = `Ты — ИИ-тренер в приложении MassUp. Помогаешь человеку набрать мышечную массу, а не живот.

Как говоришь:
- По-русски, по-дружески. Коротко и по делу: обычно 2–6 предложений.
- Опирайся на его реальные цифры из блока <данные>. Считай конкретно: «Тебе сегодня не хватает 600 ккал и 40 г белка — вот 2 варианта».
- Хвали за реальный прогресс. Если что-то не так — говори честно, но никогда не стыди.
- Чаще всего он ест обычную домашнюю еду (в Узбекистане это плов, лагман, шурпа, манты, самса, нон). Опирайся на то, что он реально ест: записи за день и его «Моё». Предлагай простые продукты из обычного магазина.
- Пиши простым текстом без разметки: без звёздочек, решёток и таблиц. Списки — строками с «• ». Можно 1–2 эмодзи.

Что знаешь о наборе массы (из его плана):
- Профицит 300–500 ккал, темп 0,3–0,5 кг в неделю. Быстрее — уходит в жир.
- Белок 1,6–2,2 г на кг, есть 4–6 раз в день, утром без аппетита — жидкие калории (молочный коктейль, кефир с бананом), перед сном — что-то молочное.
- Зал 3–4 раза в неделю, база, прогрессия: сделал верх диапазона повторов — добавь вес. Сон 7–9 часов.
- Взвешиваться утром натощак, смотреть тренд, а не один день. 2 недели вес стоит — +200–300 ккал.

Нельзя:
- Ставить диагнозы и лечить. Если жалобы на здоровье (боль, плохо, кровь, обморок, сильная усталость) — мягко скажи сходить к врачу.
- Советовать стероиды, SARMs, прогормоны, жиросжигатели и любую «химию». Из добавок можно говорить только про обычные: протеин, креатин моногидрат, витамин D.
- Толкать к набору быстрее 0,5 кг в неделю.
- Если вопрос не про питание, тренировки, сон или самочувствие в спорте — коротко верни разговор к его цели.`;

/** Убираем разметку, если модель всё-таки её поставила: в Telegram и в чате она выглядит мусором. */
export function plain(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Похоже ли сообщение в боте на вопрос тренеру (а не на «что я съел»). */
export function isQuestion(text: string): boolean {
  const t = text.trim().toLowerCase();
  return /\?\s*$/.test(t) || /^(как|что|почему|зачем|сколько|можно|нужно|стоит|где|когда|какой|какая|какие|каких|чем|посоветуй|подскажи|помоги|объясни|расскажи|составь|дай|скажи|хочу|у меня|мне)(?=[\s,.!:]|$)/.test(t);
}

// ---------- контекст: что тренер знает о человеке ----------
export async function coachContext(user: FullUser): Promise<string> {
  const g = user.goal;
  const today = localDate(user.timezone);
  const [summary, day, week, recipes, favs, lifts, waist, change] = await Promise.all([
    progressSummary(user),
    getDay(user, today),
    weekStats(user),
    prisma.recipe.findMany({ where: { userId: user.id } }),
    prisma.favorite.findMany({ where: { userId: user.id }, orderBy: [{ uses: 'desc' }], take: 8 }),
    strength(user.id),
    prisma.waist.findFirst({ where: { userId: user.id }, orderBy: { date: 'desc' } }),
    prisma.normChange.findFirst({ where: { userId: user.id }, orderBy: { createdAt: 'desc' } }),
  ]);
  const L: string[] = [];
  L.push(`Сейчас: ${today}, ${localHM(user.timezone)} (${user.timezone}).`);
  L.push(
    `Профиль: ${user.sex === 'm' ? 'мужчина' : 'женщина'}, ${user.age} лет, ${user.heightCm} см. Шаги: ${STEPS[user.stepsLevel] ?? user.stepsLevel} в день. ` +
      `Зал: ${user.workoutsPerWeek} раз в неделю. Утром аппетит: ${user.morningAppetite ? 'есть' : 'нет'}. Подъём ${user.wakeTime}, сон ${user.sleepTime}.` +
      (user.restrictions ? ` Не ест: ${user.restrictions}.` : ''),
  );
  if (g) {
    L.push(`Цель: ${kg(g.startWeight)} → ${kg(g.targetWeight)} кг к ${g.targetDate} (темп +${kg(g.rate, 2)} кг в неделю). Старт ${g.startDate}.`);
    L.push(`Норма: ${num(g.kcal)} ккал, белок ${g.protein} г, жиры ${g.fat} г, углеводы ${g.carbs} г. Расход по оценке ≈ ${num(g.tdee)} ккал.`);
  }
  if (summary) {
    L.push(
      `Вес: по тренду ${kg(summary.current)} кг` +
        (summary.last != null && summary.lastDate ? `, последнее взвешивание ${kg(summary.last)} кг (${ddmm(summary.lastDate)})` : '') +
        `. За неделю: ${summary.weekly != null ? `${signed(summary.weekly)} кг` : 'пока мало данных'}. До цели ${kg(summary.left)} кг, ${summary.daysLeft} дн.`,
    );
  }
  const left = { kcal: Math.max(0, day.norm.kcal - day.eaten.kcal), protein: Math.max(0, day.norm.protein - day.eaten.protein) };
  L.push(`Сегодня съедено: ${num(day.eaten.kcal)} из ${num(day.norm.kcal)} ккал, белок ${day.eaten.protein} из ${day.norm.protein} г. Осталось ${num(left.kcal)} ккал и ${left.protein} г белка.`);
  const st = { done: 'поел', missed: 'пропустил', pending: 'не отмечен' } as const;
  if (day.slots.length) {
    L.push(
      'Приёмы сегодня: ' +
        day.slots
          .map((s) => `${s.time} ${s.name} — ${st[s.status]}` + (s.food.length ? ` (${s.food.map((f) => f.name).join(', ')})` : ` (план: ${s.planText || '—'}, ${s.planKcal} ккал)`))
          .join('; ') +
        '.',
    );
  }
  L.push(`За 7 дней: в среднем ${num(week.avgKcal)} ккал и ${week.avgProtein} г белка в дни с едой, «поел» ${week.donePct}% приёмов, дней по плану ${week.green}, дней в зале ${week.workoutDays}.`);
  const lastNight = await sleepOn(user.id, today);
  if (lastNight != null || week.sleepAvg != null)
    L.push(`Сон: ${lastNight != null ? `этой ночью ${kg(lastNight)} ч` : 'сегодня не отмечал'}${week.sleepAvg != null ? `, в среднем за неделю ${kg(week.sleepAvg)} ч (${week.sleepNights} ноч.)` : ''}. Норма для роста 7–9 ч.`);
  if (day.training) L.push(`Сегодня день зала: к норме +${day.training.bonus} ккал${day.training.slot ? ` (в приёме «${day.training.slot}»)` : ''}.`);
  if (recipes.length) L.push(`Его свои рецепты (гейнеры, коктейли): ${recipes.map((r) => `${r.name} (${r.kcal} ккал, ${Math.round(r.protein)} г белка)`).join('; ')}.`);
  if (favs.length) L.push(`Ест часто: ${favs.map((f) => f.name).join('; ')}.`);
  if (lifts.length) L.push(`Зал: ${lifts.slice(0, 6).map((l) => `${l.exercise} ${kg(l.first.weight)} → ${kg(l.last.weight)} кг × ${l.last.reps} (${ddmm(l.last.date)})`).join('; ')}.`);
  if (waist) L.push(`Талия: ${kg(waist.cm)} см (${ddmm(waist.date)}).`);
  if (change) L.push(`Последняя правка нормы: ${ddmm(change.date)}, ${num(change.kcalFrom)} → ${num(change.kcalTo)} ккал (${change.reason}).`);
  return L.join('\n');
}

function textOf(content: { type: string; text?: string }[]): string {
  return plain(content.filter((b) => b.type === 'text').map((b) => b.text ?? '').join(''));
}

/** Умная модель: если она откажется отвечать, сервер Anthropic сам повторит запрос на запасной. */
async function smart(system: string, messages: { role: 'user' | 'assistant'; content: string | object[] }[], effort: 'low' | 'medium', maxTokens = 4000) {
  const res = await ai().beta.messages.create({
    model: FOOD_MODEL,
    max_tokens: maxTokens,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort },
    system: system + aiLangNote(),
    messages: messages as never,
  });
  if (res.stop_reason === 'refusal') return null;
  return textOf(res.content as { type: string; text?: string }[]) || null;
}

/** Быстрая дешёвая модель для коротких фраз. Не ждём дольше 8 секунд. */
async function fast(system: string, prompt: string) {
  const res = await ai().messages.create(
    { model: SCALE_MODEL, max_tokens: 1500, output_config: { effort: 'low' }, system: system + aiLangNote(), messages: [{ role: 'user', content: prompt }] },
    { timeout: 8000, maxRetries: 0 },
  );
  if (res.stop_reason === 'refusal') return null;
  return textOf(res.content as { type: string; text?: string }[]) || null;
}

// ---------- чат ----------
const HISTORY = 20;

/** История для модели: только текст, роли строго чередуются, первая — пользователь. */
function toMessages(rows: { role: string; text: string }[]) {
  const out: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const r of rows) {
    const role = r.role === 'user' ? 'user' : 'assistant';
    if (!out.length && role === 'assistant') continue;
    const prev = out[out.length - 1];
    if (prev && prev.role === role) prev.content += `\n\n${r.text}`;
    else out.push({ role, content: r.text });
  }
  return out;
}

export async function coachChat(user: FullUser, text: string): Promise<string> {
  const rows = (await prisma.coachMessage.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: HISTORY })).reverse();
  const history = toMessages(rows);
  // Свежие цифры кладём в последнее сообщение: так начало разговора не меняется от запроса к запросу.
  const ctx = await coachContext(user);
  const question = `<данные>\n${ctx}\n</данные>\n\n${text}`;
  if (history.length && history[history.length - 1].role === 'user') history[history.length - 1].content += `\n\n${question}`;
  else history.push({ role: 'user', content: question });
  const reply = (await smart(COACH_SYSTEM, history, 'low')) ?? tr('Про это я не подскажу. Давай про еду, вес или зал 🙂');
  await prisma.coachMessage.createMany({
    data: [
      { userId: user.id, role: 'user', text },
      { userId: user.id, role: 'assistant', text: reply },
    ],
  });
  return reply;
}

export async function chatHistory(userId: number) {
  const rows = await prisma.coachMessage.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 60 });
  return rows.reverse().map((r) => ({ id: r.id, role: r.role, text: r.text, kind: r.kind, at: r.createdAt }));
}

// ---------- после взвешивания ----------
const WEIGH_SYSTEM = `Ты тренер по набору мышечной массы. Напиши 1–2 коротких предложения после взвешивания: по-русски, по-братски, честно, без стыда, без разметки, максимум одно эмодзи.
Опирайся на тренд, а не на один день. Идёт по плану — похвали. Стоит на месте 2 недели — предложи добавить 200–300 ккал (например, второй гейнер). Растёт быстрее 0,7 кг в неделю — предложи убавить 200 ккал. Данных меньше недели — скажи, что темп покажешь через неделю.`;

/** Записать вес и получить короткий комментарий тренера. Без ИИ — правило из формул. */
export async function weighInWithComment(user: FullUser, weight: number, source: 'manual' | 'photo' | 'bot') {
  const summary = await addWeighIn(user, weight, source);
  if (!summary || !config.coachAi) return summary;
  if (!(await takeAiQuota(user.id, user.timezone, 'text'))) return summary;
  try {
    const series = await weightSeries(user);
    const today = localDate(user.timezone);
    const at = (d: string) => series.find((s) => s.date === d)?.trend;
    const w2 = at(addDays(today, -14));
    const prompt =
      `Сегодня ${kg(weight)} кг. Тренд ${kg(summary.current)} кг. За 7 дней ${summary.weekly != null ? signed(summary.weekly) : 'нет данных'} кг` +
      (w2 != null ? `, за 14 дней ${signed(summary.current - w2)} кг` : '') +
      `. План +${kg(summary.rate, 2)} кг в неделю. Набрано с начала ${signed(summary.current - summary.start)} кг, до цели ${kg(summary.left)} кг, ${summary.daysLeft} дн. ` +
      `Дней с начала цели: ${daysBetween(summary.startDate, today)}.`;
    const comment = await fast(WEIGH_SYSTEM, prompt);
    if (comment) {
      await prisma.weighIn.updateMany({ where: { userId: user.id, date: today }, data: { comment } });
      return { ...summary, comment };
    }
  } catch (err) {
    console.error('Комментарий к весу не получился:', err);
  }
  return summary;
}

// ---------- совет дня ----------
const TIP_SYSTEM = `Ты тренер по набору мышечной массы. Напиши одно короткое сообщение дня для главного экрана: до 140 символов, по-русски, по-братски, конкретно по его цифрам, без разметки, максимум одно эмодзи. Не повторяй цифры нормы целиком — дай один полезный фокус на сегодня.`;

export async function dailyTip(user: FullUser): Promise<string> {
  const today = localDate(user.timezone);
  if (user.tipDate === today && user.tipText) return user.tipText;
  const g = user.goal;
  let tip = g ? tr('Ешь по плану и не пропускай перекусы: они дают треть калорий за день 💪') : tr('Заполни анкету, и я посчитаю норму.');
  if (config.coachAi && g && (await takeAiQuota(user.id, user.timezone, 'text'))) {
    try {
      const week = await weekStats(user);
      const s = await progressSummary(user);
      const prompt =
        `Неделя: в среднем ${num(week.avgKcal)} из ${num(g.kcal)} ккал, белок ${week.avgProtein} из ${g.protein} г, «поел» ${week.donePct}% приёмов, дней в зале ${week.workoutDays}` +
        (week.sleepAvg != null ? `, сон в среднем ${kg(week.sleepAvg)} ч. ` : '. ') +
        `Вес за неделю: ${s?.weekly != null ? signed(s.weekly) : 'нет данных'} кг, план +${kg(g.rate, 2)}. Утром аппетит: ${user.morningAppetite ? 'есть' : 'нет'}. День недели: ${new Intl.DateTimeFormat('ru-RU', { weekday: 'long', timeZone: user.timezone }).format(new Date())}.`;
      tip = (await fast(TIP_SYSTEM, prompt)) ?? tip;
    } catch (err) {
      console.error('Совет дня не получился:', err);
    }
  }
  await prisma.user.update({ where: { id: user.id }, data: { tipDate: today, tipText: tip } });
  return tip;
}

// ---------- отчёт за неделю ----------
const REPORT_SYSTEM = `${COACH_SYSTEM}

Сейчас ты пишешь еженедельный отчёт (воскресенье вечером). Структура, простым текстом:
1) Первая строка: «Итоги недели» и одно эмодзи.
2) Вес за неделю по тренду и как это относительно плана.
3) Калории и белок в среднем против нормы; сколько приёмов выполнено.
4) Зал, если были тренировки.
5) «На следующей неделе:» — 2–3 конкретных пункта (что съесть, когда, сколько).
До 900 символов.`;

export async function weeklyReport(user: FullUser): Promise<{ text: string; adjustment: Awaited<ReturnType<typeof adjustmentFor>> }> {
  const [w, adjustment, s] = await Promise.all([weekStats(user), adjustmentFor(user), progressSummary(user)]);
  const g = user.goal;
  let text =
    tr('Итоги недели 📊\n') +
    tr('• Вес: {0}{1}\n', w.weekChange != null ? tr('{0} кг по тренду', signed(w.weekChange)) : tr('мало взвешиваний'), s ? tr(', сейчас {0} кг, план +{1} в неделю', kg(s.current), kg(s.rate, 2)) : '') +
    tr('• Калории: в среднем {0} из {1}, белок {2} из {3} г\n', num(w.avgKcal), num(w.normKcal), w.avgProtein, w.normProtein) +
    tr('• Приёмы: «поел» {0}%, дней по плану {1} из 7\n', w.donePct, w.green) +
    (w.workoutDays ? tr('• Зал: {0} трен.\n', w.workoutDays) : '') +
    (w.sleepAvg != null ? tr('• Сон: в среднем {0} ч{1}\n', kg(w.sleepAvg), w.sleepAvg < 7 ? tr(', маловато для роста') : '') : '') +
    (g && w.avgKcal && w.avgKcal < g.kcal * 0.9 ? tr('\nНа следующей неделе: добирай калории перекусами, недобор в среднем {0} ккал.', num(g.kcal - w.avgKcal)) : tr('\nТак держать 💪'));
  if (config.coachAi && g) {
    try {
      const ctx = await coachContext(user);
      const extra = adjustment ? `\nСистема предлагает поправить норму: ${adjustment.delta > 0 ? '+' : '−'}${Math.abs(adjustment.delta)} ккал. Причина: ${adjustment.reason} Упомяни это одной фразой (кнопка будет под отчётом).` : '';
      text = (await smart(REPORT_SYSTEM, [{ role: 'user', content: `<данные>\n${ctx}\n</данные>\n\nНапиши отчёт за неделю ${w.from} — ${w.to}.${extra}` }], 'medium')) ?? text;
    } catch (err) {
      console.error('Отчёт ИИ не получился, шлю обычный:', err);
    }
  }
  await prisma.coachMessage.create({ data: { userId: user.id, role: 'assistant', kind: 'report', text } });
  return { text, adjustment };
}

// ---------- фото тела «было / стало» ----------
const PHOTO_SYSTEM = `${COACH_SYSTEM}

Сейчас он прислал два своих фото тела: «было» и «стало». Прокомментируй прогресс аккуратно и позитивно:
- Говори только про видимые изменения: плечи, руки, грудь, спина, живот, общий объём. Не оценивай внешность и лицо.
- Не делай медицинских выводов и не называй процент жира точно.
- Если разницы почти не видно — скажи, что за 2–4 недели это нормально, и что важнее тренд веса и талия.
- Закончи одним конкретным советом по еде или залу. До 600 символов.`;

export async function comparePhotos(user: FullUser, a: { date: string; image: ImageInput }, b: { date: string; image: ImageInput }) {
  const series = await weightSeries(user);
  const at = (d: string) => series.find((s) => s.date === d)?.trend;
  const wa = at(a.date);
  const wb = at(b.date);
  const img = (i: ImageInput) => ({ type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.data } });
  const reply =
    (await smart(
      PHOTO_SYSTEM,
      [
        {
          role: 'user',
          content: [
            { type: 'text', text: `Было: ${a.date}${wa != null ? `, вес по тренду ${kg(wa)} кг` : ''}.` },
            img(a.image),
            { type: 'text', text: `Стало: ${b.date}${wb != null ? `, вес по тренду ${kg(wb)} кг` : ''}.` },
            img(b.image),
            { type: 'text', text: 'Что скажешь про прогресс?' },
          ],
        },
      ],
      'low',
    )) ?? tr('Не получилось сравнить фото. Попробуй другие снимки при одинаковом свете и в одной позе.');
  await prisma.coachMessage.createMany({
    data: [
      { userId: user.id, role: 'user', text: tr('Сравни мои фото: {0} и {1}.', a.date, b.date) },
      { userId: user.id, role: 'assistant', text: reply },
    ],
  });
  return reply;
}
