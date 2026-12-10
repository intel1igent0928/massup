// Доступ к боту из API (например, отправить файлы экспорта в чат). Пустой, если BOT_TOKEN не задан.
import type { Api } from 'grammy';

let botApi: Api | null = null;

export const setBotApi = (api: Api) => {
  botApi = api;
};
export const getBotApi = () => botApi;
