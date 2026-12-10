import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, trendSeries } from './calc.js';
import { DEFAULT_SNACKS, nextTarget, realTdee, suggestAdjustment, topUp, waistNote, type DayIntake } from './adapt.js';
import { parseWaist } from '../bot/bot.js';
import { isQuestion, plain } from '../ai/coach.js';

/** Вес меняется на perWeek кг в неделю, взвешивания каждый день. */
function weights(start: string, days: number, w0: number, perWeek: number) {
  return Array.from({ length: days }, (_, i) => ({ date: addDays(start, i), weight: w0 + (perWeek / 7) * i }));
}
function intake(start: string, days: number, kcal: number, complete = true): DayIntake[] {
  return Array.from({ length: days }, (_, i) => ({ date: addDays(start, i), kcal, protein: 140, complete }));
}

test('реальный расход: ел 3000, вес стоит → расход ≈ 3000', () => {
  const series = trendSeries(weights('2026-11-01', 28, 70, 0), '2026-11-28');
  const r = realTdee(intake('2026-11-01', 28, 3000), series);
  assert.ok(r);
  assert.equal(r.tdee, 3000);
});

test('реальный расход: меньше 14 честных дней → не считаем', () => {
  const series = trendSeries(weights('2026-11-01', 28, 70, 0), '2026-11-28');
  assert.equal(realTdee(intake('2026-11-01', 10, 3000), series), null);
  assert.equal(realTdee(intake('2026-11-01', 28, 3000, false), series), null);
});

test('2 недели вес стоит → +250 ккал (без учёта еды)', () => {
  const today = '2026-12-01';
  const series = trendSeries(weights('2026-11-01', 31, 70, 0), today);
  const a = suggestAdjustment({ kcal: 3200, tdee: 2700, rate: 0.4, startDate: '2026-11-01', today, series, intake: [] });
  assert.equal(a?.delta, 250);
  assert.equal(a?.kcal, 3450);
});

test('вес стоит, есть честный учёт → норма по реальному расходу, не больше +300', () => {
  const today = '2026-12-01';
  const series = trendSeries(weights('2026-11-01', 31, 70, 0), today);
  const a = suggestAdjustment({ kcal: 3200, tdee: 2700, rate: 0.4, startDate: '2026-11-01', today, series, intake: intake('2026-11-03', 28, 3200) });
  // реальный расход 3200, нужно 3200 + 440 = 3640 → шаг ограничен +300
  assert.equal(a?.delta, 300);
  assert.ok(a?.tdee && a.tdee >= 3150 && a.tdee <= 3250);
});

test('идёт по плану → ничего не меняем; слишком быстро → −200', () => {
  const today = '2026-12-01';
  const on = trendSeries(weights('2026-11-01', 31, 70, 0.45), today);
  assert.equal(suggestAdjustment({ kcal: 3200, tdee: 2700, rate: 0.4, startDate: '2026-11-01', today, series: on, intake: [] }), null);
  const fast = trendSeries(weights('2026-10-01', 62, 70, 1.2), today);
  assert.equal(suggestAdjustment({ kcal: 3200, tdee: 2700, rate: 0.4, startDate: '2026-10-01', today, series: fast, intake: [] })?.delta, -200);
});

test('меньше 2 недель с начала цели → рано что-то менять', () => {
  const today = '2026-12-01';
  const series = trendSeries(weights('2026-11-01', 31, 70, 0), today);
  assert.equal(suggestAdjustment({ kcal: 3200, tdee: 2700, rate: 0.4, startDate: '2026-11-25', today, series, intake: [] }), null);
});

test('прогрессия: 10 повторов → +2,5 кг, иначе +1 повтор', () => {
  assert.deepEqual(nextTarget({ weight: 60, reps: 10, sets: 3 }).weight, 62.5);
  assert.equal(nextTarget({ weight: 60, reps: 8, sets: 3 }).reps, 9);
  assert.equal(nextTarget({ weight: 0, reps: 10, sets: 3 }).reps, 11);
});

test('чем добрать: большой недобор закрывается, мелкий — молчим', () => {
  const gainer = { name: 'Гейнер', kcal: 820, protein: 28 };
  const r = topUp({ kcal: 1100, protein: 60 }, [gainer, ...DEFAULT_SNACKS]);
  assert.ok(r);
  assert.ok(r.items.some((x) => x.name === 'Гейнер'));
  // ru-RU ставит неразрывный пробел между тысячами
  assert.match(r.text, /^Чем добрать: /);
  assert.match(r.need, /^1\s100 ккал и 60 г белка$/);
  assert.equal(topUp({ kcal: 120, protein: 6 }, DEFAULT_SNACKS), null);
});

test('талия: вес растёт, талия стоит → мышцы', () => {
  const trend = (d: string) => (d === '2026-11-01' ? 70 : 72);
  assert.match(waistNote([{ date: '2026-11-01', cm: 78 }, { date: '2026-12-01', cm: 78.5 }], trend)!, /растут мышцы/);
  assert.match(waistNote([{ date: '2026-11-01', cm: 78 }, { date: '2026-12-01', cm: 82 }], trend)!, /живот растёт/);
  assert.equal(waistNote([{ date: '2026-11-25', cm: 78 }, { date: '2026-12-01', cm: 79 }], trend), null);
});

test('бот: вопрос тренеру или еда', () => {
  assert.equal(isQuestion('чем добрать белок?'), true);
  assert.equal(isQuestion('Почему вес стоит'), true);
  assert.equal(isQuestion('посоветуй гейнер'), true);
  assert.equal(isQuestion('тарелка плова и 2 куска нона'), false);
  assert.equal(isQuestion('3 яйца и хлеб'), false);
  assert.equal(plain('**Итого:**\n- творог\n- кефир'), 'Итого:\n• творог\n• кефир');
});

test('талия текстом в боте', () => {
  assert.equal(parseWaist('талия 78'), 78);
  assert.equal(parseWaist('Талия: 79,5 см'), 79.5);
  assert.equal(parseWaist('78'), null);
});
