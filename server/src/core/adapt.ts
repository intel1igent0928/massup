// Этап 5: подстройка нормы по факту, прогрессия в зале, «чем добрать до нормы», талия.
// Только чистые функции без базы — проверяются тестами в calc.test.ts.
import { addDays, daysBetween, KCAL_PER_KG, type TrendPoint } from './calc.js';
import { dec, num, tr } from '../i18n.js';

const round2 = (n: number) => Math.round(n * 100) / 100;
const round10 = (n: number) => Math.round(n / 10) * 10;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const kgText = (n: number) => dec(n);

// ---------- реальный расход ----------
export interface DayIntake {
  date: string;
  kcal: number;
  protein: number;
  /** Все приёмы пищи за день отмечены (поел или пропустил) — значит, учёт честный. */
  complete: boolean;
}

/**
 * Реальный расход по факту (раздел 4 ТЗ): средние съеденные ккал − изменение тренда веса × 7700 / дни.
 * Нужно минимум 14 дней с честным учётом еды, иначе null.
 */
export function realTdee(days: DayIntake[], series: TrendPoint[], minDays = 14): { tdee: number; days: number; weekly: number } | null {
  const good = days.filter((d) => d.complete && d.kcal > 0).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (good.length < minDays) return null;
  const trend = new Map(series.map((s) => [s.date, s.trend]));
  const from = good[0].date;
  const to = good[good.length - 1].date;
  const tFrom = trend.get(from);
  const tTo = trend.get(to);
  const span = daysBetween(from, to);
  if (tFrom == null || tTo == null || span < minDays - 1) return null;
  const avg = good.reduce((a, d) => a + d.kcal, 0) / good.length;
  const perDay = (tTo - tFrom) / span;
  return { tdee: Math.round(avg - perDay * KCAL_PER_KG), days: good.length, weekly: round2(perDay * 7) };
}

// ---------- предложение поправить норму ----------
export interface Adjustment {
  kcal: number;
  delta: number;
  /** Новый расход, если считали по факту. */
  tdee: number | null;
  reason: string;
}

export interface AdjustInput {
  kcal: number;
  tdee: number;
  rate: number;
  startDate: string;
  today: string;
  series: TrendPoint[];
  intake: DayIntake[];
}

/**
 * Правила из ТЗ: 2 недели вес стоит → +250 ккал; 2 недели растёт быстрее 0,7 кг/нед → −200.
 * Если есть 14+ дней честного учёта, величину считаем по реальному расходу (не больше ±300 за раз).
 */
export function suggestAdjustment(i: AdjustInput): Adjustment | null {
  if (daysBetween(i.startDate, i.today) < 14) return null;
  const trend = new Map(i.series.map((s) => [s.date, s.trend]));
  const t0 = trend.get(i.today);
  const t7 = trend.get(addDays(i.today, -7));
  const t14 = trend.get(addDays(i.today, -14));
  if (t0 == null || t7 == null || t14 == null) return null;
  const w1 = t0 - t7;
  const w2 = t7 - t14;
  const slow = w1 < 0.1 && w2 < 0.1;
  const fast = w1 > 0.7 && w2 > 0.7;
  if (!slow && !fast) return null;

  const real = realTdee(i.intake, i.series);
  if (real) {
    const surplus = (i.rate * KCAL_PER_KG) / 7;
    const delta = clamp(round10(real.tdee + surplus - i.kcal), -300, 300);
    if ((slow && delta >= 100) || (fast && delta <= -100)) {
      return {
        kcal: i.kcal + delta,
        delta,
        tdee: real.tdee,
        reason: tr('По факту ты тратишь около {0} ккал в день, а я считал {1}. ', num(real.tdee), num(i.tdee)) +
          (slow ? tr('Поэтому вес стоит. ') : tr('Поэтому вес летит слишком быстро. ')) +
          tr('Поправим норму на {0}{1} ккал.', delta > 0 ? '+' : '−', Math.abs(delta)),
      };
    }
  }
  if (slow) {
    return { kcal: i.kcal + 250, delta: 250, tdee: null, reason: tr('Две недели вес стоит на месте. Добавим 250 ккал: ещё один перекус или порция побольше.') };
  }
  return { kcal: i.kcal - 200, delta: -200, tdee: null, reason: tr('Две недели подряд вес растёт быстрее 0,7 кг в неделю, часть уходит в жир. Убавим 200 ккал.') };
}

// ---------- прогрессия в зале ----------
export interface Lift {
  weight: number;
  reps: number;
  sets: number;
}

/**
 * Двойная прогрессия: работаем в 6–10 повторах. Сделал 10 во всех подходах — добавляй 2,5 кг
 * и начинай снова с 6–8. Без отягощения (подтягивания) — до 12 повторов, потом пояс с блином.
 */
