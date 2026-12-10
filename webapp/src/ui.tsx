// Общие кусочки интерфейса: иконки, шторка, полоски, анимированные числа, переключатели, всплывашки.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, animate, motion, useDragControls } from 'motion/react';
import { haptic, useBackButton } from './tg';
import { fmt } from './format';
import { tr } from './i18n';

// ---------- иконки ----------
const Svg = ({ children, size = 22, stroke = 2 }: { children: ReactNode; size?: number; stroke?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
type IP = { size?: number };
export const I = {
  plus: (p: IP) => <Svg {...p} stroke={2.4}><path d="M12 5v14M5 12h14" /></Svg>,
  x: (p: IP) => <Svg {...p} stroke={2.4}><path d="M6 6l12 12M18 6L6 18" /></Svg>,
  check: (p: IP) => <Svg {...p} stroke={2.8}><path d="M5 12.5l4.5 4.5L19 7.5" /></Svg>,
  clock: (p: IP) => <Svg {...p}><circle cx="12" cy="12" r="8" /><path d="M12 8v4l2.5 2" /></Svg>,
  camera: (p: IP) => <Svg {...p}><path d="M4 8.5h3l1.8-2.5h6.4L17 8.5h3V19H4z" /><circle cx="12" cy="13.5" r="3.3" /></Svg>,
  scale: (p: IP) => <Svg {...p}><rect x="4" y="4" width="16" height="16" rx="4.5" /><path d="M8.5 10a5 5 0 0 1 7 0" /><path d="M12 10.5l1.4-1.8" /></Svg>,
  home: (p: IP) => <Svg {...p}><path d="M4 11l8-6.5 8 6.5V20h-5v-5.5H9V20H4z" /></Svg>,
  chart: (p: IP) => <Svg {...p}><path d="M4 18l5-6 4 3 7-9" /><path d="M15 6h5v5" /></Svg>,
  gear: (p: IP) => <Svg {...p}><circle cx="12" cy="12" r="3" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" /></Svg>,
  left: (p: IP) => <Svg {...p} stroke={2.4}><path d="M15 5l-7 7 7 7" /></Svg>,
  right: (p: IP) => <Svg {...p} stroke={2.4}><path d="M9 5l7 7-7 7" /></Svg>,
  star: (p: IP) => <Svg {...p}><path d="M12 4l2.4 5 5.4.6-4 3.7 1.1 5.4L12 16l-4.9 2.7 1.1-5.4-4-3.7 5.4-.6z" /></Svg>,
  trash: (p: IP) => <Svg {...p}><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" /></Svg>,
  spark: (p: IP) => <Svg {...p}><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" /></Svg>,
  edit: (p: IP) => <Svg {...p}><path d="M5 19h4L19 9l-4-4L5 15z" /></Svg>,
  cup: (p: IP) => <Svg {...p}><path d="M7 4h10l-1.5 16h-7z" /><path d="M7.5 9h9" /></Svg>,
  minus: (p: IP) => <Svg {...p} stroke={2.4}><path d="M5 12h14" /></Svg>,
  chat: (p: IP) => <Svg {...p}><path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5V7A1.5 1.5 0 0 1 5 5.5z" /><path d="M8 10h8M8 13h5" /></Svg>,
  send: (p: IP) => <Svg {...p} stroke={2.4}><path d="M12 19V5M6 11l6-6 6 6" /></Svg>,
  dumbbell: (p: IP) => <Svg {...p}><path d="M7 7v10M4.5 9v6M17 7v10M19.5 9v6M7 12h10" /></Svg>,
  ruler: (p: IP) => <Svg {...p}><rect x="3" y="8" width="18" height="8" rx="2" /><path d="M7 8v3M11 8v4M15 8v3M19 8v2" /></Svg>,
  image: (p: IP) => <Svg {...p}><rect x="4" y="4" width="16" height="16" rx="3" /><circle cx="9.5" cy="9.5" r="1.8" /><path d="M20 15.5l-4.5-4.5L6 20" /></Svg>,
  download: (p: IP) => <Svg {...p}><path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14" /></Svg>,
};

// ---------- анимированное число ----------
export function CountUp({ value, format = fmt, duration = 0.8 }: { value: number; format?: (n: number) => string; duration?: number }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const c = animate(from.current, value, { duration, ease: [0.2, 0.8, 0.2, 1], onUpdate: setShown });
    from.current = value;
    return () => c.stop();
  }, [value, duration]);
  return <span className="num">{format(shown)}</span>;
}

// ---------- полоска прогресса ----------
export function Bar({ value, max, color, track, height = 10 }: { value: number; max: number; color: string; track?: string; height?: number }) {
  const pct = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div className="bar" style={{ height, background: track }} role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.round(value)}>
      <motion.div style={{ background: color }} initial={{ width: 0 }} animate={{ width: `${pct * 100}%` }} transition={{ type: 'spring', stiffness: 110, damping: 22 }} />
    </div>
  );
}

