// Экран «Прогресс»: график веса, еда за 2 недели, календарь дней (с правкой задним числом), тело, взвешивания.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, type Progress } from '../api';
import { addDays, addMonths, dateShort, daysBetween, kg, monthTitle, plural, signedKg, weekdayMon0 } from '../format';
import { haptic } from '../tg';
import { ErrorBox, I, Segmented, Spinner, useToast } from '../ui';
import { IntakeChart } from '../components/IntakeChart';
import { BodySection } from '../components/Body';
import { DaySheet } from '../sheets/DaySheet';
import { tr } from '../i18n';

type Range = 'month' | 'all';
const DAY_MS = 86_400_000;
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`);

// ---------- график веса ----------
function WeightChart({ p, range }: { p: Progress; range: Range }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(340);
  const [hover, setHover] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const H = 230;
  const pad = { l: 34, r: 20, t: 16, b: 26 };
  const from = range === 'month' ? addDays(p.today, -29) : (p.plan?.startDate ?? p.series[0]?.date ?? addDays(p.today, -29));
  const to = range === 'month' ? p.today : (p.plan && p.plan.targetDate > p.today ? p.plan.targetDate : p.today);
  const pts = p.series.filter((s) => s.date >= from && s.date <= to);

  // План: прямая от старта до цели.
  const planAt = (d: string) => {
    if (!p.plan) return null;
    const total = daysBetween(p.plan.startDate, p.plan.targetDate);
    if (total <= 0) return p.plan.target;
    const k = Math.min(1, Math.max(0, daysBetween(p.plan.startDate, d) / total));
    return p.plan.start + (p.plan.target - p.plan.start) * k;
  };
  const planFrom = planAt(from < (p.plan?.startDate ?? from) ? p.plan!.startDate : from);
  const planTo = planAt(to);

  const values = pts.flatMap((s) => (s.weight != null ? [s.weight, s.trend] : [s.trend]));
  if (planFrom != null) values.push(planFrom);
  if (planTo != null) values.push(planTo);
  if (!values.length) values.push(p.plan?.start ?? 70);
  let lo = Math.floor(Math.min(...values) - 0.4);
  let hi = Math.ceil(Math.max(...values) + 0.4);
  if (hi - lo < 3) hi = lo + 3;
  const stepY = hi - lo > 8 ? 2 : 1;
  lo = Math.floor(lo / stepY) * stepY;

  const x = (d: string) => pad.l + ((ms(d) - ms(from)) / Math.max(DAY_MS, ms(to) - ms(from))) * (w - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
  const ticks: number[] = [];
  for (let v = lo; v <= hi; v += stepY) ticks.push(v);

  const trendPath = pts.map((s, i) => `${i ? 'L' : 'M'}${x(s.date).toFixed(1)},${y(s.trend).toFixed(1)}`).join('');
  const dots = pts.filter((s) => s.weight != null);
  const last = pts.at(-1);
  const planStartDate = p.plan && p.plan.startDate > from ? p.plan.startDate : from;
  const h = hover != null ? pts[hover] : null;

  const onPointer = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!pts.length) return;
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    let best = 0;
    pts.forEach((s, i) => {
      if (Math.abs(x(s.date) - px) < Math.abs(x(pts[best].date) - px)) best = i;
    });
    if (best !== hover) haptic.select();
    setHover(best);
  };

  return (
    <div ref={box} style={{ position: 'relative' }}>
      <svg width={w} height={H} role="img" aria-label={tr('График веса')} onPointerDown={onPointer} onPointerMove={(e) => e.buttons && onPointer(e)} onPointerLeave={() => setHover(null)} style={{ display: 'block', touchAction: 'pan-y' }}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} stroke="var(--line)" />
            <text x={pad.l - 8} y={y(v) + 4} textAnchor="end" fontSize="11" fill="var(--ink3)" fontWeight="700">{v}</text>
          </g>
        ))}
        {[from, to].map((d, i) => (
          <text key={d} x={i ? w - pad.r : pad.l} y={H - 6} textAnchor={i ? 'end' : 'start'} fontSize="11" fill="var(--ink3)" fontWeight="700">{dateShort(d)}</text>
        ))}

        {p.plan && planFrom != null && planTo != null && (
          <>
            <line x1={x(planStartDate)} y1={y(planAt(planStartDate)!)} x2={x(to)} y2={y(planTo)} stroke="var(--ink3)" strokeWidth="2" strokeDasharray="5 6" strokeLinecap="round" />
            {range === 'all' && (
              <g>
                <circle cx={x(p.plan.targetDate)} cy={y(p.plan.target)} r="6" fill="var(--card)" stroke="var(--green)" strokeWidth="3" />
                <text x={x(p.plan.targetDate) - 10} y={y(p.plan.target) - 10} textAnchor="end" fontSize="12" fontWeight="800" fill="var(--green)">{tr('цель')}{' '}{kg(p.plan.target)}</text>
              </g>
            )}
          </>
        )}

        {dots.map((s) => (
          <circle key={s.date} cx={x(s.date)} cy={y(s.weight!)} r="3.5" fill="var(--blue)" opacity="0.28" />
        ))}
        {trendPath && (
          <motion.path key={`${range}-${pts.length}`} d={trendPath} fill="none" stroke="var(--blue)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.9, ease: 'easeOut' }} />
        )}
        {last && !h && (
          <g>
            <circle cx={x(last.date)} cy={y(last.trend)} r="6" fill="var(--blue)" stroke="var(--card)" strokeWidth="3" />
          </g>
        )}
        {h && (
          <g>
            <line x1={x(h.date)} x2={x(h.date)} y1={pad.t} y2={H - pad.b} stroke="var(--ink)" strokeOpacity="0.15" strokeWidth="2" />
            <circle cx={x(h.date)} cy={y(h.trend)} r="6" fill="var(--blue)" stroke="var(--card)" strokeWidth="3" />
          </g>
        )}
      </svg>
      <AnimatePresence>
        {h && (
          <motion.div
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            style={{ position: 'absolute', top: 0, left: Math.min(Math.max(0, x(h.date) - 70), w - 140), width: 140, background: 'var(--ink)', color: 'var(--on-ink)', borderRadius: 12, padding: '6px 10px', fontSize: 13, fontWeight: 700, pointerEvents: 'none' }}
          >
            {dateShort(h.date)}
            <div>
              {h.weight != null ? tr('{0} кг, ', kg(h.weight)) : ''}{tr('тренд')}{' '}{kg(h.trend)}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="row tiny muted" style={{ gap: 14, marginTop: 4, fontWeight: 700 }}>
        <span className="row" style={{ gap: 6 }}><span style={{ width: 16, height: 4, borderRadius: 2, background: 'var(--blue)' }} /> {tr('тренд')}</span>
        <span className="row" style={{ gap: 6 }}><span style={{ width: 8, height: 8, borderRadius: 4, background: 'var(--blue)', opacity: 0.3 }} /> {tr('взвешивания')}</span>
        {p.plan && <span className="row" style={{ gap: 6 }}><span style={{ width: 16, borderTop: '2px dashed var(--ink3)' }} /> {tr('план')}</span>}
      </div>
    </div>
  );
}

// ---------- календарь ----------
const CAL_STYLE: Record<Progress['days'][number]['color'], React.CSSProperties> = {
  green: { background: 'var(--green-soft)', color: 'var(--green)' },
  yellow: { background: 'var(--yellow-soft)', color: 'var(--yellow-ink)' },
  red: { background: 'var(--red-soft)', color: 'var(--red)' },
  none: { background: 'var(--surface)', color: 'var(--ink3)' },
  today: { background: 'var(--card)', color: 'var(--blue)', boxShadow: 'inset 0 0 0 2px var(--blue)' },
  future: { color: 'var(--ink3)', opacity: 0.5 },
};
const CAL_LABEL: Record<Progress['days'][number]['color'], string> = { green: tr('по плану'), yellow: tr('почти'), red: tr('недобор'), none: tr('нет данных'), today: tr('сегодня'), future: '' };

function Calendar({ p, onMonth, onDay }: { p: Progress; onMonth: (m: string) => void; onDay: (date: string) => void }) {
  const lead = weekdayMon0(`${p.month}-01`);
  const canNext = p.month < p.today.slice(0, 7);
  return (
    <section className="card col" style={{ background: 'var(--card)', border: '1.5px solid var(--line)' }} aria-label={tr('Календарь')}>
      <div className="between">
        <button className="icon-btn" aria-label={tr('Прошлый месяц')} onClick={() => onMonth(addMonths(p.month, -1))}><I.left size={18} /></button>
        <b>{monthTitle(p.month)}</b>
        <button className="icon-btn" aria-label={tr('Следующий месяц')} disabled={!canNext} onClick={() => onMonth(addMonths(p.month, 1))}><I.right size={18} /></button>
      </div>
      <div className="cal tiny muted" style={{ fontWeight: 800 }}>
        {[tr('Пн'), tr('Вт'), tr('Ср'), tr('Чт'), tr('Пт'), tr('Сб'), tr('Вс')].map((d) => <div key={d}>{d}</div>)}
      </div>
      <motion.div key={p.month} className="cal" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
        {Array.from({ length: lead }, (_, i) => <div key={`e${i}`} />)}
        {p.days.map((d) => (
          <button
            key={d.date}
            className="cal-day num"
            style={CAL_STYLE[d.color]}
            disabled={d.color === 'future'}
            aria-label={`${dateShort(d.date)}: ${CAL_LABEL[d.color] || tr('впереди')}`}
            onClick={() => {
              haptic.select();
              onDay(d.date);
            }}
          >
            {Number(d.date.slice(8))}
          </button>
        ))}
      </motion.div>
      <div className="tiny muted">{tr('Нажми на день, чтобы исправить отметки или дописать еду.')}</div>
      <div className="row tiny" style={{ gap: 12, flexWrap: 'wrap', fontWeight: 700, color: 'var(--ink2)' }}>
        {(['green', 'yellow', 'red'] as const).map((c) => (
          <span key={c} className="row" style={{ gap: 6 }}>
            <span style={{ width: 10, height: 10, borderRadius: 5, background: CAL_STYLE[c].color as string }} /> {CAL_LABEL[c]}
          </span>
        ))}
      </div>
    </section>
  );
}

// ---------- экран ----------
export function ProgressScreen({ aiEnabled, coachAi }: { aiEnabled: boolean; coachAi: boolean }) {
  const toast = useToast();
  const [p, setP] = useState<Progress | null>(null);
  const [err, setErr] = useState('');
  const [range, setRange] = useState<Range>('month');
  const [all, setAll] = useState(false);
  const [openDay, setOpenDay] = useState<string | null>(null);

  const load = useCallback((month?: string) => {
    setErr('');
    api<Progress>(`/progress${month ? `?month=${month}` : ''}`).then(setP, (e: Error) => setErr(e.message));
  }, []);
  useEffect(() => load(), [load]);

  const removeWeigh = async (id: number) => {
    haptic.tap();
    try {
      await api(`/weight/${id}`, { method: 'DELETE' });
      toast(tr('Взвешивание удалено'));
      load(p?.month);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const s = p?.summary;
  const list = useMemo(() => (p ? (all ? p.weighIns : p.weighIns.slice(0, 7)) : []), [p, all]);

  if (err) return <div className="screen"><ErrorBox text={err} onRetry={() => load()} /></div>;
  if (!p) return <div className="screen" style={{ alignItems: 'center', justifyContent: 'center', color: 'var(--blue)' }}><Spinner /></div>;

  return (
    <div className="screen">
      <h1 className="h1">{tr('Прогресс')}</h1>

      {s && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
          {[
            { t: tr('За неделю'), v: s.weekly != null ? tr('{0} кг', signedKg(s.weekly)) : tr('пока рано'), c: s.pace === 'on' ? 'var(--green)' : s.pace === 'stall' ? 'var(--red)' : 'var(--ink)' },
            { t: tr('Набрано'), v: tr('{0} кг', signedKg(s.current - s.start)), c: 'var(--blue)' },
            { t: tr('Осталось'), v: tr('{0} кг', kg(s.left)), c: 'var(--ink)' },
          ].map((b, i) => (
            <motion.div key={b.t} className="card" style={{ padding: 12 }} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}>
              <div className="tiny muted" style={{ fontWeight: 700 }}>{b.t}</div>
              <div className="num" style={{ fontWeight: 900, fontSize: 18, color: b.c }}>{b.v}</div>
            </motion.div>
          ))}
        </div>
      )}

      <section className="card col" style={{ background: 'var(--card)', border: '1.5px solid var(--line)' }} aria-label={tr('Вес')}>
        <Segmented id="chart-range" value={range} onChange={(r) => { haptic.select(); setRange(r); }} options={[{ value: 'month', label: tr('30 дней') }, { value: 'all', label: tr('Весь путь') }]} />
        {p.series.length ? <WeightChart p={p} range={range} /> : <div className="small muted" style={{ padding: 20, textAlign: 'center' }}>{tr('Взвесься, и здесь появится график.')}</div>}
        {s && <div className="small" style={{ color: 'var(--ink2)' }}>{s.paceText}</div>}
      </section>

      {p.recent.length > 0 && <IntakeChart p={p} />}

      {p.streak > 0 && (
        <motion.div initial={{ scale: 0.95, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="card row" style={{ background: 'var(--orange-soft)' }}>
          <span style={{ fontSize: 28 }}>🔥</span>
          <div>
            <b>{p.streak} {plural(p.streak, tr('день'), tr('дня'), tr('дней'))} {tr('подряд по плану')}</b>
            <div className="small muted">{tr('Не прерывай серию, мышцы любят стабильность.')}</div>
          </div>
        </motion.div>
      )}

      <Calendar p={p} onMonth={(m) => { haptic.select(); load(m); }} onDay={setOpenDay} />

      <BodySection aiEnabled={coachAi} />

      <section className="col" style={{ gap: 6 }} aria-label={tr('Взвешивания')}>
        <h2 className="h2" style={{ marginTop: 6 }}>{tr('Взвешивания')}</h2>
        {!p.weighIns.length && <div className="small muted">{tr('Пока нет.')}</div>}
        <AnimatePresence initial={false}>
          {list.map((wi, i) => {
            const prev = p.weighIns[i + 1];
            const diff = prev ? wi.weight - prev.weight : null;
            return (
              <motion.div key={wi.id} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, height: 0 }} className="between" style={{ padding: '10px 4px', borderBottom: '1px solid var(--line)' }}>
                <span className="row" style={{ gap: 8 }}>
                  <span className="small muted" style={{ width: 64, fontWeight: 700 }}>{dateShort(wi.date)}</span>
                  <b className="num">{kg(wi.weight)} {tr('кг')}</b>
                  {wi.source === 'photo' && <span style={{ color: 'var(--ink3)', display: 'flex' }} title={tr('с фото')}><I.camera size={16} /></span>}
                </span>
                <span className="row" style={{ gap: 4 }}>
                  {diff != null && Math.abs(diff) >= 0.05 && (
                    <span className="tiny num" style={{ fontWeight: 800, color: diff > 0 ? 'var(--green)' : 'var(--ink3)' }}>{signedKg(diff)}</span>
                  )}
                  <button aria-label={tr('Удалить взвешивание {0}', dateShort(wi.date))} onClick={() => removeWeigh(wi.id)} style={{ width: 34, height: 34, color: 'var(--ink3)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <I.x size={16} />
                  </button>
                </span>
              </motion.div>
            );
          })}
        </AnimatePresence>
        {p.weighIns.length > 7 && (
          <button className="link small" style={{ padding: 10 }} onClick={() => setAll((v) => !v)}>
            {all ? tr('Свернуть') : tr('Показать все ({0})', p.weighIns.length)}
          </button>
        )}
      </section>

      <DaySheet
        date={openDay}
        aiEnabled={aiEnabled}
        onClose={(changed) => {
          setOpenDay(null);
          if (changed) load(p.month);
        }}
      />
    </div>
  );
}
