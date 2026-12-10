// Все формулы проекта в одном месте (раздел 4 ТЗ). Здесь нет базы и сети —
// только чистые функции, поэтому их легко проверять тестами (calc.test.ts).

import { canon, dec, tr } from '../i18n.js';
export type Sex = 'm' | 'f';
export type StepsLevel = 'low' | 'mid' | 'high' | 'very';

/** Средние шаги в день для каждого уровня активности из онбординга. */
export const STEPS_BY_LEVEL: Record<StepsLevel, number> = { low: 4000, mid: 8000, high: 12000, very: 16000 };
export const KCAL_PER_KG = 7700;
/** Безопасный темп «сухого» набора, по нему считаем реальную дату или вес. */
export const SAFE_RATE = 0.45;

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;
const round10 = (n: number) => Math.round(n / 10) * 10;

export interface Body {
  sex: Sex;
  age: number;
  heightCm: number;
  weight: number;
  stepsLevel: StepsLevel;
  workoutsPerWeek: number;
}

/** Базовый обмен по Миффлину — Сан Жеору. */
export function bmr(b: Pick<Body, 'sex' | 'age' | 'heightCm' | 'weight'>): number {
  return 10 * b.weight + 6.25 * b.heightCm - 5 * b.age + (b.sex === 'm' ? 5 : -161);
}

/** Стартовая оценка расхода: BMR × 1,2 + шаги + тренировки. */
export function tdee(b: Body): number {
  const steps = STEPS_BY_LEVEL[b.stepsLevel] ?? 8000;
  return Math.round(bmr(b) * 1.2 + steps * b.weight * 0.0005 + (300 * b.workoutsPerWeek) / 7);
}

/** Белок 2 г/кг, жиры 0,9 г/кг, углеводы — всё остальное. */
export function macros(kcal: number, weight: number) {
  const protein = Math.round(weight * 2);
  const fat = Math.round(weight * 0.9);
  const carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
  return { protein, fat, carbs };
}

// ---------- даты в виде 'YYYY-MM-DD' ----------
export function dateToMs(s: string): number {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}
export function daysBetween(a: string, b: string): number {
  return Math.round((dateToMs(b) - dateToMs(a)) / 86_400_000);
}
export function addDays(s: string, n: number): string {
  return new Date(dateToMs(s) + n * 86_400_000).toISOString().slice(0, 10);
}

// ---------- цель и план ----------
export type Verdict = 'ok' | 'warn' | 'bad';

/** ≤ 0,5 кг/нед — ок; до 0,75 — будет больше жира; больше — не рекомендуем. */
export function verdictFor(rate: number): Verdict {
  if (rate <= 0.5) return 'ok';
  if (rate <= 0.75) return 'warn';
  return 'bad';
}

export interface PlanInput extends Body {
  targetWeight: number;
  targetDate: string;
  today: string;
}

export interface Plan {
  tdee: number;
  weeks: number;
  rate: number;
  surplus: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  verdict: Verdict;
  /** Когда цель реальна при безопасном темпе. */
  realisticDate: string;
  /** Какой вес реален к выбранной дате при безопасном темпе. */
  realisticWeight: number;
}

export function buildPlan(p: PlanInput): Plan {
  const days = Math.max(7, daysBetween(p.today, p.targetDate));
  const weeks = days / 7;
  const gain = Math.max(0, p.targetWeight - p.weight);
  const rate = gain / weeks;
  const t = tdee(p);
  const surplus = Math.round((rate * KCAL_PER_KG) / 7);
  const kcal = round10(t + surplus);
  return {
    tdee: t,
    weeks: round1(weeks),
    rate: round2(rate),
    surplus,
    kcal,
    ...macros(kcal, p.weight),
    verdict: verdictFor(rate),
    realisticDate: addDays(p.today, Math.ceil((gain / SAFE_RATE) * 7)),
    realisticWeight: Math.round((p.weight + SAFE_RATE * weeks) * 2) / 2,
  };
}

// ---------- тренд веса ----------
export interface WeighPoint {
  date: string;
  weight: number;
}
export interface TrendPoint {
  date: string;
  trend: number;
  weight: number | null;
}

/**
 * Сглаженный тренд (EMA, α = 0,1) по дням. В дни без взвешивания берём последний вес,
 * поэтому линия плавная и не прыгает от воды и еды в желудке.
 */
export function trendSeries(points: WeighPoint[], until?: string, alpha = 0.1): TrendPoint[] {
  if (!points.length) return [];
  const byDate = new Map<string, number[]>();
  for (const p of points) byDate.set(p.date, [...(byDate.get(p.date) ?? []), p.weight]);
  const dates = [...byDate.keys()].sort();
  const last = until && until > dates[dates.length - 1] ? until : dates[dates.length - 1];
  const out: TrendPoint[] = [];
  let ema: number | null = null;
  let lastW = 0;
  for (let d = dates[0]; d <= last; d = addDays(d, 1)) {
    const ws = byDate.get(d);
    const w = ws ? ws.reduce((a, b) => a + b, 0) / ws.length : null;
    if (w != null) lastW = w;
    ema = ema == null ? lastW : ema + alpha * (lastW - ema);
    out.push({ date: d, trend: round2(ema), weight: w == null ? null : round2(w) });
  }
  return out;
}

