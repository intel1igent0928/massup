// Где лежат фото (тела и еды). На своём компьютере — в папке server/data,
// на Vercel — в Vercel Blob (там диска нет: файлы пропадали бы после каждого запроса).
// В базу пишем «ссылку» на файл:
//   photos/12/food/abc.jpg            — файл в папке
//   blob:private:photos/12/food/abc.jpg — файл в Vercel Blob (закрытый: виден только через наш сервер)
import { mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { del, get, list, put } from '@vercel/blob';
import { config } from './config.js';

type Access = 'private' | 'public';

/** Vercel Blob включается сам, когда в настройках есть BLOB_READ_WRITE_TOKEN. */
const useBlob = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
/** Хранилище лучше создавать закрытым (Private). Если создали открытое — BLOB_ACCESS=public. */
let access: Access = process.env.BLOB_ACCESS === 'public' ? 'public' : 'private';

/** Файл в папке, но только внутри data (на случай кривой ссылки в базе). */
function diskPath(key: string) {
  const root = path.resolve(config.dataDir);
  const full = path.resolve(root, key);
  if (!full.startsWith(root + path.sep)) throw new Error('Неверный путь к файлу');
  return full;
}

function parse(ref: string): { blob: true; access: Access; pathname: string } | { blob: false; key: string } {
  const m = /^blob:(private|public):(.+)$/.exec(ref);
  return m ? { blob: true, access: m[1] as Access, pathname: m[2] } : { blob: false, key: ref };
}

/** Сохранить файл. key — например, «photos/12/food/abc.jpg». Возвращает ссылку для базы. */
export async function putFile(key: string, data: Buffer, contentType = 'image/jpeg'): Promise<string> {
  if (useBlob()) {
    try {
      const r = await put(key, data, { access, contentType, addRandomSuffix: true });
      return `blob:${access}:${r.pathname}`;
    } catch (err) {
      // Хранилище создали открытым — пишем как открытое, ссылка всё равно случайная и наружу не уходит.
      if (access === 'private' && /access|public/i.test(String(err))) {
        console.warn('Vercel Blob открытый (Public). Лучше создать закрытый (Private) — см. README.');
        access = 'public';
        return putFile(key, data, contentType);
      }
      throw err;
    }
  }
  const full = diskPath(key);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, data);
  return key;
}

/** Прочитать файл по ссылке из базы. null — если его нет. */
export async function getFile(ref: string): Promise<Buffer | null> {
  const r = parse(ref);
  if (!r.blob) return readFile(diskPath(r.key)).catch(() => null);
  try {
    const b = await get(r.pathname, { access: r.access });
    if (!b || b.statusCode !== 200) return null;
    return Buffer.from(await new Response(b.stream).arrayBuffer());
  } catch (err) {
    console.error('Не прочитался файл из Vercel Blob:', err);
    return null;
  }
}

/** Удалить один файл. Ошибки не страшны: запись в базе всё равно удаляем. */
export async function deleteFile(ref: string) {
  const r = parse(ref);
  if (!r.blob) await unlink(diskPath(r.key)).catch(() => {});
  else await del(r.pathname).catch((err) => console.error('Не удалился файл из Vercel Blob:', err));
}

/** Удалить всё, что начинается с prefix (например, все фото пользователя при удалении аккаунта). */
export async function deleteFolder(prefix: string) {
  if (useBlob()) {
    let cursor: string | undefined;
    do {
      const page = await list({ prefix, cursor, limit: 1000 });
      if (page.blobs.length) await del(page.blobs.map((b) => b.pathname));
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
  }
  // Папку на диске чистим всегда: вдруг там остались старые фото.
  await rm(diskPath(prefix), { recursive: true, force: true });
}