export function nextTarget(last: Lift): { weight: number; reps: number; text: string } {
  const top = last.weight === 0 ? 12 : 10;
  if (last.reps >= top) {
    const w = last.weight + 2.5;
    return { weight: w, reps: 6, text: tr('Пора добавить вес: {0} кг на 6–8 повторов', kgText(w)) };
  }
  return { weight: last.weight, reps: last.reps + 1, text: tr('Тот же вес, попробуй {0} повторов в каждом подходе', last.reps + 1) };
}

// ---------- чем добрать до нормы ----------
export interface Snack {
  name: string;
  kcal: number;
  protein: number;
}

/** Запасные варианты, если своих гейнеров и избранного мало. */
export const DEFAULT_SNACKS: Snack[] = [
  { name: 'Творог 200 г', kcal: 242, protein: 34 },
  { name: '3 яйца', kcal: 258, protein: 21 },
  { name: 'Кефир + горсть орехов', kcal: 330, protein: 12 },
  { name: 'Банан + 2 ложки арахисовой пасты', kcal: 295, protein: 9 },
  { name: 'Стакан молока', kcal: 130, protein: 7 },
];

/**
 * Подбирает 1–2 перекуса, чтобы закрыть недобор калорий и белка.
 * null — если почти всё съедено.
 */
export function topUp(left: { kcal: number; protein: number }, options: Snack[]): { text: string; items: Snack[]; need: string } | null {
  const kcal = Math.round(left.kcal);
  const protein = Math.round(left.protein);
  if (kcal < 250 && protein < 15) return null;
  const pool = options.filter((o) => o.kcal > 0).slice(0, 20);
  const combos: Snack[][] = pool.map((o) => [o]);
  for (let a = 0; a < pool.length; a++) for (let b = a + 1; b < pool.length; b++) combos.push([pool[a], pool[b]]);
  let best: Snack[] | null = null;
  let bestScore = Infinity;
  for (const c of combos) {
    const k = c.reduce((s, x) => s + x.kcal, 0);
    const p = c.reduce((s, x) => s + x.protein, 0);
    const over = Math.max(0, k - kcal - 250);
    const score = Math.abs(kcal - k) / 100 + Math.max(0, protein - p) / 8 + over / 50 + (c.length - 1) * 0.6;
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  if (!best) return null;
  const k = best.reduce((s, x) => s + x.kcal, 0);
  const p = Math.round(best.reduce((s, x) => s + x.protein, 0));
  const need = [kcal >= 100 ? tr('{0} ккал', num(kcal)) : '', protein >= 5 ? tr('{0} г белка', protein) : ''].filter(Boolean).join(tr(' и '));
  return {
    items: best.map((x) => ({ ...x, name: tr(x.name) })),
    text: tr('Чем добрать: {0} ({1} ккал, {2} г белка).', best.map((x) => tr(x.name)).join(' + '), num(k), p),
    need,
  };
}

// ---------- талия ----------
/**
 * Сравнивает рост талии и веса между первым и последним замером.
 * Вес растёт, а талия почти нет — всё правильно. Талия растёт заметно быстрее — убавить еду.
 */
export function waistNote(waists: { date: string; cm: number }[], trendAt: (date: string) => number | null): string | null {
  if (waists.length < 2) return null;
  const sorted = [...waists].sort((a, b) => (a.date < b.date ? -1 : 1));
  const a = sorted[0];
  const b = sorted[sorted.length - 1];
  if (daysBetween(a.date, b.date) < 21) return null;
  const wa = trendAt(a.date);
  const wb = trendAt(b.date);
  if (wa == null || wb == null) return null;
  const dWaist = b.cm - a.cm;
  const dWeight = wb - wa;
  const cm = tr('{0}{1} см', dWaist > 0 ? '+' : dWaist < 0 ? '−' : '', kgText(Math.abs(dWaist)));
  const kg = tr('{0}{1} кг', dWeight > 0 ? '+' : dWeight < 0 ? '−' : '', kgText(Math.abs(dWeight)));
  if (dWaist >= 2 && dWaist > dWeight * 1.5) return tr('Талия {0}, вес {1}: живот растёт быстрее мышц. Убавь 150–200 ккал и проверь, растут ли веса в зале.', cm, kg);
  if (dWeight >= 0.5 && dWaist <= 1) return tr('Вес {0}, а талия {1}. Значит, растут мышцы, а не живот 💪', kg, cm);
  return tr('Талия {0}, вес {1}. Растут вместе, это нормально. Следим дальше.', cm, kg);
}
