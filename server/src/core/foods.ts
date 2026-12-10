// Ингредиенты для конструктора гейнера (КБЖУ на 100 г) и стартовое «Избранное».
// Цифры — средние по справочникам, для набора массы такой точности хватает.

export interface Ingredient {
  id: string;
  name: string;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  /** Удобная мера: «1 шт ≈ 120 г». */
  unit?: { label: string; grams: number };
  defaultGrams: number;
}

export const INGREDIENTS: Ingredient[] = [
  { id: 'milk', name: 'Молоко 2,5%', kcal: 52, protein: 2.8, fat: 2.5, carbs: 4.7, unit: { label: 'стакан', grams: 250 }, defaultGrams: 400 },
  { id: 'banana', name: 'Банан', kcal: 89, protein: 1.1, fat: 0.3, carbs: 22.8, unit: { label: 'шт', grams: 120 }, defaultGrams: 120 },
  { id: 'oats', name: 'Овсяные хлопья', kcal: 352, protein: 12.3, fat: 6.2, carbs: 61.8, unit: { label: 'ст. л.', grams: 10 }, defaultGrams: 50 },
  { id: 'pb', name: 'Арахисовая паста', kcal: 588, protein: 25, fat: 50, carbs: 20, unit: { label: 'ст. л.', grams: 16 }, defaultGrams: 32 },
  { id: 'honey', name: 'Мёд', kcal: 304, protein: 0.3, fat: 0, carbs: 82.4, unit: { label: 'ст. л.', grams: 21 }, defaultGrams: 21 },
  { id: 'cottage', name: 'Творог 5%', kcal: 121, protein: 17.2, fat: 5, carbs: 1.8, defaultGrams: 100 },
  { id: 'kefir', name: 'Кефир 2,5%', kcal: 53, protein: 2.9, fat: 2.5, carbs: 4, unit: { label: 'стакан', grams: 250 }, defaultGrams: 250 },
  { id: 'yogurt', name: 'Йогурт греческий', kcal: 73, protein: 10, fat: 2, carbs: 4, defaultGrams: 150 },
  { id: 'cocoa', name: 'Какао-порошок', kcal: 230, protein: 20, fat: 14, carbs: 45, unit: { label: 'ст. л.', grams: 8 }, defaultGrams: 8 },
  { id: 'dates', name: 'Финики', kcal: 282, protein: 2.5, fat: 0.4, carbs: 75, unit: { label: 'шт', grams: 8 }, defaultGrams: 40 },
  { id: 'berries', name: 'Ягоды', kcal: 45, protein: 0.8, fat: 0.4, carbs: 9, defaultGrams: 100 },
  { id: 'walnut', name: 'Грецкий орех', kcal: 654, protein: 15, fat: 65, carbs: 14, defaultGrams: 20 },
  { id: 'egg', name: 'Яйцо', kcal: 157, protein: 12.7, fat: 10.9, carbs: 0.7, unit: { label: 'шт', grams: 55 }, defaultGrams: 55 },
  { id: 'sugar', name: 'Сахар', kcal: 398, protein: 0, fat: 0, carbs: 99.7, unit: { label: 'ч. л.', grams: 5 }, defaultGrams: 5 },
];

const byId = new Map(INGREDIENTS.map((i) => [i.id, i]));

export interface RecipeLine {
  id: string;
  grams: number;
}

export function recipeTotals(lines: RecipeLine[]) {
  const t = { kcal: 0, protein: 0, fat: 0, carbs: 0, grams: 0 };
  for (const l of lines) {
    const i = byId.get(l.id);
    if (!i || !(l.grams > 0)) continue;
    const k = l.grams / 100;
    t.kcal += i.kcal * k;
    t.protein += i.protein * k;
    t.fat += i.fat * k;
    t.carbs += i.carbs * k;
    t.grams += l.grams;
  }
  const r1 = (n: number) => Math.round(n * 10) / 10;
  return { kcal: Math.round(t.kcal), protein: r1(t.protein), fat: r1(t.fat), carbs: r1(t.carbs), grams: Math.round(t.grams) };
}

export function isKnownIngredient(id: string) {
  return byId.has(id);
}

export const SEED_FAVORITES = [
  { name: 'Яйцо варёное', grams: 55, kcal: 86, protein: 7, fat: 6, carbs: 0.4 },
  { name: 'Хлеб, ломоть', grams: 40, kcal: 100, protein: 3.2, fat: 1.2, carbs: 19 },
  { name: 'Банан', grams: 120, kcal: 107, protein: 1.3, fat: 0.4, carbs: 26 },
  { name: 'Рис варёный, порция', grams: 200, kcal: 260, protein: 5, fat: 0.6, carbs: 57 },
  { name: 'Куриная грудка, порция', grams: 150, kcal: 248, protein: 46, fat: 5.4, carbs: 0 },
  { name: 'Молоко 2,5%, стакан', grams: 250, kcal: 130, protein: 7, fat: 6.3, carbs: 12 },
  { name: 'Йогурт, стаканчик', grams: 150, kcal: 120, protein: 6, fat: 4, carbs: 15 },
  { name: 'Орехи, горсть', grams: 30, kcal: 190, protein: 5, fat: 17, carbs: 5 },
];

export const SEED_GAINER: { name: string; ingredients: RecipeLine[] } = {
  name: 'Мой гейнер №1',
  ingredients: [
    { id: 'milk', grams: 400 },
    { id: 'banana', grams: 120 },
    { id: 'oats', grams: 50 },
    { id: 'pb', grams: 32 },
    { id: 'honey', grams: 21 },
  ],
};
