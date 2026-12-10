// Список покупок на неделю: из включённых приёмов пищи и гейнера пользователя.
import { prisma } from '../db.js';
import type { RecipeLine } from '../core/foods.js';
import { shoppingList, shoppingText } from '../core/shopping.js';
import { getBotApi } from '../bot/botApi.js';
import type { FullUser } from './users.js';

export async function shoppingFor(user: FullUser) {
  const [slots, recipes] = await Promise.all([
    prisma.mealSlot.findMany({ where: { userId: user.id, enabled: true }, orderBy: { time: 'asc' } }),
    prisma.recipe.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'asc' } }),
  ]);
  // Гейнер — первый рецепт со словом «гейнер». Нет своего — гейнер в список не идёт.
  const mine = recipes.find((r) => /гейнер/i.test(r.name));
  const gainer: RecipeLine[] | null = mine ? JSON.parse(mine.ingredients) : null;
  return { groups: shoppingList(slots, gainer), gainer: mine?.name ?? null, meals: slots.length };
}

/** Прислать список в чат с ботом. false — бот не запущен или человек ещё не писал боту. */
export async function sendShopping(user: FullUser) {
  const api = getBotApi();
  if (!api || !user.chatId) return false;
  await api.sendMessage(user.chatId, shoppingText((await shoppingFor(user)).groups));
  return true;
}
