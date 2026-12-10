// Список покупок на неделю по плану приёмов пищи. Без ИИ: читаем план каждого приёма
// («Орехи + банан или сухофрукты») и превращаем в продукты с количеством на неделю.
import { INGREDIENTS, type RecipeLine } from './foods.js';

type Unit = 'г' | 'мл' | 'шт';
type Group = 'Молочное' | 'Мясо и яйца' | 'Фрукты и орехи' | 'Крупы и хлеб' | 'Овощи' | 'Для гейнера';

interface Product {
  key: string;
  name: string;
  unit: Unit;
  group: Group;
}

/** Слова из плана → продукт и сколько на один приём. Порядок важен: ищем по нему. */
const WORDS: { re: RegExp; p: Product; qty: number }[] = [
  { re: /яйц/, p: { key: 'egg', name: 'Яйца', unit: 'шт', group: 'Мясо и яйца' }, qty: 3 },
  { re: /мяс|куриц|говяд|баран/, p: { key: 'meat', name: 'Мясо или курица', unit: 'г', group: 'Мясо и яйца' }, qty: 150 },
  { re: /рыб/, p: { key: 'fish', name: 'Рыба', unit: 'г', group: 'Мясо и яйца' }, qty: 150 },
  { re: /творог/, p: { key: 'cottage', name: 'Творог', unit: 'г', group: 'Молочное' }, qty: 200 },
  { re: /кефир/, p: { key: 'kefir', name: 'Кефир', unit: 'мл', group: 'Молочное' }, qty: 250 },
  { re: /молок|молочн.. коктейл/, p: { key: 'milk', name: 'Молоко', unit: 'мл', group: 'Молочное' }, qty: 250 },
  { re: /йогурт/, p: { key: 'yogurt', name: 'Йогурт', unit: 'г', group: 'Молочное' }, qty: 150 },
  { re: /сыр/, p: { key: 'cheese', name: 'Сыр', unit: 'г', group: 'Молочное' }, qty: 40 },
  { re: /банан/, p: { key: 'banana', name: 'Бананы', unit: 'шт', group: 'Фрукты и орехи' }, qty: 1 },
  { re: /фрукт|яблок/, p: { key: 'fruit', name: 'Фрукты (яблоки, груши, что любишь)', unit: 'шт', group: 'Фрукты и орехи' }, qty: 1 },
  { re: /орех/, p: { key: 'nuts', name: 'Орехи', unit: 'г', group: 'Фрукты и орехи' }, qty: 30 },
  { re: /сухофрукт|изюм|кураг|финик/, p: { key: 'dried', name: 'Сухофрукты', unit: 'г', group: 'Фрукты и орехи' }, qty: 30 },
  { re: /гарнир|рис|макарон|гречк/, p: { key: 'grain', name: 'Рис, макароны или гречка (сухие)', unit: 'г', group: 'Крупы и хлеб' }, qty: 80 },
  { re: /каш|овсян/, p: { key: 'oatmeal', name: 'Овсянка или другая крупа для каши', unit: 'г', group: 'Крупы и хлеб' }, qty: 60 },
  { re: /хлеб|нон|лепёш|лепеш|бутерброд/, p: { key: 'bread', name: 'Хлеб или нон', unit: 'г', group: 'Крупы и хлеб' }, qty: 100 },
  { re: /салат|овощ/, p: { key: 'veg', name: 'Овощи для салата', unit: 'г', group: 'Овощи' }, qty: 150 },
];

/** Ингредиент гейнера → продукт списка. Банан, молоко и творог сливаем с такими же из плана. */
const SAME_AS: Record<string, string> = { banana: 'banana', milk: 'milk', cottage: 'cottage', kefir: 'kefir', egg: 'egg', walnut: 'nuts', dates: 'dried' };
const ingredients = new Map(INGREDIENTS.map((i) => [i.id, i]));

