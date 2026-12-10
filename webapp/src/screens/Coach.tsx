// Экран «Тренер»: чат с ИИ, который знает твою норму, вес и что ты сегодня съел.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, type CoachMsg } from '../api';
import { haptic } from '../tg';
import { ErrorBox, I, Spinner, useToast } from '../ui';
import { tr } from '../i18n';

const QUICK = [tr('Чем добрать сегодня?'), tr('Что съесть сейчас?'), tr('Список покупок на неделю'), tr('Почему вес стоит?'), tr('Что есть перед залом?')];

function Bubble({ m }: { m: CoachMsg }) {
  const mine = m.role === 'user';
  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, y: 10, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 380, damping: 30 }}
      style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '86%' }}
    >
      {m.kind === 'report' && <div className="tiny" style={{ fontWeight: 800, color: 'var(--blue)', margin: '0 0 4px 4px' }}>{tr('Отчёт за неделю')}</div>}
      <div
        style={{
          background: mine ? 'var(--blue)' : m.kind === 'report' ? 'var(--blue-soft)' : 'var(--surface)',
          color: mine ? '#fff' : 'var(--ink)',
          borderRadius: mine ? '20px 20px 6px 20px' : '20px 20px 20px 6px',
          padding: '10px 14px',
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere',
          fontSize: 15.5,
          fontWeight: 600,
        }}
      >
        {m.text}
      </div>
    </motion.div>
  );
}

function Typing() {
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} style={{ alignSelf: 'flex-start', background: 'var(--surface)', borderRadius: '20px 20px 20px 6px', padding: '14px 16px', display: 'flex', gap: 5 }} aria-label={tr('Тренер печатает')}>
      {[0, 1, 2].map((i) => (
        <motion.span key={i} animate={{ y: [0, -4, 0], opacity: [0.4, 1, 0.4] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }} style={{ width: 7, height: 7, borderRadius: 4, background: 'var(--ink3)' }} />
      ))}
    </motion.div>
  );
}

