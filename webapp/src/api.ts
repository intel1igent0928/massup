// Запросы к нашему серверу + типы данных.
import { inTelegram, tg } from './tg';
import { lang, tr, type Lang } from './i18n';

const auth = inTelegram ? `tma ${tg!.initData}` : 'dev';

export async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { Authorization: auth, 'x-lang': lang };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? tr('Нет связи с сервером'));
  return data as T;
}

/** Картинка, которую отдаёт сервер только хозяину (фото тела): грузим с подписью и делаем локальную ссылку. */
export async function apiBlobUrl(path: string): Promise<string> {
  const res = await fetch(`/api${path}`, { headers: { Authorization: auth } });
  if (!res.ok) throw new Error(tr('Фото не загрузилось'));
  return URL.createObjectURL(await res.blob());
}

export type Sex = 'm' | 'f';
export type StepsLevel = 'low' | 'mid' | 'high' | 'very';

export interface Goal {
  startWeight: number;
  startDate: string;
  targetWeight: number;
  targetDate: string;
  tdee: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  rate: number;
}

export interface Profile {
  sex: Sex;
  age: number;
  heightCm: number;
  stepsLevel: StepsLevel;
  workoutsPerWeek: number;
  morningAppetite: boolean;
  restrictions: string;
  wakeTime: string;
  sleepTime: string;
}

/** Что можно спрятать на «Сегодня». */
export type TodayPart = 'tip' | 'sleep' | 'goal' | 'hint' | 'gym';

export interface User {
  firstName: string | null;
  lang: Lang;
  onboarded: boolean;
  timezone: string;
  profile: Profile;
  settings: { quietFrom: string; quietTo: string; weighDays: number[]; remindersOn: boolean; todayHide: TodayPart[] };
  goal: Goal | null;
}

export interface Me {
  user: User;
  aiEnabled: boolean;
  /** Какой ИИ работает: Claude, бесплатный Gemini, тестовый режим или никакой. */
  aiProvider: 'claude' | 'gemini' | 'fake' | null;
  /** Камера может считать еду (ИИ подключён или включён тестовый режим). */
  cameraAi: boolean;
  /** Вопросы тренеру и сравнение фото тела (на бесплатном Gemini выключены). */
  coachAi: boolean;
  /** Сколько фото еды можно отправить ИИ за день. */
  photoLimit: number;
  today: string;
  /** Последнее взвешивание — с него начинается «Изменить цель». */
  lastWeight: number | null;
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
  verdict: 'ok' | 'warn' | 'bad';
  realisticDate: string;
  realisticWeight: number;
}

export interface FoodEntry {
  id: number;
  name: string;
  grams: number | null;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  slotId: number | null;
}

export type SlotStatus = 'pending' | 'done' | 'missed';

export interface DaySlot {
  id: number;
  name: string;
  time: string;
  planText: string;
  planKcal: number;
  planProtein: number;
  status: SlotStatus;
  food: FoodEntry[];
}

