// Столбики «сколько съел» за 14 дней против нормы. Один ряд, одна ось, нажатие — точное значение.
import { useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Progress } from '../api';
import { dateShort, fmt, weekdayMon0 } from '../format';
import { haptic } from '../tg';
import { Segmented } from '../ui';
import { tr } from '../i18n';

type Metric = 'kcal' | 'protein';
const META: Record<Metric, { color: string; unit: string; label: string }> = {
  kcal: { color: 'var(--orange)', unit: tr('ккал'), label: tr('Калории') },
  protein: { color: 'var(--violet)', unit: tr('г'), label: tr('Белок') },
};
const WD = [tr('пн'), tr('вт'), tr('ср'), tr('чт'), tr('пт'), tr('сб'), tr('вс')];

export function IntakeChart({ p }: { p: Progress }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(340);
  const [metric, setMetric] = useState<Metric>('kcal');
  const [sel, setSel] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const days = p.recent;
  const norm = p.norm?.[metric] ?? 0;
  const vals = days.map((d) => d[metric]);
  const H = 170;
  const pad = { l: 8, r: 8, t: 18, b: 24 };
  const iw = w - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const max = Math.max(norm * 1.2, ...vals.map((v) => v * 1.06), 1);
  const y = (v: number) => pad.t + ih - (v / max) * ih;
  const slot = iw / Math.max(1, days.length);
  const bw = Math.min(18, slot - 4);
  const base = pad.t + ih;
  const logged = vals.filter((v) => v > 0);
  const avg = logged.length ? Math.round(logged.reduce((a, b) => a + b, 0) / logged.length) : 0;
  const m = META[metric];
  const s = sel != null ? days[sel] : null;

  /** Столбик: скруглённый верх 4px, ровное основание. */
  const bar = (x: number, top: number) => {
    const r = Math.min(4, (base - top) / 2, bw / 2);
    return `M${x},${base}V${top + r}Q${x},${top} ${x + r},${top}H${x + bw - r}Q${x + bw},${top} ${x + bw},${top + r}V${base}Z`;
  };

  return (
    <section className="card col" style={{ background: 'var(--card)', border: '1.5px solid var(--line)' }} aria-label={tr('Калории и белок за 2 недели')}>
      <div className="between">
        <h2 className="h2">{tr('Еда за 2 недели')}</h2>
      </div>
      <Segmented
        id="intake-metric"
        value={metric}
        onChange={(v) => {
          haptic.select();
          setSel(null);
          setMetric(v);
        }}
        options={[
          { value: 'kcal', label: tr('Калории') },
          { value: 'protein', label: tr('Белок') },
        ]}
      />
      <div ref={box} style={{ position: 'relative' }}>
        <svg width={w} height={H} role="img" aria-label={tr('{0} по дням, норма {1} {2}', m.label, fmt(norm), m.unit)} style={{ display: 'block', overflow: 'visible' }}>
          <line x1={pad.l} x2={w - pad.r} y1={base} y2={base} stroke="var(--line)" strokeWidth={1} />
          {days.map((d, i) => {
            const v = d[metric];
            const x = pad.l + i * slot + (slot - bw) / 2;
            const isToday = d.date === p.today;
            return (
              <g key={`${metric}-${d.date}`}>
                {v > 0 ? (
                  <motion.path
                    d={bar(x, y(v))}
                    fill={m.color}
                    opacity={sel == null || sel === i ? (isToday ? 0.55 : 1) : 0.35}
                    initial={{ scaleY: 0 }}
                    animate={{ scaleY: 1 }}
                    transition={{ type: 'spring', stiffness: 160, damping: 22, delay: i * 0.025 }}
                    style={{ transformOrigin: 'bottom', transformBox: 'fill-box' }}
                  />
                ) : (
                  <rect x={x} y={base - 3} width={bw} height={3} rx={1.5} fill="var(--line)" />
                )}
                {(i % 2 === days.length % 2 || isToday) && (
                  <text x={x + bw / 2} y={H - 6} textAnchor="middle" fontSize={11} fontWeight={isToday ? 900 : 700} fill={isToday ? 'var(--ink)' : 'var(--ink3)'}>
                    {isToday ? tr('сег') : Number(d.date.slice(8))}
                  </text>
                )}
                {/* Зона нажатия шире столбика */}
                <rect
                  x={pad.l + i * slot}
                  y={pad.t}
                  width={slot}
                  height={ih + pad.b}
                  fill="transparent"
                  style={{ cursor: 'pointer' }}
                  onClick={() => {
                    haptic.select();
                    setSel(sel === i ? null : i);
                  }}
                >
                  <title>{`${dateShort(d.date)}: ${fmt(v)} ${m.unit}`}</title>
                </rect>
              </g>
            );
          })}
          {norm > 0 && (
            <g pointerEvents="none">
              <line x1={pad.l} x2={w - pad.r} y1={y(norm)} y2={y(norm)} stroke="var(--ink2)" strokeWidth={1.5} strokeDasharray="5 5" />
              <text x={w - pad.r} y={y(norm) - 6} textAnchor="end" fontSize={11.5} fontWeight={800} fill="var(--ink2)">
                {tr('норма')}{' '}{fmt(norm)}
              </text>
            </g>
          )}
        </svg>
        <AnimatePresence>
          {s && sel != null && (
            <motion.div
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              style={{ position: 'absolute', top: -8, left: Math.min(Math.max(0, pad.l + sel * slot + slot / 2 - 75), w - 150), width: 150, background: 'var(--ink)', color: 'var(--on-ink)', borderRadius: 12, padding: '6px 10px', fontSize: 13, fontWeight: 700, pointerEvents: 'none' }}
            >
              {dateShort(s.date)}, {WD[weekdayMon0(s.date)]}
              <div className="num">
                {s[metric] > 0 ? `${fmt(s[metric])} ${m.unit}${norm ? tr(', {0}% нормы', Math.round((s[metric] / norm) * 100)) : ''}` : tr('нет записей')}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <div className="small" style={{ color: 'var(--ink2)' }}>
        {logged.length ? (
          <>
            {tr('В среднем')}{' '}<b className="num" style={{ color: 'var(--ink)' }}>{fmt(avg)} {m.unit}</b> {tr('из')}{' '}{fmt(norm)} {tr('в дни с едой')}{norm ? ` (${Math.round((avg / norm) * 100)}%)` : ''}{tr('. Нажми на столбик, чтобы увидеть день.')}</>
        ) : (
          tr('Отмечай приёмы пищи, и здесь появятся столбики по дням.')
        )}
      </div>
    </section>
  );
}
