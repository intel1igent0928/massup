import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { bmr, buildPlan, dayColor, defaultSlots, eatenTotal, paceFor, partNow, tdee, trendSeries, weeklyChange } from './calc.js';
import { inQuiet, isoWeekday, localDate, localHM } from './time.js';
import { recipeTotals, SEED_GAINER } from './foods.js';
import { validateInitData } from '../auth.js';
import { parseWeight } from '../bot/bot.js';

const me = { sex: 'm' as const, age: 20, heightCm: 182, weight: 70, stepsLevel: 'high' as const, workoutsPerWeek: 4 };

test('BMR и расход для профиля из ТЗ', () => {
  assert.equal(bmr(me), 1742.5);
  // 1742,5 × 1,2 + 12000 × 70 × 0,0005 + 300 × 4/7 ≈ 2682
  assert.equal(tdee(me), 2682);
});

test('план +10 кг к 1 июня: темп ~0,4 кг/нед, всё ок', () => {
  const p = buildPlan({ ...me, targetWeight: 80, targetDate: '2027-06-01', today: '2026-12-09' });
  assert.equal(p.verdict, 'ok');
  assert.ok(p.rate > 0.38 && p.rate < 0.42, `rate ${p.rate}`);
  assert.equal(p.protein, 140);
  assert.ok(p.kcal > p.tdee + 400 && p.kcal < p.tdee + 480, `kcal ${p.kcal}`);
  assert.equal(p.carbs, Math.round((p.kcal - 140 * 4 - 63 * 9) / 4));
});

test('слишком быстрая цель: предупреждаем и даём реальную дату и вес', () => {
  const p = buildPlan({ ...me, targetWeight: 80, targetDate: '2027-02-01', today: '2026-12-09' });
  assert.equal(p.verdict, 'bad');
  assert.ok(p.realisticDate > '2027-05-01' && p.realisticDate < '2027-06-15', p.realisticDate);
  assert.ok(p.realisticWeight >= 73 && p.realisticWeight <= 74, String(p.realisticWeight));
  const warn = buildPlan({ ...me, targetWeight: 80, targetDate: '2027-04-01', today: '2026-12-09' });
  assert.equal(warn.verdict, 'warn');
});

test('тренд сглаживает скачки и считает изменение за неделю', () => {
  const pts = [];
  for (let i = 0; i < 21; i += 2) pts.push({ date: `2026-11-${String(10 + i).padStart(2, '0')}`, weight: 70 + i * 0.06 + (i % 4 ? 0.4 : -0.4) });
  const s = trendSeries(pts, '2026-12-01');
  assert.equal(s[0].date, '2026-11-10');
  assert.equal(s.at(-1)!.date, '2026-12-01');
  const wk = weeklyChange(s)!;
  assert.ok(wk > 0 && wk < 0.7, `weekly ${wk}`);
  assert.equal(weeklyChange(s.slice(0, 5)), null);
});

test('темп и цвет дня', () => {
  assert.equal(paceFor(null, 0.4), 'unknown');
  assert.equal(paceFor(0.35, 0.4), 'on');
  assert.equal(paceFor(0.15, 0.4), 'slow');
  assert.equal(paceFor(0, 0.4), 'stall');
  assert.equal(paceFor(0.9, 0.4), 'fast');
  assert.equal(dayColor({ slots: 6, done: 6, missed: 0, kcal: 3100, norm: 3120 }), 'green');
  assert.equal(dayColor({ slots: 6, done: 4, missed: 1, kcal: 2600, norm: 3120 }), 'yellow');
  assert.equal(dayColor({ slots: 6, done: 2, missed: 3, kcal: 1500, norm: 3120 }), 'red');
  assert.equal(dayColor({ slots: 6, done: 0, missed: 0, kcal: 0, norm: 3120 }), 'none');
});

test('съедено = записи + план отмеченных приёмов без записей', () => {
  const t = eatenTotal(
    [{ slotId: 2, kcal: 600, protein: 20, fat: 25, carbs: 70 }, { slotId: null, kcal: 100, protein: 2, fat: 1, carbs: 20 }],
    [{ id: 1, planKcal: 700, planProtein: 30 }, { id: 2, planKcal: 800, planProtein: 40 }],
  );
  assert.deepEqual(t, { kcal: 1400, protein: 52, fat: 26, carbs: 90 });
});