export interface Macro {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface Day {
  date: string;
  norm: Macro;
  eaten: Macro;
  slots: DaySlot[];
  extra: FoodEntry[];
  color: 'green' | 'yellow' | 'red' | 'none';
  /** День зала: надбавка к норме и в какой приём она ушла. */
  training: { bonus: number; slot: string | null } | null;
  /** Нужная часть на сейчас (только для сегодня). */
  part: NowPart | null;
}

/**
 * Не вся норма, а сколько съесть сейчас: now — чтобы идти по плану (с долгом за пропущенное),
 * next — ты по плану, вот следующий приём; done — на сегодня всё.
 */
export interface NowPart {
  mode: 'now' | 'next' | 'done';
  kcal: number;
  protein: number;
  slot: string | null;
  time: string | null;
  catchUp: boolean;
}

export interface Summary {
  start: number;
  startDate: string;
  target: number;
  targetDate: string;
  current: number;
  last: number | null;
  lastDate: string | null;
  weighedToday: boolean;
  avg7: number | null;
  weekly: number | null;
  rate: number;
  pct: number;
  left: number;
  daysLeft: number;
  pace: 'unknown' | 'fast' | 'on' | 'slow' | 'stall';
  paceText: string;
  /** Комментарий тренера к последнему взвешиванию. */
  comment: string | null;
}

export interface Adjustment {
  kcal: number;
  delta: number;
  tdee: number | null;
  reason: string;
}

export interface GymSet {
  exercise: string;
  weight: number;
  reps: number;
  sets: number;
}

export interface TodayData {
  day: Day;
  progress: Summary | null;
  /** Предложение поправить норму (если вес стоит или летит). */
  adjust: Adjustment | null;
  gym: GymSet[];
  /** Вечерняя подсказка «чем добрать». */
  hint: string | null;
  /** Сон этой ночью, если отметил. */
  sleep: SleepMark | null;
}

export interface SleepMark {
  hours: number;
  note: string;
}

export interface ShopGroup {
  name: string;
  items: { key: string; name: string; amount: string }[];
}
export interface Shopping {
  groups: ShopGroup[];
  /** Чей гейнер взят для списка (если собрал свой). */
  gainer: string | null;
  /** Сколько приёмов пищи в день в плане. */
  meals: number;
}

export interface LiftTip {
  last: { date: string; weight: number; reps: number; sets: number } | null;
  next: { weight: number; reps: number; text: string } | null;
}

export interface WorkoutDay {
  date: string;
  items: (GymSet & LiftTip & { id: number })[];
  /** Мои упражнения (только выбранные). */
  exercises: (LiftTip & { name: string })[];
  /** Весь каталог по группам мышц. */
  catalog: { name: string; items: string[] }[];
}

export interface CoachMsg {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  kind: 'chat' | 'report';
  at: string;
}

export interface BodyData {
  waists: { id: number; date: string; cm: number }[];
  waistNote: string | null;
  waistDue: boolean;
  photos: { id: number; date: string }[];
  lifts: { exercise: string; first: { date: string; weight: number; reps: number }; last: { date: string; weight: number; reps: number }; sessions: number }[];
}

export interface NormChange {
  date: string;
  kcalFrom: number;
  kcalTo: number;
  reason: string;
}

export interface Progress {
  today: string;
  weighIns: { id: number; date: string; weight: number; source: string }[];
  series: { date: string; trend: number; weight: number | null }[];
  plan: { startDate: string; start: number; targetDate: string; target: number } | null;
  month: string;
  days: { date: string; color: 'green' | 'yellow' | 'red' | 'none' | 'today' | 'future'; kcal: number }[];
  streak: number;
  /** Калории и белок за последние 14 дней. */
  recent: { date: string; kcal: number; protein: number }[];
  norm: { kcal: number; protein: number } | null;
  summary: Summary | null;
}

export interface FoodItem {
  name: string;
  grams: number | null;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface Favorite extends FoodItem {
  id: number;
}

export interface Ingredient {
  id: string;
  name: string;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  unit?: { label: string; grams: number };
  defaultGrams: number;
}

export interface Recipe {
  id: number;
  name: string;
  ingredients: { id: string; grams: number }[];
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface FoodAnalysis {
  is_food: boolean;
  items: { name: string; grams: number; kcal: number; protein: number; fat: number; carbs: number }[];
  kcal_min: number;
  kcal_max: number;
  question: string;
  comment: string;
}

export interface SlotRow {
  id?: number;
  name: string;
  time: string;
  planText: string;
  planKcal: number;
  planProtein: number;
  enabled: boolean;
}

export interface ScanItem {
  name: string;
  grams: number;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

/** Снимок еды из «Камеры». asking — ИИ ждёт ответа на вопрос, ready — посчитано, saved — записано в приём. */
export interface Scan {
  id: number;
  createdAt: string;
  date: string;
  hasPhoto: boolean;
  text: string;
  status: 'asking' | 'ready' | 'saved';
  question: string;
  options: string[];
  qa: { q: string; a: string }[];
  analysis: { isFood: boolean; items: ScanItem[]; kcalMin: number; kcalMax: number; comment: string } | null;
  slotName: string | null;
  savedDate: string | null;
  kcal: number;
  protein: number;
}
