// «Тело» на экране прогресса: талия раз в месяц, фото «было / стало», рост рабочих весов в зале.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, apiBlobUrl, type BodyData } from '../api';
import { dateShort, kg } from '../format';
import { fileToDataUrl } from '../img';
import { haptic } from '../tg';
import { I, Picker, Sheet, Spinner, Stepper, useToast } from '../ui';
import { w as wfmt } from '../sheets/Workout';
import { tr } from '../i18n';

// ---------- фото: грузим с подписью и держим в памяти ----------
const urlCache = new Map<number, Promise<string>>();
function usePhoto(id: number | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (id == null) return setUrl(null);
    let alive = true;
    if (!urlCache.has(id)) urlCache.set(id, apiBlobUrl(`/photos/${id}`).catch((e) => { urlCache.delete(id); throw e; }));
    urlCache.get(id)!.then((u) => alive && setUrl(u), () => alive && setUrl(null));
    return () => {
      alive = false;
    };
  }, [id]);
  return url;
}

function Photo({ id, style, alt }: { id: number; style?: React.CSSProperties; alt: string }) {
  const url = usePhoto(id);
  return (
    <div style={{ background: 'var(--surface)', borderRadius: 14, overflow: 'hidden', aspectRatio: '3 / 4', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink3)', ...style }}>
      {url ? <motion.img initial={{ opacity: 0 }} animate={{ opacity: 1 }} src={url} alt={alt} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Spinner />}
    </div>
  );
}

// ---------- талия ----------
function WaistSheet({ open, onClose, initial, onSaved }: { open: boolean; onClose: () => void; initial: number; onSaved: (b: BodyData) => void }) {
  const toast = useToast();
  const [cm, setCm] = useState(initial);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (open) setCm(initial);
  }, [open, initial]);
  const save = async () => {
    setSaving(true);
    try {
      onSaved(await api<BodyData>('/waist', { body: { cm } }));
      haptic.success();
      toast(tr('Записал талию {0} см', kg(cm)));
      onClose();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title={tr('Талия')}>
      <div className="small muted">{tr('Сантиметр на уровне пупка, утром, на спокойном выдохе. Раз в месяц хватает.')}</div>
      <Stepper label={tr('обхват талии')} value={cm} step={0.5} min={50} max={150} format={(n) => kg(n)} suffix={tr('см')} onChange={setCm} />
      <button className="btn btn-primary" disabled={saving} onClick={save}>
        {saving ? <Spinner /> : tr('Записать {0} см', kg(cm))}
      </button>
    </Sheet>
  );
}

