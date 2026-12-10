// День зала, список покупок и сон.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trainingBonus, withTraining } from './calc.js';
import { amountText, shoppingList, shoppingText, slotProducts } from './shopping.js';
import { SEED_GAINER } from './foods.js';
import { parseSleep } from '../bot/bot.js';
import { sleepNote } from '../services/sleep.js';

test('день зала: надбавка = остаток до 300 ккал', () => {
  assert.equal(trainingBonus(4), 130); // 300 × 3/7 ≈ 129
  assert.equal(trainingBonus(3), 170);
  assert.equal(trainingBonus(0), 300);
  assert.equal(trainingBonus(7), 0);
});

test('день зала: надбавка уходит в полдник', () => {
  const slots = [
    { name: 'Обед', planKcal: 760, planText: 'Гарнир' },
    { name: 'Полдник', planKcal: 460, planText: 'Гейнер' },
  ];
  const r = withTraining(slots, 130);
  assert.equal(r.slot, 'Полдник');
  assert.equal(r.slots[1].planKcal, 590);
  assert.match(r.slots[1].planText, /после зала \+130/);
  assert.equal(r.slots[0].planKcal, 760);
  assert.equal(withTraining(slots, 0).slot, null);
  // Без полдника надбавка идёт только в норму.
  assert.equal(withTraining([slots[0]], 130).slot, null);
});

test('покупки: план приёма → продукты', () => {
  const keys = (t: string) => {
    const r = slotProducts(t);
    return r === 'gainer' ? r : r.map((x) => `${x.p.key}:${x.qty}`);
  };
  assert.deepEqual(keys('Орехи + банан или сухофрукты'), ['nuts:30', 'banana:1']);
  assert.deepEqual(keys('Творог, молоко или кефир + орехи'), ['cottage:200', 'nuts:30']);
  assert.equal(keys('Гейнер или творог/кефир с бананом'), 'gainer');
  assert.equal(keys('Гейнер: пить легче, чем есть'), 'gainer');
  assert.deepEqual(keys('3 яйца + хлеб на закваске с маслом или сыром'), ['egg:3', 'bread:100']);
  assert.deepEqual(keys('Гарнир + хлеб + мясо или курица (кусок с ладонь)'), ['grain:80', 'bread:100', 'meat:150']);
  assert.deepEqual(keys('Домашняя еда + мясо, салат с маслом'), ['meat:150', 'veg:150']);
});

test('покупки: количество на неделю', () => {
  assert.equal(amountText(21, 'шт'), '21 шт');
  assert.equal(amountText(6.4, 'шт'), '7 шт');
  assert.equal(amountText(2800, 'мл'), '3 л');
  assert.equal(amountText(1050, 'г'), '1,1 кг');
  assert.equal(amountText(210, 'г'), '250 г');

  // Перекус + полдник с гейнером + перед сном, на 7 дней.
  const groups = shoppingList(
    [{ planText: 'Орехи + банан или сухофрукты' }, { planText: 'Гейнер или творог/кефир с бананом' }, { planText: 'Творог, молоко или кефир + орехи' }],
    SEED_GAINER.ingredients,
  );
  const all = Object.fromEntries(groups.flatMap((g) => g.items.map((i) => [i.key, i.amount])));
  assert.equal(all.banana, '14 шт'); // 1 в перекус + 1 в гейнер
  assert.equal(all.nuts, '450 г'); // 60 г × 7 = 420
  assert.equal(all.milk, '3 л'); // 400 мл гейнера × 7
  assert.equal(all.cottage, '1,4 кг');
  assert.equal(all.oats, '350 г');
  assert.match(shoppingText(groups), /^🛒 Покупки на 7 дней/);
  assert.match(shoppingText([]), /не из чего/);
});

test('сон: текст в боте и оценка', () => {
  assert.equal(parseSleep('сон 7'), 7);
  assert.equal(parseSleep('Спал 7,5 часов'), 7.5);
  assert.equal(parseSleep('сон: 8 ч'), 8);
  assert.equal(parseSleep('сон 40'), null);
  assert.equal(parseSleep('спал плохо'), null);
  assert.match(sleepNote(5), /Мало/);
  assert.match(sleepNote(8), /То что надо/);
});