/** aiEnabled — можно задавать вопросы тренеру; foodAi — ИИ вообще подключён (хотя бы считает еду). */
export function Coach({ aiEnabled, foodAi }: { aiEnabled: boolean; foodAi: boolean }) {
  const toast = useToast();
  const [msgs, setMsgs] = useState<CoachMsg[] | null>(null);
  const [err, setErr] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  const load = () => {
    setErr('');
    api<{ messages: CoachMsg[] }>('/coach').then((r) => setMsgs(r.messages), (e: Error) => setErr(e.message));
  };
  useEffect(load, []);

  useLayoutEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [msgs?.length, sending]);

  // Поле ввода растёт до 4 строк.
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [text]);

  const send = async (raw: string) => {
    const t = raw.trim();
    if (!t || sending) return;
    haptic.tap();
    const mine: CoachMsg = { id: -Date.now(), role: 'user', text: t, kind: 'chat', at: new Date().toISOString() };
    setMsgs((m) => [...(m ?? []), mine]);
    setText('');
    setSending(true);
    try {
      const r = await api<{ reply: string }>('/coach', { body: { text: t } });
      haptic.soft();
      setMsgs((m) => [...(m ?? []), { id: -Date.now() - 1, role: 'assistant', text: r.reply, kind: 'chat', at: new Date().toISOString() }]);
    } catch (e) {
      toast((e as Error).message);
      // Возвращаем текст в поле, чтобы не набирать заново.
      setMsgs((m) => (m ?? []).filter((x) => x.id !== mine.id));
      setText(t);
    } finally {
      setSending(false);
    }
  };

  const clear = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      window.setTimeout(() => setConfirmClear(false), 3000);
      return;
    }
    try {
      await api('/coach', { method: 'DELETE' });
      setMsgs([]);
      setConfirmClear(false);
      toast(tr('Чат очищен'));
    } catch (e) {
      toast((e as Error).message);
    }
  };

  return (
    <div className="screen" style={{ paddingBottom: aiEnabled ? 'calc(170px + var(--safe-bottom))' : undefined }}>
      <header className="between">
        <h1 className="h1">{tr('Тренер')}</h1>
        {!!msgs?.length && (
          <button className="btn btn-sm btn-ghost" onClick={clear} style={{ color: confirmClear ? 'var(--red)' : 'var(--ink2)' }}>
            <I.trash size={18} /> {confirmClear ? tr('Точно очистить?') : tr('Очистить')}
          </button>
        )}
      </header>

      {!aiEnabled && (
        <div className="card col" style={{ background: 'var(--yellow-soft)' }}>
          <b>{foodAi ? tr('Вопросы тренеру выключены') : tr('ИИ пока не подключён')}</b>
          <div className="small">
            {foodAi
              ? tr('Сейчас работает бесплатный ИИ: он считает еду в «Камере». Итоги недели приходят сюда и в бот, их считают формулы.')
              : tr('Тренер заработает, когда на сервере будет ключ ИИ. Как подключить — в README, раздел «ИИ».')}
          </div>
        </div>
      )}
      {err && <ErrorBox text={err} onRetry={load} />}
      {!msgs && !err && (
        <div className="row small muted">
          <Spinner /> {tr('Загружаю…')}</div>
      )}

      {msgs && (
        <div className="col" style={{ gap: 10 }} aria-live="polite">
          {msgs.length === 0 && (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="col" style={{ gap: 12 }}>
              <Bubble m={{ id: 0, role: 'assistant', kind: 'chat', at: '', text: tr('Привет 💪 Я знаю твою норму, вес и что ты сегодня съел. Спрашивай про еду, белок, сон или зал — отвечу под тебя.') }} />
              {aiEnabled && (
                <div className="col" style={{ gap: 8, alignItems: 'flex-start' }}>
                  {QUICK.slice(0, 4).map((q) => (
                    <button key={q} className="chip" style={{ background: 'var(--card)', boxShadow: 'inset 0 0 0 1.5px var(--line)' }} onClick={() => send(q)}>
                      {q}
                    </button>
                  ))}
                </div>
              )}
            </motion.div>
          )}
          {msgs.map((m) => (
            <Bubble key={m.id} m={m} />
          ))}
          <AnimatePresence>{sending && <Typing />}</AnimatePresence>
          <div ref={bottom} />
        </div>
      )}

      {aiEnabled && (
        <div style={{ position: 'fixed', left: 0, right: 0, bottom: 'calc(66px + var(--safe-bottom))', zIndex: 15, background: 'var(--tabbar)', backdropFilter: 'blur(12px)', borderTop: '1px solid var(--line)' }}>
          <div style={{ maxWidth: 480, margin: '0 auto', padding: '8px 12px 10px' }}>
            {!!msgs?.length && !text && (
              <div className="chips" style={{ marginBottom: 8 }}>
                {QUICK.map((q) => (
                  <button key={q} className="chip" disabled={sending} style={{ fontSize: 13, padding: '6px 12px' }} onClick={() => send(q)}>
                    {q}
                  </button>
                ))}
              </div>
            )}
            <form
              className="row"
              style={{ alignItems: 'flex-end', gap: 8 }}
              onSubmit={(e) => {
                e.preventDefault();
                send(text);
              }}
            >
              <textarea
                ref={input}
                rows={1}
                value={text}
                maxLength={1000}
                placeholder={tr('Спроси тренера…')}
                aria-label={tr('Сообщение тренеру')}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    send(text);
                  }
                }}
                style={{ minHeight: 46, borderRadius: 23, padding: '11px 16px', fontSize: 16, lineHeight: 1.4, background: 'var(--surface)', border: 0 }}
              />
              <motion.button whileTap={{ scale: 0.9 }} type="submit" className="icon-btn" disabled={!text.trim() || sending} aria-label={tr('Отправить')} style={{ width: 46, height: 46, background: 'var(--blue)', color: '#fff' }}>
                {sending ? <Spinner /> : <I.send size={20} />}
              </motion.button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