test('расписание по умолчанию: 6 приёмов, сумма ≈ норме', () => {
  const s = defaultSlots({ kcal: 3120, protein: 140, morningAppetite: false, wakeTime: '07:30', sleepTime: '23:30' });
  assert.equal(s.length, 6);
  assert.equal(s[0].time, '08:00');
  assert.equal(s[5].time, '22:30');
  assert.match(s[0].planText, /лёгкое/);
  assert.ok(s.every((x) => !/гейнер|творог/i.test(x.planText)), 'в базовом плане нет гейнера и творога');
  const sum = s.reduce((a, x) => a + x.planKcal, 0);
  assert.ok(Math.abs(sum - 3120) <= 30, `sum ${sum}`);
});

test('время и тихие часы', () => {
  const d = new Date('2026-12-09T20:30:00Z'); // в Ташкенте 01:30 следующего дня
  assert.equal(localDate('Asia/Tashkent', d), '2026-12-10');
  assert.equal(localHM('Asia/Tashkent', d), '01:30');
  assert.equal(isoWeekday('2026-12-09'), 3);
  assert.equal(inQuiet(90, 23 * 60 + 30, 7 * 60 + 30), true);
  assert.equal(inQuiet(12 * 60, 23 * 60 + 30, 7 * 60 + 30), false);
});

test('домашний гейнер ≈ 700–800 ккал', () => {
  const t = recipeTotals(SEED_GAINER.ingredients);
  assert.ok(t.kcal >= 700 && t.kcal <= 800, `kcal ${t.kcal}`);
});

test('вес из сообщения', () => {
  assert.equal(parseWeight('70,4'), 70.4);
  assert.equal(parseWeight('70.4 кг'), 70.4);
  assert.equal(parseWeight('плов'), null);
  assert.equal(parseWeight('7'), null);
});

test('проверка initData от Telegram', () => {
  const token = '123:ABC';
  const user = JSON.stringify({ id: 42, first_name: 'Тест' });
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'q', user });
  const dcs = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  params.set('hash', createHmac('sha256', secret).update(dcs).digest('hex'));
  assert.equal(validateInitData(params.toString(), token)?.id, 42);
  assert.equal(validateInitData(params.toString(), '999:WRONG'), null);
  params.set('user', JSON.stringify({ id: 43 }));
  assert.equal(validateInitData(params.toString(), token), null);
});

test('нужная часть на сейчас, а не вся норма', () => {
  const slots = [
    { name: 'Завтрак', time: '08:00', planKcal: 700, planProtein: 30 },
    { name: 'Обед', time: '14:00', planKcal: 800, planProtein: 40 },
    { name: 'Ужин', time: '20:00', planKcal: 700, planProtein: 35 },
  ];
  const h = (x: number) => x * 60;
  // Утро, ничего не съел: только завтрак.
  assert.deepEqual(partNow(slots, { kcal: 0, protein: 0 }, h(8)), { mode: 'now', kcal: 700, protein: 30, slot: 'Завтрак', time: '08:00', catchUp: false });
  // Позавтракал, до обеда далеко: следующий приём.
  const next = partNow(slots, { kcal: 720, protein: 31 }, h(10));
  assert.equal(next.mode, 'next');
  assert.equal(next.slot, 'Обед');
  assert.equal(next.kcal, 800);
  // Пропустил завтрак, уже обед: обед + долг.
  const late = partNow(slots, { kcal: 0, protein: 0 }, h(14));
  assert.equal(late.kcal, 1500);
  assert.equal(late.catchUp, true);
  // За 30 минут до обеда он уже «сейчас».
  assert.equal(partNow(slots, { kcal: 700, protein: 30 }, h(13) + 35).slot, 'Обед');
  // Всё съел вечером: на сегодня всё.
  assert.equal(partNow(slots, { kcal: 2250, protein: 110 }, h(22)).mode, 'done');
});
