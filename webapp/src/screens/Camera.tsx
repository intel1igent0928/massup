// «Камера»: сфоткал еду → ИИ посчитал (если что-то неясно, спросил) → выбрал приём пищи → записано.
// Ниже история всех снимков: что ел, когда, сколько калорий и в какой приём записал.
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { api, apiBlobUrl, type Day, type DaySlot, type Me, type Scan, type TodayData } from '../api';
import { addDays, dateDayMonth, fmt } from '../format';
import { fileToDataUrl } from '../img';
import { haptic, useBackButton } from '../tg';
import { I, Sheet, Spinner, useToast } from '../ui';
import { ItemRow, type Item } from '../sheets/AddFood';
import { LOCALE, tr } from '../i18n';

export type Shot = { file: File; n: number };

type Phase =
  | { kind: 'idle' }
  | { kind: 'busy'; label: string }
  | { kind: 'ask'; scan: Scan }
  | { kind: 'result'; scan: Scan; repeat: boolean }
  | { kind: 'nofood' }
  | { kind: 'saved'; slotName: string | null; kcal: number; protein: number; day: Day };

const toMin = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const nowMin = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};
const r1 = (n: number) => Math.round(n * 10) / 10;
const sum = (items: Item[]) => items.reduce((a, i) => ({ kcal: a.kcal + i.kcal, protein: a.protein + i.protein }), { kcal: 0, protein: 0 });

/** Какой приём предложить: ближайший неотмеченный, иначе ближайший по времени. */
function guessSlot(slots: DaySlot[]): number | null {
  if (!slots.length) return null;
  const now = nowMin();
  const next = slots.filter((s) => s.status === 'pending').find((s) => toMin(s.time) >= now - 60);
  if (next) return next.id;
  return slots.reduce((b, s) => (Math.abs(toMin(s.time) - now) < Math.abs(toMin(b.time) - now) ? s : b)).id;
}

// ---------- фото из истории: грузим с подписью и держим в памяти ----------
const photoCache = new Map<number, Promise<string>>();
function useScanPhoto(id: number | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (id == null) return setUrl(null);
    let alive = true;
    if (!photoCache.has(id)) photoCache.set(id, apiBlobUrl(`/scans/${id}/photo`).catch((e) => { photoCache.delete(id); throw e; }));
    photoCache.get(id)!.then((u) => alive && setUrl(u), () => alive && setUrl(null));
    return () => {
      alive = false;
    };
  }, [id]);
  return url;
}

function Corners() {
  return (
    <>
      <span className="corner tl" />
      <span className="corner tr" />
      <span className="corner bl" />
      <span className="corner br" />
    </>
  );
}

/** Снимок сверху экрана: фото (или текст, если описывал словами). */
function ShotView({ url, text, ratio = '16 / 10', children }: { url: string | null; text?: string; ratio?: string; children?: React.ReactNode }) {
  return (
    <div className="viewfinder" style={{ aspectRatio: ratio }}>
      {url ? <img src={url} alt={tr('Фото еды')} /> : <div style={{ padding: '0 28px', fontSize: 18, fontWeight: 800 }}>{text ? `«${text}»` : ''}</div>}
      {children}
    </div>
  );
}

const timeOf = (iso: string, tz: string) => new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(new Date(iso));

function StatusPill({ scan }: { scan: Scan }) {
  if (scan.status === 'saved') return null;
  const asking = scan.status === 'asking';
  return (
    <span className="pill" style={{ background: asking ? 'var(--violet-soft)' : 'var(--orange-soft)', color: asking ? 'var(--violet)' : 'var(--orange)', padding: '2px 8px', fontSize: 12 }}>
      {asking ? tr('ждёт ответа') : tr('не записано')}
    </span>
  );
}

const scanTitle = (s: Scan) => (s.analysis?.items.length ? s.analysis.items.slice(0, 3).map((i) => i.name).join(', ') : s.text || tr('Еда'));