function WaistCard({ b, onBody }: { b: BodyData; onBody: (b: BodyData) => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const last = b.waists.at(-1);
  const first = b.waists[0];
  const diff = last && first && last !== first ? last.cm - first.cm : null;
  const remove = async (id: number) => {
    haptic.tap();
    try {
      onBody(await api<BodyData>(`/waist/${id}`, { method: 'DELETE' }));
    } catch (e) {
      toast((e as Error).message);
    }
  };
  return (
    <section className="card col" style={{ background: 'var(--card)', border: '1.5px solid var(--line)' }} aria-label={tr('Талия')}>
      <div className="between">
        <div className="row" style={{ gap: 8 }}>
          <span style={{ color: 'var(--blue)', display: 'flex' }}><I.ruler /></span>
          <b>{tr('Талия')}</b>
        </div>
        {b.waistDue && <span className="pill" style={{ background: 'var(--yellow-soft)', color: 'var(--yellow-ink)' }}>{tr('пора измерить')}</span>}
      </div>
      {last ? (
        <div className="row" style={{ alignItems: 'baseline', gap: 8 }}>
          <span className="num" style={{ fontSize: 30, fontWeight: 900 }}>{kg(last.cm)}</span>
          <span style={{ fontWeight: 800 }}>{tr('см')}</span>
          {diff != null && (
            <span className="small muted num" style={{ fontWeight: 700 }}>
              {diff > 0 ? '+' : diff < 0 ? '−' : ''}
              {kg(Math.abs(diff))} {tr('с')}{' '}{dateShort(first.date)}
            </span>
          )}
        </div>
      ) : (
        <div className="small muted">{tr('Вес растёт, а талия почти нет — значит, растут мышцы, а не живот. Измеряй раз в месяц.')}</div>
      )}
      {b.waistNote && <div className="small" style={{ fontWeight: 600 }}>{b.waistNote}</div>}
      {b.waists.length > 1 && (
        <div className="col" style={{ gap: 0 }}>
          {[...b.waists].reverse().slice(0, 4).map((x) => (
            <div key={x.id} className="between small" style={{ padding: '4px 0', borderBottom: '1px solid var(--line)' }}>
              <span className="muted" style={{ fontWeight: 700 }}>{dateShort(x.date)}</span>
              <span className="row" style={{ gap: 2 }}>
                <b className="num">{kg(x.cm)} {tr('см')}</b>
                <button aria-label={tr('Удалить замер {0}', dateShort(x.date))} onClick={() => remove(x.id)} style={{ width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink3)' }}>
                  <I.x size={14} />
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
      <button className="btn btn-soft btn-sm" style={{ width: '100%' }} onClick={() => setOpen(true)}>
        {tr('Записать талию')}</button>
      <WaistSheet open={open} onClose={() => setOpen(false)} initial={last?.cm ?? 78} onSaved={onBody} />
    </section>
  );
}

// ---------- фото «было / стало» ----------
function CompareSheet({ b, open, onClose, aiEnabled }: { b: BodyData; open: boolean; onClose: () => void; aiEnabled: boolean }) {
  const toast = useToast();
  const [a, setA] = useState<number | null>(null);
  const [c, setC] = useState<number | null>(null);
  const [reply, setReply] = useState('');
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!open) return;
    setA(b.photos[0]?.id ?? null);
    setC(b.photos.at(-1)?.id ?? null);
    setReply('');
  }, [open]);
  const ask = async () => {
    if (a == null || c == null) return;
    setAsking(true);
    try {
      const r = await api<{ reply: string }>('/photos/compare', { body: { a, b: c } });
      setReply(r.reply);
      haptic.success();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setAsking(false);
    }
  };
  const pick = (value: number | null, set: (v: number) => void, label: string) => (
    <div className="grow">
      <span className="label">{label}</span>
      <Picker
        title={tr('Фото «{0}»', label.toLowerCase())}
        value={value}
        options={b.photos.map((p) => ({ value: p.id, label: dateShort(p.date) }))}
        onChange={(v) => {
          set(v);
          setReply('');
        }}
      />
    </div>
  );
  return (
    <Sheet open={open} onClose={onClose} title={tr('Было / стало')}>
      <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
        <div className="grow col" style={{ gap: 8 }}>
          {pick(a, setA, tr('Было'))}
          {a != null && <Photo id={a} alt={tr('Было')} />}
        </div>
        <div className="grow col" style={{ gap: 8 }}>
          {pick(c, setC, tr('Стало'))}
          {c != null && <Photo id={c} alt={tr('Стало')} />}
        </div>
      </div>
      {aiEnabled && a !== c && (
        <button className="btn btn-soft" disabled={asking} onClick={ask}>
          {asking ? <Spinner /> : <I.spark />} {asking ? tr('Тренер смотрит…') : tr('Что скажет тренер')}
        </button>
      )}
      <AnimatePresence>
        {reply && (
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="card small" style={{ whiteSpace: 'pre-wrap', fontWeight: 600 }}>
            {reply}
          </motion.div>
        )}
      </AnimatePresence>
    </Sheet>
  );
}

function PhotoSheet({ id, date, onClose, onBody }: { id: number | null; date: string; onClose: () => void; onBody: (b: BodyData) => void }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  useEffect(() => setConfirm(false), [id]);
  const remove = async () => {
    if (id == null) return;
    if (!confirm) return setConfirm(true);
    try {
      onBody(await api<BodyData>(`/photos/${id}`, { method: 'DELETE' }));
      urlCache.delete(id);
      toast(tr('Фото удалено'));
      onClose();
    } catch (e) {
      toast((e as Error).message);
    }
  };
  return (
    <Sheet open={id !== null} onClose={onClose} title={date ? dateShort(date) : tr('Фото')}>
      {id != null && <Photo id={id} alt={tr('Фото {0}', date)} style={{ borderRadius: 20 }} />}
      <button className="btn btn-danger" onClick={remove}>
        <I.trash /> {confirm ? tr('Точно удалить? Нажми ещё раз') : tr('Удалить фото')}
      </button>
    </Sheet>
  );
}

function PhotosCard({ b, onBody, aiEnabled }: { b: BodyData; onBody: (b: BodyData) => void; aiEnabled: boolean }) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [view, setView] = useState<{ id: number; date: string } | null>(null);
  const [compare, setCompare] = useState(false);
  const upload = async (file: File) => {
    setUploading(true);
    try {
      const image = await fileToDataUrl(file, 1280, 0.85);
      onBody(await api<BodyData>('/photos', { body: { image } }));
      haptic.success();
      toast(tr('Фото сохранено'));
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };
  return (
    <section className="card col" style={{ background: 'var(--card)', border: '1.5px solid var(--line)' }} aria-label={tr('Фото тела')}>
      <div className="row" style={{ gap: 8 }}>
        <span style={{ color: 'var(--blue)', display: 'flex' }}><I.image /></span>
        <b>{tr('Фото тела')}</b>
      </div>
      <div className="small muted">{tr('Раз в 2–4 недели, при одном свете и в одной позе. Видишь их только ты, удалить можно в любой момент.')}</div>
      {b.photos.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
          {[...b.photos].reverse().slice(0, 6).map((p) => (
            <button key={p.id} onClick={() => setView(p)} style={{ position: 'relative' }} aria-label={tr('Фото {0}', dateShort(p.date))}>
              <Photo id={p.id} alt={tr('Фото {0}', p.date)} />
              <span className="tiny" style={{ position: 'absolute', left: 6, bottom: 6, background: 'rgba(29,33,48,.7)', color: '#fff', borderRadius: 8, padding: '2px 6px', fontWeight: 800 }}>{dateShort(p.date)}</span>
            </button>
          ))}
        </div>
      )}
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-soft btn-sm" style={{ flex: 1 }} disabled={uploading} onClick={() => fileRef.current?.click()}>
          {uploading ? <Spinner /> : <I.camera size={18} />} {tr('Добавить фото')}</button>
        {b.photos.length >= 2 && (
          <button className="btn btn-ghost btn-sm" style={{ flex: 1 }} onClick={() => setCompare(true)}>
            {tr('Было / стало')}</button>
        )}
      </div>
      <PhotoSheet id={view?.id ?? null} date={view?.date ?? ''} onClose={() => setView(null)} onBody={onBody} />
      <CompareSheet b={b} open={compare} onClose={() => setCompare(false)} aiEnabled={aiEnabled} />
    </section>
  );
}

// ---------- зал ----------
function LiftsCard({ b }: { b: BodyData }) {
  if (!b.lifts.length) return null;
  return (
    <section className="card col" style={{ background: 'var(--card)', border: '1.5px solid var(--line)' }} aria-label={tr('Рабочие веса')}>
      <div className="row" style={{ gap: 8 }}>
        <span style={{ color: 'var(--violet)', display: 'flex' }}><I.dumbbell /></span>
        <b>{tr('Рабочие веса')}</b>
      </div>
      {b.lifts.map((l) => {
        const d = l.last.weight - l.first.weight;
        return (
          <div key={l.exercise} className="between small" style={{ padding: '6px 0', borderBottom: '1px solid var(--line)' }}>
            <span>
              <b>{l.exercise}</b>
              <span className="muted">, {l.sessions} {tr('трен.')}</span>
            </span>
            <span className="num" style={{ fontWeight: 800 }}>
              {l.first.weight > 0 || l.last.weight > 0 ? tr('{0} → {1} кг', wfmt(l.first.weight), wfmt(l.last.weight)) : tr('{0} → {1} повт.', l.first.reps, l.last.reps)}
              {d > 0 && <span style={{ color: 'var(--green)', marginLeft: 6 }}>+{wfmt(d)}</span>}
            </span>
          </div>
        );
      })}
      <div className="tiny muted">{tr('Веса растут — значит, растут мышцы, а не живот.')}</div>
    </section>
  );
}

export function BodySection({ aiEnabled }: { aiEnabled: boolean }) {
  const toast = useToast();
  const [b, setB] = useState<BodyData | null>(null);
  useEffect(() => {
    api<BodyData>('/body').then(setB, (e: Error) => toast(e.message));
  }, []);
  if (!b) return null;
  return (
    <section className="col" aria-label={tr('Тело')}>
      <h2 className="h2" style={{ marginTop: 6 }}>{tr('Тело')}</h2>
      <WaistCard b={b} onBody={setB} />
      <PhotosCard b={b} onBody={setB} aiEnabled={aiEnabled} />
      <LiftsCard b={b} />
    </section>
  );
}