/** Изменение тренда за последние 7 дней. Null, пока данных меньше недели. */
export function weeklyChange(series: TrendPoint[]): number | null {
  if (series.length < 8) return null;
  return round2(series[series.length - 1].trend - series[series.length - 8].trend);
}

export type Pace = 'unknown' | 'fast' | 'on' | 'slow' | 'stall';

export function paceFor(weekly: number | null, rate: number): Pace {
  if (weekly == null) return 'unknown';
  if (weekly > 0.7) return 'fast';
  if (weekly >= rate * 0.75) return 'on';
  if (weekly >= 0.1) return 'slow';
  return 'stall';
}

/** +0,4 / −0,2 / 0,0 — округляем до знака, чтобы не было «−0,0». */
const kg = (n: number) => {
  const r = Math.round(n * 10) / 10;
  return (r > 0 ? '+' : r < 0 ? '−' : '') + dec(Math.abs(r));
};

/** Короткий честный комментарий после взвешивания. */
export function paceText(pace: Pace, weekly: number | null, rate: number): string {
  const w = weekly == null ? '' : kg(weekly);
  const r = kg(rate);
  switch (pace) {
    case 'unknown':
      return tr('Взвешивайся утром натощак 3–4 раза в неделю. Через неделю покажу реальный темп.');
    case 'fast':
      return tr('{0} кг за неделю, это быстрее плана ({1}). Если пошёл живот, убавим 200 ккал.', w, r);
    case 'on':
      return tr('{0} кг за неделю, идёшь по плану 🔥', w);
    case 'slow':
      return tr('{0} кг за неделю, план {1}. Чуть медленнее. Если так будет ещё неделю, добавим 200 ккал.', w, r);
    case 'stall':
      return tr('Вес стоит на месте ({0} кг за неделю). Добавь ещё один перекус, это +300 ккал в день.', w || '0');
  }
}

// ---------- день ----------
export type DayColor = 'green' | 'yellow' | 'red' | 'none';

/** 🟢 все приёмы и ≥ 90% нормы, 🔴 много пропусков или сильный недобор, иначе 🟡. */
export function dayColor(d: { slots: number; done: number; missed: number; kcal: number; norm: number }): DayColor {
  if (d.done === 0 && d.missed === 0 && d.kcal === 0) return 'none';
  const ratio = d.norm > 0 ? d.kcal / d.norm : 0;
  if (d.slots > 0 && d.done >= d.slots && ratio >= 0.9) return 'green';
  if (d.missed >= Math.max(2, Math.ceil(d.slots / 2)) || ratio < 0.6) return 'red';
  return 'yellow';
}