// ---------- строка истории ----------
function ScanRow({ scan, tz, onOpen }: { scan: Scan; tz: string; onOpen: () => void }) {
  const url = useScanPhoto(scan.hasPhoto ? scan.id : null);
  return (
    <button className="row" onClick={onOpen} style={{ width: '100%', textAlign: 'left', padding: '8px 0' }}>
      <span className="thumb">{url ? <img src={url} alt="" /> : scan.hasPhoto ? <I.image size={22} /> : <span style={{ fontSize: 24 }}>✍️</span>}</span>
      <span className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
        <b style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{scanTitle(scan)}</b>
        <span className="row small muted" style={{ gap: 6 }}>
          {timeOf(scan.createdAt, tz)}
          {scan.status === 'saved' ? ` · ${scan.slotName ?? tr('без приёма')}` : <StatusPill scan={scan} />}
        </span>
      </span>
      <b className="num" style={{ whiteSpace: 'nowrap' }}>
        {fmt(scan.kcal)} <span className="tiny muted">{tr('ккал')}</span>
      </b>
    </button>
  );
}

// ---------- подробности снимка из истории ----------
function ScanSheet({ scan, tz, onClose, onContinue, onRepeat, onDelete }: { scan: Scan | null; tz: string; onClose: () => void; onContinue: (s: Scan) => void; onRepeat: (s: Scan) => void; onDelete: (s: Scan) => void }) {
  const url = useScanPhoto(scan?.hasPhoto ? scan.id : null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => setConfirm(false), [scan?.id]);
  const items = scan?.analysis?.items ?? [];
  return (
    <Sheet open={scan != null} onClose={onClose} title={scan ? `${dateDayMonth(scan.date)}, ${timeOf(scan.createdAt, tz)}` : ''}>
      {scan && (
        <>
          {scan.hasPhoto && (
            <div style={{ borderRadius: 'var(--r-md)', overflow: 'hidden', aspectRatio: '4 / 3', background: 'var(--surface)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {url ? <img src={url} alt={tr('Фото еды')} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Spinner />}
            </div>
          )}
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="small muted">{scan.status === 'saved' ? tr('Записано в «{0}»', scan.slotName ?? tr('без приёма')) : tr('Ещё не записано в день')}</span>
            <StatusPill scan={scan} />
          </div>
          {scan.text && <div className="small">{tr('Ты написал: «')}{scan.text}»</div>}
          {scan.qa.map((x, i) => (
            <div key={i} className="small">
              <span className="muted">{x.q}</span> <b>{x.a}</b>
            </div>
          ))}
          {items.length > 0 && (
            <div className="card col" style={{ padding: 14, gap: 8 }}>
              {items.map((i, n) => (
                <div key={n} className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
                  <span>
                    {i.name} {i.grams > 0 && <span className="tiny muted">{fmt(i.grams)} {tr('г')}</span>}
                  </span>
                  <span className="small num" style={{ whiteSpace: 'nowrap' }}>
                    {fmt(i.kcal)} {tr('ккал ·')}{' '}{fmt(i.protein)} {tr('г белка')}</span>
                </div>
              ))}
              <div className="row" style={{ justifyContent: 'space-between', borderTop: '1px solid var(--line)', paddingTop: 8 }}>
                <b>{tr('Итого')}</b>
                <b className="num">
                  {fmt(scan.kcal)} {tr('ккал ·')}{' '}{fmt(scan.protein)} {tr('г белка')}</b>
              </div>
            </div>
          )}
          {scan.analysis?.comment && <div className="ai-bubble small">{scan.analysis.comment}</div>}
          {scan.status === 'saved' ? (
            <button className="btn btn-soft" onClick={() => onRepeat(scan)}>
              {tr('Съел то же самое ещё раз')}</button>
          ) : (
            <button className="btn btn-primary" onClick={() => onContinue(scan)}>
              {scan.status === 'asking' ? tr('Ответить на вопрос') : tr('Записать в приём пищи')}
            </button>
          )}
          <button className="btn btn-danger" onClick={() => (confirm ? onDelete(scan) : setConfirm(true))}>
            {confirm ? tr('Точно удалить? Еда в дне останется') : tr('Удалить из истории')}
          </button>
        </>
      )}
    </Sheet>
  );
}

export function Camera({ me, shot, onShotUsed, openCamera, onGoToday }: { me: Me; shot: Shot | null; onShotUsed: () => void; openCamera: () => void; onGoToday: () => void }) {
  const toast = useToast();
  const calm = useReducedMotion();
  const tz = me.user.timezone;
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const [day, setDay] = useState<Day | null>(null);
  const [scans, setScans] = useState<Scan[] | null>(null);
  const [open, setOpen] = useState<Scan | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [slotId, setSlotId] = useState<number | null>(null);
  const [own, setOwn] = useState('');
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const gallery = useRef<HTMLInputElement>(null);
  const handled = useRef(0);

  const loadHistory = () => api<{ scans: Scan[] }>('/scans').then((r) => setScans(r.scans), () => setScans((s) => s ?? []));
  useEffect(() => {
    loadHistory();
    api<TodayData>('/today').then((t) => setDay(t.day), () => {});
  }, []);
  useEffect(() => () => void (localUrl && URL.revokeObjectURL(localUrl)), [localUrl]);

  // Фото, снятое кнопкой в меню, приходит сюда.
  useEffect(() => {
    if (!shot || handled.current === shot.n) return;
    handled.current = shot.n;
    onShotUsed();
    void runPhoto(shot.file);
  }, [shot]);

  const active = phase.kind !== 'idle' && phase.kind !== 'busy';
  useBackButton(active, () => setPhase({ kind: 'idle' }));

  const historyUrl = useScanPhoto(!localUrl && (phase.kind === 'ask' || phase.kind === 'result') && phase.scan.hasPhoto ? phase.scan.id : null);
  const shotUrl = localUrl ?? historyUrl;

  function show(scan: Scan, repeat = false) {
    if (scan.analysis && !scan.analysis.isFood) {
      // Не еда — в истории такой снимок не нужен.
      api(`/scans/${scan.id}`, { method: 'DELETE' }).catch(() => {});
      haptic.error();
      setPhase({ kind: 'nofood' });
      return;
    }
    if (scan.status === 'asking' && !repeat) {
      setOwn('');
      setPhase({ kind: 'ask', scan });
    } else {
      setItems((scan.analysis?.items ?? []).map((i) => ({ ...i })));
      setSlotId(day ? guessSlot(day.slots) : null);
      setPhase({ kind: 'result', scan, repeat });
    }
    haptic.soft();
    loadHistory();
  }

  async function runPhoto(file: File) {
    setLocalUrl(URL.createObjectURL(file));
    setWriting(false);
    setPhase({ kind: 'busy', label: tr('Смотрю, что на тарелке…') });
    try {
      const image = await fileToDataUrl(file);
      show(await api<Scan>('/scans', { body: { image } }));
    } catch (e) {
      haptic.error();
      toast((e as Error).message);
      setPhase({ kind: 'idle' });
    }
  }

  async function runText() {
    const t = text.trim();
    if (!t) return;
    setLocalUrl(null);
    setPhase({ kind: 'busy', label: tr('Считаю…') });
    try {
      show(await api<Scan>('/scans', { body: { text: t } }));
      setText('');
      setWriting(false);
    } catch (e) {
      toast((e as Error).message);
      setPhase({ kind: 'idle' });
    }
  }

  async function answer(scan: Scan, a: string) {
    haptic.tap();
    setPhase({ kind: 'busy', label: a ? tr('Пересчитываю с твоим ответом…') : tr('Считаю как есть…') });
    try {
      show(await api<Scan>(`/scans/${scan.id}/answer`, { body: { answer: a } }));
    } catch (e) {
      toast((e as Error).message);
      setPhase({ kind: 'ask', scan });
    }
  }

  async function save(scan: Scan, repeat: boolean) {
    const list = items.filter((i) => i.name.trim()).map((i) => ({ ...i, name: i.name.trim(), grams: Math.round(i.grams), kcal: Math.round(i.kcal), protein: r1(i.protein), fat: r1(i.fat), carbs: r1(i.carbs) }));
    if (!list.length) return;
    const date = day?.date ?? me.today;
    setSaving(true);
    try {
      const d = repeat
        ? await api<Day>('/food', { body: { date, slotId, items: list, source: 'ai' } })
        : (await api<{ scan: Scan; day: Day }>(`/scans/${scan.id}/save`, { body: { date, slotId, items: list } })).day;
      const t = sum(list);
      setDay(d);
      haptic.success();
      setPhase({ kind: 'saved', slotName: d.slots.find((s) => s.id === slotId)?.name ?? null, kcal: t.kcal, protein: t.protein, day: d });
      loadHistory();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const groups = useMemo(() => {
    const today = day?.date ?? me.today;
    const label = (d: string) => (d === today ? tr('Сегодня') : d === addDays(today, -1) ? tr('Вчера') : dateDayMonth(d));
    const out: { label: string; scans: Scan[] }[] = [];
    for (const s of scans ?? []) {
      const l = label(s.date);
      if (out.at(-1)?.label === l) out.at(-1)!.scans.push(s);
      else out.push({ label: l, scans: [s] });
    }
    return out;
  }, [scans, day?.date, me.today]);

  const cancel = (msg?: string) => {
    setPhase({ kind: 'idle' });
    if (msg) toast(msg);
  };

  const history = (
    <section className="col" aria-label={tr('История снимков')} style={{ gap: 4, marginTop: 6 }}>
      <h2 className="h2">{tr('История')}</h2>
      {scans == null ? (
        <div style={{ color: 'var(--blue)', padding: 12 }}>
          <Spinner />
        </div>
      ) : scans.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>
          {tr('Тут будут все твои снимки еды: что ел, сколько калорий и в какой приём записал.')}</p>
      ) : (
        groups.map((g) => (
          <div key={g.label} className="col" style={{ gap: 0 }}>
            <div className="small muted" style={{ fontWeight: 800, marginTop: 8 }}>
              {g.label}
            </div>
            {g.scans.map((s) => (
              <ScanRow key={s.id} scan={s} tz={tz} onOpen={() => setOpen(s)} />
            ))}
          </div>
        ))
      )}
    </section>
  );

  // ---------- экраны ----------
  let body: React.ReactNode;
  if (phase.kind === 'busy') {
    body = (
      <ShotView url={localUrl} ratio="4 / 3">
        <div className="shot-dim" />
        <Corners />
        {!calm && <motion.div className="scanline" initial={{ top: '10%' }} animate={{ top: ['10%', '90%', '10%'] }} transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }} />}
        <div className="col" style={{ position: 'relative', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 17 }}>
          <Spinner />
          {phase.label}
        </div>
      </ShotView>
    );
  } else if (phase.kind === 'ask') {
    const s = phase.scan;
    body = (
      <>
        <ShotView url={shotUrl} text={s.text} />
        <div className="ai-bubble col" style={{ gap: 6 }}>
          <span className="tiny" style={{ color: 'var(--violet)', fontWeight: 800 }}>
            {tr('Хочу уточнить, чтобы посчитать точнее')}</span>
          <b style={{ fontSize: 19, lineHeight: 1.25 }}>{s.question}</b>
        </div>
        {s.options.length > 0 && (
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            {s.options.map((o) => (
              <button key={o} className="answer" onClick={() => answer(s, o)}>
                {o}
              </button>
            ))}
          </div>
        )}
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (own.trim()) void answer(s, own.trim());
          }}
        >
          <input value={own} onChange={(e) => setOwn(e.target.value)} placeholder={tr('Или напиши свой ответ')} maxLength={200} aria-label={tr('Свой ответ')} />
          <button className="icon-btn" type="submit" aria-label={tr('Ответить')} disabled={!own.trim()} style={{ background: 'var(--violet)', color: '#fff' }}>
            <I.send size={20} />
          </button>
        </form>
        {s.analysis && s.analysis.kcalMax > 0 && (
          <p className="small muted" style={{ margin: 0 }}>
            {tr('Пока выходит примерно')}{' '}{fmt(s.analysis.kcalMin)}–{fmt(s.analysis.kcalMax)} {tr('ккал.')}</p>
        )}
        <button className="btn btn-ghost" onClick={() => answer(s, '')}>
          {tr('Не знаю, считай как есть')}</button>
      </>
    );
  } else if (phase.kind === 'result') {
    const s = phase.scan;
    const t = sum(items);
    const slots = day?.slots ?? [];
    const slotName = slots.find((x) => x.id === slotId)?.name;
    body = (
      <>
        <ShotView url={shotUrl} text={s.text} />
        <div className="card col" style={{ background: 'var(--orange-soft)', gap: 2 }}>
          <span className="small muted">{phase.repeat ? tr('Съел то же самое') : tr('Примерно на тарелке')}</span>
          <div className="num" style={{ fontSize: 44, fontWeight: 900, lineHeight: 1.05, letterSpacing: '-0.02em' }}>
            {fmt(t.kcal)} <span style={{ fontSize: 18 }}>{tr('ккал')}</span>
          </div>
          <span className="small">
            {tr('белок')}{' '}<b>{fmt(t.protein)} {tr('г')}</b>
            {!phase.repeat && s.analysis && s.analysis.kcalMax > 0 && (
              <span className="muted">
                {' '}
                {tr('· ИИ оценил от')}{' '}{fmt(s.analysis.kcalMin)} {tr('до')}{' '}{fmt(s.analysis.kcalMax)}
              </span>
            )}
          </span>
        </div>
        {!phase.repeat && s.qa.length > 0 && <div className="small muted">{tr('Ты уточнил:')}{' '}{s.qa.map((x) => x.a).join(', ')}</div>}
        {!phase.repeat && s.analysis?.comment && <div className="ai-bubble small">{s.analysis.comment}</div>}

        <div className="row" style={{ justifyContent: 'space-between', marginTop: 4 }}>
          <h2 className="h2">{tr('Что на тарелке')}</h2>
          <span className="tiny muted">{tr('граммы можно поправить')}</span>
        </div>
        <AnimatePresence initial={false}>
          {items.map((it, n) => (
            <ItemRow key={n} item={it} onChange={(v) => setItems((l) => l.map((x, k) => (k === n ? v : x)))} onRemove={() => setItems((l) => l.filter((_, k) => k !== n))} />
          ))}
        </AnimatePresence>
        {items.length === 0 && <p className="small muted" style={{ margin: 0 }}>{tr('Ты убрал всё. Переснимай или вернись назад.')}</p>}

        <h2 className="h2" style={{ marginTop: 4 }}>{tr('Это на какой приём?')}</h2>
        <div className="slot-pick" role="radiogroup" aria-label={tr('Приём пищи')}>
          {slots.map((x) => (
            <button key={x.id} role="radio" aria-checked={slotId === x.id} className={`slot-opt ${slotId === x.id ? 'on' : ''}`} onClick={() => (haptic.select(), setSlotId(x.id))}>
              <b>{x.name}</b>
              <span className="tiny muted">
                {x.time}
                {x.status === 'done' ? tr(' · уже ел') : ''}
              </span>
            </button>
          ))}
          <button role="radio" aria-checked={slotId == null} className={`slot-opt ${slotId == null ? 'on' : ''}`} onClick={() => (haptic.select(), setSlotId(null))}>
            <b>{tr('Без приёма')}</b>
            <span className="tiny muted">{tr('перекусил вне плана')}</span>
          </button>
        </div>
        <motion.button whileTap={{ scale: 0.97 }} className="btn btn-primary" style={{ minHeight: 56 }} disabled={!items.length || saving} onClick={() => save(s, phase.repeat)}>
          {saving ? <Spinner /> : slotName ? tr('Записать в «{0}»', slotName) : tr('Записать без приёма')}
        </motion.button>
        <div className="row">
          {!phase.repeat && (
            <button className="btn btn-ghost" style={{ flex: 1 }} onClick={openCamera}>
              {tr('Переснять')}</button>
          )}
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={() => cancel(phase.repeat ? undefined : tr('Снимок в истории, запишешь потом'))}>
            {tr('Не записывать')}</button>
        </div>
      </>
    );
  } else if (phase.kind === 'nofood') {
    body = (
      <>
        <ShotView url={localUrl} ratio="4 / 3" />
        <div className="card col" style={{ background: 'var(--yellow-soft)' }}>
          <b style={{ fontSize: 18 }}>{tr('Не вижу тут еды 🤔')}</b>
          <span className="small muted">{tr('Сфоткай тарелку поближе и при свете или опиши словами, что съел.')}</span>
        </div>
        <button className="btn btn-primary" onClick={openCamera}>
          {tr('Переснять')}</button>
        <button
          className="btn btn-ghost"
          onClick={() => {
            setPhase({ kind: 'idle' });
            setWriting(true);
          }}
        >
          {tr('Написать словами')}</button>
      </>
    );
  } else if (phase.kind === 'saved') {
    const left = Math.max(0, phase.day.norm.kcal - phase.day.eaten.kcal);
    const pLeft = Math.max(0, phase.day.norm.protein - phase.day.eaten.protein);
    body = (
      <>
        <motion.div initial={{ scale: 0.9, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 380, damping: 24 }} className="card col" style={{ background: 'var(--green-soft)', alignItems: 'center', textAlign: 'center', gap: 6, padding: 24 }}>
          <span style={{ width: 64, height: 64, borderRadius: '50%', background: 'var(--green)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <I.check size={34} />
          </span>
          <b style={{ fontSize: 22 }}>{phase.slotName ? tr('Записал в «{0}»', phase.slotName) : tr('Записал без приёма')}</b>
          <span className="muted">
            +{fmt(phase.kcal)} {tr('ккал, белок')}{' '}{fmt(phase.protein)} {tr('г')}</span>
          <span style={{ fontWeight: 800, color: 'var(--green)' }}>{left > 0 ? tr('Сегодня осталось {0} ккал и {1} г белка', fmt(left), fmt(pLeft)) : tr('Норма на сегодня добрана 🔥')}</span>
        </motion.div>
        <div className="row">
          <button className="btn btn-primary" style={{ flex: 1 }} onClick={openCamera}>
            {tr('Сфоткать ещё')}</button>
          <button className="btn btn-ghost" style={{ flex: 1 }} onClick={onGoToday}>
            {tr('На «Сегодня»')}</button>
        </div>
        {history}
      </>
    );
  } else {
    body = (
      <>
        {!me.cameraAi && (
          <div className="card small" style={{ background: 'var(--yellow-soft)' }}>
            {tr('ИИ пока не подключён, поэтому считать по фото я не могу. Когда добавишь ключ в .env на сервере, камера заработает. А пока добавляй еду вручную на «Сегодня».')}</div>
        )}
        <motion.button whileTap={{ scale: 0.98 }} className="viewfinder" onClick={openCamera} disabled={!me.cameraAi} aria-label={tr('Сфоткать еду')}>
          <Corners />
          <I.camera size={52} />
          <b style={{ fontSize: 22 }}>{tr('Сфоткать еду')}</b>
          <span className="small" style={{ opacity: 0.9 }}>
            {tr('посчитаю сам, а если что-то неясно, спрошу')}</span>
        </motion.button>
        <div className="row">
          <button className="btn btn-ghost btn-sm" style={{ flex: 1, minHeight: 48 }} disabled={!me.cameraAi} onClick={() => gallery.current?.click()}>
            <I.image size={20} /> {tr('Из галереи')}</button>
          <button className="btn btn-ghost btn-sm" style={{ flex: 1, minHeight: 48 }} disabled={!me.cameraAi} onClick={() => setWriting((w) => !w)}>
            {tr('✍️ Словами')}</button>
        </div>
        <AnimatePresence initial={false}>
          {writing && (
            <motion.form
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="col"
              style={{ overflow: 'hidden' }}
              onSubmit={(e) => {
                e.preventDefault();
                void runText();
              }}
            >
              <textarea rows={2} value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder={tr('Например: тарелка плова и 2 куска нона')} aria-label={tr('Что съел')} autoFocus />
              <button className="btn btn-primary" type="submit" disabled={!text.trim()}>
                {tr('Посчитать')}</button>
            </motion.form>
          )}
        </AnimatePresence>
        {me.aiProvider === 'gemini' && (
          <div className="small muted" style={{ textAlign: 'center' }}>
            {tr('Бесплатный ИИ: до')}{' '}{me.photoLimit} {tr('фото в день. Фото смотрит Google, так что снимай только еду.')}</div>
        )}
        {history}
      </>
    );
  }

  return (
    <div className="screen">
      <div className="row" style={{ justifyContent: 'space-between', minHeight: 44 }}>
        <h1 className="h1">{tr('Камера')}</h1>
        {active && (
          <button className="icon-btn" aria-label={tr('Назад к камере')} onClick={() => cancel(phase.kind === 'result' && !phase.repeat ? tr('Снимок в истории, запишешь потом') : undefined)}>
            <I.x size={20} />
          </button>
        )}
      </div>
      {body}
      <input
        ref={gallery}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void runPhoto(f);
        }}
      />
      <ScanSheet
        scan={open}
        tz={tz}
        onClose={() => setOpen(null)}
        onContinue={(s) => {
          setOpen(null);
          setLocalUrl(null);
          show(s);
        }}
        onRepeat={(s) => {
          setOpen(null);
          setLocalUrl(null);
          show(s, true);
        }}
        onDelete={async (s) => {
          setOpen(null);
          try {
            await api(`/scans/${s.id}`, { method: 'DELETE' });
            setScans((l) => l?.filter((x) => x.id !== s.id) ?? l);
            toast(tr('Убрал из истории'));
          } catch (e) {
            toast((e as Error).message);
          }
        }}
      />
    </div>
  );
}