function fromIngredient(id: string): { p: Product; perGram: number } | null {
  const i = ingredients.get(id);
  if (!i) return null;
  const known = WORDS.find((w) => w.p.key === SAME_AS[id]);
  if (known) return { p: known.p, perGram: known.p.unit === 'шт' ? 1 / (i.unit?.grams ?? 100) : 1 };
  const pieces = i.unit?.label === 'шт';
  return { p: { key: id, name: i.name, unit: pieces ? 'шт' : 'г', group: 'Для гейнера' }, perGram: pieces ? 1 / i.unit!.grams : 1 };
}

/**
 * Что купить для одного приёма. Части плана через «+» берём все,
 * а из вариантов через «или» — только первый («банан или сухофрукты» → банан).
 */
export function slotProducts(planText: string): { p: Product; qty: number }[] | 'gainer' {
  const text = planText.toLowerCase().replace(/\(.*?\)/g, '');
  const out: { p: Product; qty: number }[] = [];
  for (const part of text.split('+')) {
    if (/гейнер/.test(part.split(/\s+или\s+/)[0])) return 'gainer';
    const hasChoice = /\sили\s/.test(part);
    const found = WORDS.map((w) => ({ w, at: part.search(w.re) }))
      .filter((x) => x.at >= 0)
      .sort((a, b) => a.at - b.at);
    for (const { w } of hasChoice ? found.slice(0, 1) : found) {
      const n = w.p.key === 'egg' ? Number(part.match(/(\d+)\s*яйц/)?.[1] ?? w.qty) : w.qty;
      out.push({ p: w.p, qty: n });
    }
  }
  return out;
}

export interface ShopLine {
  key: string;
  name: string;
  amount: string;
}
export interface ShopGroup {
  name: Group;
  items: ShopLine[];
}

const GROUPS: Group[] = ['Мясо и яйца', 'Молочное', 'Фрукты и орехи', 'Крупы и хлеб', 'Овощи', 'Для гейнера'];
const num = (n: number) => String(n).replace('.', ',');

/** Красиво: 2 800 мл → «3 л», 1 050 г → «1,1 кг», 210 г → «250 г», 6,4 шт → «7 шт». */
export function amountText(qty: number, unit: Unit) {
  if (unit === 'шт') return `${Math.ceil(qty - 0.05)} шт`;
  if (qty >= 1000) return `${num(Math.ceil(qty / (unit === 'мл' ? 500 : 100)) / (unit === 'мл' ? 2 : 10))} ${unit === 'мл' ? 'л' : 'кг'}`;
  return `${Math.ceil(qty / 50) * 50} ${unit}`;
}

/**
 * Список на `days` дней: каждый приём из плана — раз в день.
 * Где в плане гейнер, берём состав гейнера пользователя (если он его собрал).
 */
export function shoppingList(slots: { planText: string }[], gainer: RecipeLine[] | null, days = 7): ShopGroup[] {
  const total = new Map<string, { p: Product; qty: number }>();
  const add = (p: Product, qty: number) => {
    const cur = total.get(p.key);
    total.set(p.key, { p, qty: (cur?.qty ?? 0) + qty * days });
  };
  for (const s of slots) {
    const r = slotProducts(s.planText);
    if (r === 'gainer') {
      // Своего гейнера нет — в списке его просто не будет.
      for (const line of gainer ?? []) {
        const m = fromIngredient(line.id);
        if (m) add(m.p, line.grams * m.perGram);
      }
    } else for (const { p, qty } of r) add(p, qty);
  }
  return GROUPS.map((name) => ({
    name,
    items: [...total.values()].filter((x) => x.p.group === name).map((x) => ({ key: x.p.key, name: x.p.name, amount: amountText(x.qty, x.p.unit) })),
  })).filter((g) => g.items.length > 0);
}

/** Тот же список текстом для чата с ботом. */
export function shoppingText(groups: ShopGroup[], days = 7) {
  if (!groups.length) return 'В плане пока нет приёмов пищи, список собрать не из чего. Включи их в настройках.';
  return [`🛒 Покупки на ${days} дней по твоему плану`, ...groups.map((g) => `\n${g.name}\n${g.items.map((i) => `• ${i.name} — ${i.amount}`).join('\n')}`)].join('\n');
}