export interface Macro {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

/**
 * Сколько съедено: все записи еды + план тех приёмов, которые отмечены «съел»,
 * но без уточнения, что именно (так калории слота засчитываются по плану).
 */
export function eatenTotal(
  entries: { slotId: number | null; kcal: number; protein: number; fat: number; carbs: number }[],
  doneSlots: { id: number; planKcal: number; planProtein: number }[],
): Macro {
  const t: Macro = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  for (const e of entries) {
    t.kcal += e.kcal;
    t.protein += e.protein;
    t.fat += e.fat;
    t.carbs += e.carbs;
  }
  const withFood = new Set(entries.map((e) => e.slotId));
  for (const s of doneSlots) {
    if (withFood.has(s.id)) continue;
    t.kcal += s.planKcal;
    t.protein += s.planProtein;
  }
  return { kcal: Math.round(t.kcal), protein: Math.round(t.protein), fat: Math.round(t.fat), carbs: Math.round(t.carbs) };
}

// ---------- расписание еды по умолчанию ----------
export interface SlotTemplate {
  name: string;
  time: string;
  planText: string;
  planKcal: number;
  planProtein: number;
}

export function hmToMin(hm: string): number {
  const [h, m] = hm.split(':').map(Number);
  return h * 60 + m;
}
export function minToHm(min: number): string {
  const m = ((Math.round(min / 5) * 5) % 1440 + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/**
 * Базовые подсказки, что съесть в каждый приём. Обычные продукты, без гейнеров и «своего»:
 * своё каждый пишет сам в настройках.
 */
const BASIC_PLAN: Record<string, string> = {
  Завтрак: 'Каша или яйца + хлеб',
  Перекус: 'Фрукт + орехи или йогурт',
  Обед: 'Гарнир + мясо, курица или рыба + овощи',
  Полдник: 'Бутерброд, йогурт или фрукт',
  Ужин: 'Мясо или рыба + гарнир + овощи',
  'Перед сном': 'Молоко, кефир или йогурт',
};
const LIGHT_BREAKFAST = 'Что-то лёгкое: молочный коктейль, кефир с бананом или йогурт';
/** Стандартные приёмы пищи. Русские имена — ключи, человеку показываем на его языке. */
export const SLOT_NAMES = Object.keys(BASIC_PLAN);
/** Стандартные подсказки к приёмам — чтобы переводить их при смене языка. */
export const PLAN_TEXTS = [...Object.values(BASIC_PLAN), LIGHT_BREAKFAST];

/** Подсказка к приёму на языке человека. Имя приёма может быть и «Завтрак», и «Breakfast». */
export function basicPlan(name: string, morningAppetite = true): string | null {
  const key = canon(name, SLOT_NAMES);
  if (key === 'Завтрак' && !morningAppetite) return tr(LIGHT_BREAKFAST);
  return BASIC_PLAN[key] ? tr(BASIC_PLAN[key]) : null;
}

export function defaultSlots(o: { kcal: number; protein: number; morningAppetite: boolean; wakeTime: string; sleepTime: string }): SlotTemplate[] {
  const wake = hmToMin(o.wakeTime);
  const sleep = hmToMin(o.sleepTime) <= wake ? hmToMin(o.sleepTime) + 1440 : hmToMin(o.sleepTime);
  const rows: [string, number, string | null, number][] = [
    [tr('Завтрак'), wake + 30, basicPlan(tr('Завтрак'), o.morningAppetite), 0.22],
    [tr('Перекус'), 11 * 60, basicPlan(tr('Перекус'), o.morningAppetite), 0.1],
    [tr('Обед'), 14 * 60, basicPlan(tr('Обед'), o.morningAppetite), 0.25],
    [tr('Полдник'), 17 * 60 + 30, basicPlan(tr('Полдник'), o.morningAppetite), 0.15],
    [tr('Ужин'), 20 * 60, basicPlan(tr('Ужин'), o.morningAppetite), 0.18],
    [tr('Перед сном'), sleep - 60, basicPlan(tr('Перед сном'), o.morningAppetite), 0.1],
  ];
  return rows.map(([name, min, planText, share]) => ({
    name,
    time: minToHm(min),
    planText: planText ?? '',
    planKcal: round10(o.kcal * share),
    planProtein: Math.round(o.protein * share),
  }));
}

// ---------- день тренировки ----------
/**
 * Надбавка в день зала. В норме зал уже учтён в среднем (300 ккал × раз в неделю / 7),
 * в день тренировки добавляем остаток до 300. Округляем до 10.
 */
export function trainingBonus(workoutsPerWeek: number) {
  const w = Math.min(7, Math.max(0, workoutsPerWeek));
  return Math.round((300 * (1 - w / 7)) / 10) * 10;
}

/** Приём «после зала»: полдник или приём с «зал» в названии. */
export function postGymSlot<T extends { name: string }>(slots: T[]): T | null {
  return slots.find((s) => /полдник|зал/i.test(s.name)) ?? null;
}

/** В день тренировки надбавка уходит в приём «после зала»: его план становится больше. */
export function withTraining<T extends { name: string; planKcal: number; planText: string }>(slots: T[], bonus: number) {
  const target = bonus > 0 ? postGymSlot(slots) : null;
  return {
    slots: slots.map((s) => (s === target ? { ...s, planKcal: s.planKcal + bonus, planText: tr('{0} · после зала +{1} ккал', s.planText, bonus) } : s)),
    slot: target?.name ?? null,
  };
}

// ---------- «нужная часть на сейчас» ----------
/**
 * Что показать в карточке калорий вместо всей дневной нормы:
 * now — сколько съесть сейчас, чтобы идти по плану (план всех наступивших приёмов минус съеденное);
 * next — ты по плану, вот следующий приём; done — на сегодня всё.
 * Приём считается «наступившим» за 30 минут до своего времени.
 */
export interface NowPart {
  mode: 'now' | 'next' | 'done';
  kcal: number;
  protein: number;
  slot: string | null;
  time: string | null;
  /** В «сейчас» вошли пропущенные раньше приёмы. */
  catchUp: boolean;
}
export function partNow(slots: { name: string; time: string; planKcal: number; planProtein: number }[], eaten: { kcal: number; protein: number }, nowMin: number): NowPart {
  const sorted = [...slots].sort((a, b) => hmToMin(a.time) - hmToMin(b.time));
  const due = sorted.filter((s) => hmToMin(s.time) <= nowMin + 30);
  const needK = round10(due.reduce((a, s) => a + s.planKcal, 0) - eaten.kcal);
  const needP = Math.round(due.reduce((a, s) => a + s.planProtein, 0) - eaten.protein);
  if (due.length && (needK >= 50 || needP >= 5)) {
    const last = due[due.length - 1];
    return { mode: 'now', kcal: Math.max(0, needK), protein: Math.max(0, needP), slot: last.name, time: last.time, catchUp: needK > last.planKcal * 1.2 };
  }
  const next = sorted.find((s) => hmToMin(s.time) > nowMin + 30);
  if (next) return { mode: 'next', kcal: next.planKcal, protein: next.planProtein, slot: next.name, time: next.time, catchUp: false };
  return { mode: 'done', kcal: 0, protein: 0, slot: null, time: null, catchUp: false };
}