// ---------- переключатель вкладок ----------
export function Segmented<T extends string>({ id, options, value, onChange }: { id: string; options: { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="tablist" style={{ display: 'grid', gridTemplateColumns: `repeat(${options.length}, 1fr)`, background: 'var(--surface)', borderRadius: 16, padding: 4 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} role="tab" aria-selected={on} onClick={() => onChange(o.value)} style={{ position: 'relative', minHeight: 42, fontWeight: 800, fontSize: 15, color: on ? 'var(--ink)' : 'var(--ink2)' }}>
            {on && <motion.div layoutId={id} style={{ position: 'absolute', inset: 0, background: 'var(--card)', borderRadius: 12, boxShadow: '0 1px 6px rgba(20,24,40,.1)' }} transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
            <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 6 }}>{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// ---------- число с кнопками − / + ----------
export function Stepper({ value, onChange, step, min, max, format = String, suffix, label }: { value: number; onChange: (v: number) => void; step: number; min: number; max: number; format?: (n: number) => string; suffix?: string; label: string }) {
  const set = (v: number) => onChange(Math.min(max, Math.max(min, Math.round(v / step) * step)));
  return (
    <div className="between card" style={{ padding: 10, borderRadius: 20 }}>
      <button className="icon-btn" style={{ background: 'var(--card)' }} aria-label={tr('{0}: меньше', label)} onClick={() => set(value - step)}>
        <I.minus />
      </button>
      <div style={{ textAlign: 'center' }}>
        <motion.div key={value} initial={{ y: 6, opacity: 0.4 }} animate={{ y: 0, opacity: 1 }} className="num" style={{ fontSize: 30, fontWeight: 900 }}>
          {format(value)}
          {suffix && <span style={{ fontSize: 17, color: 'var(--ink2)', marginLeft: 4 }}>{suffix}</span>}
        </motion.div>
        <div className="tiny muted">{label}</div>
      </div>
      <button className="icon-btn" style={{ background: 'var(--card)' }} aria-label={tr('{0}: больше', label)} onClick={() => set(value + step)}>
        <I.plus />
      </button>
    </div>
  );
}

// ---------- шторка снизу ----------
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useBackButton(open, onClose);
  const drag = useDragControls();
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);
  // Через портал в body: иначе вложенная шторка позиционируется внутри родительской.
  return createPortal(
    <AnimatePresence>
      {open && (
        <>
          <motion.div className="sheet-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
          <motion.div
            className="sheet"
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 32, stiffness: 340 }}
            drag="y"
            dragListener={false}
            dragControls={drag}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.7 }}
            onDragEnd={(_, info) => {
              if (info.offset.y > 110 || info.velocity.y > 600) onClose();
            }}
          >
            <div onPointerDown={(e) => drag.start(e)} style={{ touchAction: 'none' }}>
              <div className="sheet-handle" />
              <div className="sheet-head">
                <h2 className="h2">{title}</h2>
                <button className="icon-btn" aria-label={tr('Закрыть')} onClick={onClose}>
                  <I.x size={20} />
                </button>
              </div>
            </div>
            <div className="sheet-body">{children}</div>
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body,
  );
}

// ---------- выбор из списка (вместо стандартного <select>) ----------
export type PickOption<T> = { value: T; label: ReactNode; hint?: ReactNode };

/** Поле с выбранным значением. По нажатию снизу выезжает шторка с вариантами. */
export function Picker<T extends string | number>({ title, value, options, onChange }: { title: string; value: T | null; options: PickOption<T>[]; onChange: (v: T) => void }) {
  const [open, setOpen] = useState(false);
  const cur = options.find((o) => o.value === value);
  return (
    <>
      <button type="button" className="picker" aria-haspopup="dialog" aria-label={title} onClick={() => (haptic.tap(), setOpen(true))}>
        <span className="col" style={{ gap: 0, minWidth: 0 }}>
          <b>{cur?.label ?? tr('Выбрать')}</b>
          {cur?.hint && <span className="tiny muted">{cur.hint}</span>}
        </span>
        <span className="picker-arrow">
          <I.right size={18} />
        </span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={title}>
        <div className="col" role="radiogroup" aria-label={title} style={{ gap: 6 }}>
          {options.map((o) => {
            const on = o.value === value;
            return (
              <button
                key={String(o.value)}
                type="button"
                role="radio"
                aria-checked={on}
                className={`pick-opt ${on ? 'on' : ''}`}
                onClick={() => {
                  haptic.select();
                  if (!on) onChange(o.value);
                  setOpen(false);
                }}
              >
                <span className="col" style={{ gap: 0 }}>
                  <b>{o.label}</b>
                  {o.hint && <span className="tiny muted">{o.hint}</span>}
                </span>
                {on && (
                  <span className="pick-check">
                    <I.check size={16} />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </Sheet>
    </>
  );
}

// ---------- всплывающие сообщения ----------
const ToastCtx = createContext<(text: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);
  const timer = useRef<number>(0);
  const show = useCallback((text: string) => {
    window.clearTimeout(timer.current);
    setToast({ id: Date.now(), text });
    timer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <AnimatePresence>
        {toast && (
          <motion.div key={toast.id} className="toast" role="status" initial={{ y: 30, opacity: 0, scale: 0.96 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ y: 20, opacity: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 30 }}>
            {toast.text}
          </motion.div>
        )}
      </AnimatePresence>
    </ToastCtx.Provider>
  );
}

export const Spinner = () => <span className="spinner" aria-label={tr('Загрузка')} />;

/** Сообщение об ошибке с кнопкой «Повторить». */
export function ErrorBox({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div className="card col" style={{ background: 'var(--red-soft)' }}>
      <b style={{ color: 'var(--red)' }}>{text}</b>
      {onRetry && (
        <button className="btn btn-sm btn-ghost" style={{ background: 'var(--card)', alignSelf: 'flex-start' }} onClick={onRetry}>
          {tr('Повторить')}</button>
      )}
    </div>
  );
}
