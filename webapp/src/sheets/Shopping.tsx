// Список покупок на неделю по плану приёмов пищи. Отметки «купил» живут на телефоне до конца недели.
import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { api, type Shopping } from '../api';
import { haptic } from '../tg';
import { ErrorBox, I, Sheet, Spinner, useToast } from '../ui';
import { tr } from '../i18n';

/** Ключ недели: дата её понедельника. Новая неделя — чистый список. */
function weekKey() {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `massup:shop:${d.toISOString().slice(0, 10)}`;
}

function loadGot(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(weekKey()) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

function asText(s: Shopping) {
  return [tr('🛒 Покупки на 7 дней'), ...s.groups.map((g) => `\n${g.name}\n${g.items.map((i) => `• ${i.name} — ${i.amount}`).join('\n')}`)].join('\n');
}

export function ShoppingSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<Shopping | null>(null);
  const [err, setErr] = useState('');
  const [got, setGot] = useState<Set<string>>(loadGot);
  const [sending, setSending] = useState(false);

  const load = () => {
    setErr('');
    api<Shopping>('/shopping').then(setData, (e: Error) => setErr(e.message));
  };
  useEffect(() => {
    if (!open) return;
    setGot(loadGot());
    load();
  }, [open]);

  const toggle = (key: string) => {
    haptic.select();
    const next = new Set(got);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setGot(next);
    localStorage.setItem(weekKey(), JSON.stringify([...next]));
  };

  const send = async () => {
    if (!data) return;
    setSending(true);
    try {
      const r = await api<{ sent: boolean }>('/shopping/send', { body: {} });
      if (r.sent) {
        haptic.success();
        toast(tr('Отправил список в чат с ботом'));
      } else {
        // Бот не подключён: пробуем скопировать текст, чтобы вставить в заметки.
        const copied = await navigator.clipboard?.writeText(asText(data)).then(
          () => true,
          () => false,
        );
        toast(copied ? tr('Скопировал список, вставь его в заметки') : tr('Бот пока не подключён, отправить в чат не получится. Список сохраняется здесь.'));
      }
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setSending(false);
    }
  };

  const total = data?.groups.reduce((a, g) => a + g.items.length, 0) ?? 0;
  const done = data?.groups.reduce((a, g) => a + g.items.filter((i) => got.has(i.key)).length, 0) ?? 0;

  return (
    <Sheet open={open} onClose={onClose} title={tr('Покупки на неделю')}>
      {err && <ErrorBox text={err} onRetry={load} />}
      {!data && !err && (
        <div className="row small muted">
          <Spinner /> {tr('Собираю список…')}</div>
      )}
      {data && data.groups.length === 0 && <div className="card small muted">{tr('В плане нет приёмов пищи. Включи их в настройках, и список соберётся сам.')}</div>}
      {data && data.groups.length > 0 && (
        <>
          <div className="small muted">
            {tr('На 7 дней по твоему плану')}{data.gainer ? tr(', гейнер — «{0}»', data.gainer) : ''}{tr('. Нажимай на продукт, когда купил.')}</div>
          {data.groups.map((g) => (
            <section key={g.name} className="col" style={{ gap: 6 }} aria-label={g.name}>
              <b className="small" style={{ color: 'var(--ink2)' }}>{g.name}</b>
              {g.items.map((i) => {
                const on = got.has(i.key);
                return (
                  <motion.button
                    key={i.key}
                    whileTap={{ scale: 0.98 }}
                    className="row"
                    role="checkbox"
                    aria-checked={on}
                    onClick={() => toggle(i.key)}
                    style={{ gap: 12, padding: '10px 12px', borderRadius: 16, background: 'var(--surface)', textAlign: 'left', width: '100%' }}
                  >
                    <span
                      aria-hidden="true"
                      style={{ width: 26, height: 26, borderRadius: 13, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', border: `2px solid ${on ? 'var(--green)' : 'var(--line)'}`, background: on ? 'var(--green)' : 'var(--card)', color: '#fff', transition: 'background .2s, border-color .2s' }}
                    >
                      {on && <I.check size={16} />}
                    </span>
                    <span className="grow" style={{ fontWeight: 700, textDecoration: on ? 'line-through' : 'none', color: on ? 'var(--ink3)' : 'var(--ink)' }}>
                      {i.name}
                    </span>
                    <span className="num" style={{ fontWeight: 800, color: on ? 'var(--ink3)' : 'var(--ink)' }}>{i.amount}</span>
                  </motion.button>
                );
              })}
            </section>
          ))}
          <div className="small muted num" style={{ textAlign: 'center' }}>
            {done === total ? tr('Всё куплено 🎉') : tr('Куплено {0} из {1}', done, total)}
          </div>
          <button className="btn btn-primary" disabled={sending} onClick={send}>
            {sending ? <Spinner /> : <I.send />} {tr('Отправить список в чат')}</button>
        </>
      )}
    </Sheet>
  );
}
