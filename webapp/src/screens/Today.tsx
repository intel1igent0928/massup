// Главный экран: совет дня, цель, калории и белок, приёмы пищи, зал.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, type Adjustment, type Day, type GymSet, type Me, type SleepMark, type Summary, type TodayData, type User } from '../api';
import { dateDayMonth, dateLong, fmt, kg, plural } from '../format';
import { haptic } from '../tg';
import { Bar, CountUp, ErrorBox, I, Spinner, useToast } from '../ui';
import { MealList, useDayActions } from '../components/Meals';
import { AddFoodSheet } from '../sheets/AddFood';
import { WeightSheet } from '../sheets/Weight';
import { setText, WorkoutSheet } from '../sheets/Workout';
import { tr } from '../i18n';

const nowHM = () => {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const toMin = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));

const DAY_PILL: Record<Day['color'], { text: string; bg: string; fg: string } | null> = {
  green: { text: tr('Идёшь по плану'), bg: 'var(--green-soft)', fg: 'var(--green)' },
  yellow: { text: tr('Почти по плану'), bg: 'var(--yellow-soft)', fg: 'var(--yellow-ink)' },
  red: { text: tr('Надо догнать'), bg: 'var(--red-soft)', fg: 'var(--red)' },
  none: null,
};

/** Цвет сегодняшнего дня «на сейчас»: смотрим только приёмы, время которых уже наступило. */
function colorSoFar(day: Day): Day['color'] {
  const now = toMin(nowHM());
  const due = day.slots.filter((s) => s.status !== 'pending' || toMin(s.time) + 60 <= now);
  if (!due.length) return 'none';
  const missed = due.filter((s) => s.status === 'missed').length;
  const open = due.filter((s) => s.status === 'pending').length;
  if (missed >= 2) return 'red';
  if (missed || open) return 'yellow';
  return 'green';
}

// ---------- карточка цели ----------
function GoalCard({ s, onWeigh }: { s: Summary; onWeigh: () => void }) {
  const gained = s.current - s.start;
  return (
    <motion.section className="goal-card" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', stiffness: 200, damping: 22 }} aria-label={tr('Цель')}>
      <div className="between">
        <div className="sub small" style={{ fontWeight: 700 }}>
          {tr('Цель')}{' '}{kg(s.target)} {tr('кг к')}{' '}{dateDayMonth(s.targetDate)}
        </div>
        <div className="sub small" style={{ fontWeight: 700 }}>
          {s.daysLeft} {plural(s.daysLeft, tr('день'), tr('дня'), tr('дней'))}
        </div>
      </div>
      <div className="row" style={{ alignItems: 'baseline', gap: 8, marginTop: 6 }}>
        <span style={{ fontSize: 46, fontWeight: 900, lineHeight: 1, letterSpacing: '-0.02em' }}>
          <CountUp value={s.current} format={(n) => kg(n)} />
        </span>
        <span style={{ fontSize: 20, fontWeight: 800 }}>{tr('кг')}</span>
        {Math.abs(gained) >= 0.1 && (
          <span className="pill" style={{ background: 'rgba(255,255,255,.2)', color: '#fff', marginLeft: 'auto' }}>
            {gained > 0 ? '+' : '−'}
            {kg(Math.abs(gained))} {tr('с начала')}</span>
        )}
      </div>

      <div style={{ position: 'relative', marginTop: 18 }}>
        <Bar value={s.pct} max={1} color="#fff" track="rgba(255,255,255,.25)" height={12} />
        <div className="between tiny" style={{ marginTop: 6, fontWeight: 700 }}>
          <span className="sub">{tr('Старт')}{' '}{kg(s.start)}</span>
          <span>{s.left > 0 ? tr('Осталось {0} кг', kg(s.left)) : tr('Цель достигнута 🎉')}</span>
          <span className="sub">{kg(s.target)}</span>
        </div>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={s.comment ?? s.paceText} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="small" style={{ marginTop: 12, color: 'rgba(255,255,255,.92)' }}>
          {s.comment ?? s.paceText}
        </motion.div>
      </AnimatePresence>

      <motion.button whileTap={{ scale: 0.97 }} className="btn" style={{ marginTop: 14, background: '#fff', color: 'var(--blue)' }} onClick={onWeigh}>
        <I.scale />
        {s.weighedToday && s.last != null ? tr('Сегодня {0} кг, изменить', kg(s.last)) : tr('Взвеситься')}
      </motion.button>
    </motion.section>
  );
}

// ---------- сколько съесть сейчас ----------
/** Одна цифра: калории или белок на сейчас. */
function PartNum({ value, unit, color, soft, muted }: { value: number; unit: string; color: string; soft: string; muted: boolean }) {
  return (
    <div className="grow" style={{ background: muted ? 'var(--surface)' : soft, borderRadius: 18, padding: '12px 14px' }}>
      <div className="num" style={{ fontSize: 28, fontWeight: 900, lineHeight: 1.05, color }}>
        {unit === tr('ккал') ? '~' : ''}
        <CountUp value={value} />
      </div>
      <div className="small" style={{ fontWeight: 800, color: 'var(--ink2)' }}>{unit === tr('ккал') ? tr('ккал') : tr('г белка')}</div>
    </div>
  );
}

function FuelCard({ day, hint }: { day: Day; hint: string | null }) {
  const { eaten, norm, part } = day;
  const kcalLeft = Math.max(0, Math.round(norm.kcal - eaten.kcal));
  const proteinLeft = Math.max(0, Math.round(norm.protein - eaten.protein));
  const slot = part?.slot ?? '';
  const lower = slot.charAt(0).toLowerCase() + slot.slice(1);

  let title: string;
  let sub: string;
  if (!part || !day.slots.length) {
    // Без расписания показываем просто остаток на день.
    title = kcalLeft > 0 ? tr('Осталось на сегодня') : tr('Норма на сегодня закрыта 🔥');
    sub = tr('Включи приёмы пищи в настройках, и я буду показывать, сколько съесть сейчас.');
  } else if (part.mode === 'now') {
    title = tr('Съешь сейчас');
    sub = part.catchUp ? tr('{0} и то, что пропустил раньше', slot) : `${slot}, ${part.time}`;
  } else if (part.mode === 'next') {
    title = tr('Идёшь по плану 👌');
    sub = tr('Дальше {0} в {1}, примерно столько:', lower, part.time);
  } else {
    title = tr('На сегодня всё 🔥');
    sub = kcalLeft >= 100 ? tr('По плану всё съел. До дневной нормы ещё {0} ккал, если захочешь.', fmt(kcalLeft)) : tr('План на день закрыт. Так держать.');
  }
  const showNums = !part || !day.slots.length ? kcalLeft > 0 : part.mode !== 'done';
  const kcal = !part || !day.slots.length ? kcalLeft : part.kcal;
  const protein = !part || !day.slots.length ? proteinLeft : part.protein;

  return (
    <section className="card col" style={{ gap: 12, background: 'var(--card)', border: '1.5px solid var(--line)' }} aria-label={tr('Сколько съесть сейчас')}>
      <div>
        <div className="between" style={{ alignItems: 'baseline' }}>
          <b style={{ fontSize: 19 }}>{title}</b>
          {part?.catchUp && <span className="pill" style={{ background: 'var(--yellow-soft)', color: 'var(--yellow-ink)' }}>{tr('с долгом')}</span>}
        </div>
        <div className="small muted" style={{ fontWeight: 600 }}>{sub}</div>
      </div>

      {showNums && (
        <div className="row" style={{ gap: 8, alignItems: 'stretch' }}>
          <PartNum value={kcal} unit={tr('ккал')} color="var(--orange)" soft="var(--orange-soft)" muted={part?.mode === 'next'} />
          <PartNum value={protein} unit={tr('г')} color="var(--violet)" soft="var(--violet-soft)" muted={part?.mode === 'next'} />
        </div>
      )}

      <div className="col" style={{ gap: 6 }}>
        <Bar value={eaten.kcal} max={norm.kcal} color="var(--orange)" track="var(--orange-soft)" height={8} />
        <div className="tiny muted num" style={{ fontWeight: 700 }}>
          {tr('За день')}{' '}{fmt(eaten.kcal)} {tr('из')}{' '}{fmt(norm.kcal)} {tr('ккал, белок')}{' '}{Math.round(eaten.protein)} {tr('из')}{' '}{norm.protein} {tr('г')}</div>
      </div>

      <AnimatePresence initial={false}>
        {hint && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="small row" style={{ background: 'var(--orange-soft)', borderRadius: 14, padding: '10px 12px', alignItems: 'flex-start', fontWeight: 600 }}>
            <span aria-hidden="true">🌙</span>
            <span>{hint}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

// ---------- предложение поправить норму ----------
function AdjustCard({ a, onApply, onSnooze, busy }: { a: Adjustment; onApply: () => void; onSnooze: () => void; busy: boolean }) {
  return (
    <motion.section layout initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, height: 0, marginTop: -14 }} className="card col" style={{ background: 'var(--yellow-soft)', gap: 10 }} aria-label={tr('Поправить норму')}>
      <b>{tr('Пора поправить норму')}</b>
      <div className="small">{a.reason}</div>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn btn-sm" disabled={busy} style={{ background: 'var(--ink)', color: 'var(--on-ink)', flex: 1 }} onClick={onApply}>
          {busy ? <Spinner /> : tr('{0}{1} ккал → {2}', a.delta > 0 ? '+' : '−', Math.abs(a.delta), fmt(a.kcal))}
        </button>
        <button className="btn btn-sm" disabled={busy} style={{ background: 'var(--card)' }} onClick={onSnooze}>
          {tr('Не сейчас')}</button>
      </div>
    </motion.section>
  );
}

// ---------- сон ----------
/** 7 → «7», 7.5 → «7,5». */
const hoursText = (h: number) => String(h).replace(".", ",");
const SLEEP_CHOICES: { h: number; label: string }[] = [
  { h: 5, label: tr('≤5 ч') },
  { h: 6, label: tr('6 ч') },
  { h: 7, label: tr('7 ч') },
  { h: 8, label: tr('8 ч') },
  { h: 9, label: tr('9+ ч') },
];

/** Одна отметка утром. Пока не отметил — кнопки, потом одна строчка, нажми, чтобы поменять. */
function SleepRow({ sleep, onSave }: { sleep: SleepMark | null; onSave: (hours: number) => void }) {
  const [edit, setEdit] = useState(false);
  if (sleep && !edit)
    return (
      <button className="row small" style={{ gap: 8, textAlign: 'left', color: 'var(--ink2)', fontWeight: 600 }} onClick={() => setEdit(true)} aria-label={tr('Сон {0} ч, изменить', hoursText(sleep.hours))}>
        <span aria-hidden="true">😴</span>
        <span>
          {tr('Сон')}{' '}{hoursText(sleep.hours)} {tr('ч.')}{' '}{sleep.note}
        </span>
      </button>
    );
  return (
    <motion.section initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="card col" style={{ gap: 10, padding: 14, background: 'var(--violet-soft)' }} aria-label={tr('Сколько спал')}>
      <b>{tr('😴 Сколько спал этой ночью?')}</b>
      <div className="chips">
        {SLEEP_CHOICES.map((c) => (
          <button
            key={c.h}
            className={`chip${sleep?.hours === c.h ? ' on' : ''}`}
            style={{ background: sleep?.hours === c.h ? undefined : 'var(--card)', flex: 1, justifyContent: 'center' }}
            onClick={() => {
              onSave(c.h);
              setEdit(false);
            }}
          >
            {c.label}
          </button>
        ))}
      </div>
    </motion.section>
  );
}

// ---------- зал ----------
function GymCard({ gym, training, onOpen }: { gym: GymSet[]; training: Day['training']; onOpen: () => void }) {
  return (
    <motion.button whileTap={{ scale: 0.98 }} className="meal" style={{ width: '100%', textAlign: 'left', alignItems: 'center' }} onClick={onOpen} aria-label={tr('Тренировка: записать упражнения')}>
      <span className="meal-status" style={{ background: gym.length ? 'var(--violet)' : 'var(--bg)', borderColor: gym.length ? 'var(--violet)' : 'var(--line)', color: gym.length ? '#fff' : 'var(--violet)' }}>
        <I.dumbbell />
      </span>
      <div className="grow">
        <b style={{ fontSize: 17 }}>{gym.length ? tr('Тренировка') : tr('Был в зале?')}</b>
        <div className="small muted">{gym.length ? gym.map((g) => `${g.exercise} ${setText(g)}`).join(', ') : tr('Запиши рабочие веса, подскажу, когда добавить')}</div>
        {training && training.bonus > 0 && (
          <div className="small" style={{ marginTop: 4, color: 'var(--violet)', fontWeight: 700 }}>
            {tr('День зала: +')}{training.bonus} {tr('ккал к норме')}{training.slot ? tr(', добавил их в «{0}»', training.slot) : ''}
          </div>
        )}
      </div>
      <I.right size={18} />
    </motion.button>
  );
}

// ---------- экран ----------
export function Today({ me, onUser }: { me: Me; onUser: (u: User) => void }) {
  const toast = useToast();
  const [data, setData] = useState<TodayData | null>(null);
  const [tip, setTip] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [foodFor, setFoodFor] = useState<{ slotId: number | null } | null>(null);
  const [weighOpen, setWeighOpen] = useState(false);
  const [gymOpen, setGymOpen] = useState(false);
  const [adjusting, setAdjusting] = useState(false);

  const load = useCallback(() => {
    setErr('');
    api<TodayData>('/today').then(setData, (e: Error) => setErr(e.message));
  }, []);
  useEffect(load, [load]);
  const hide = useMemo(() => new Set(me.user.settings.todayHide), [me.user.settings.todayHide]);
  // Совет дня грузим отдельно: ИИ может думать пару секунд, экран не ждёт.
  useEffect(() => {
    if (!hide.has('tip')) api<{ tip: string }>('/coach/tip').then((r) => setTip(r.tip), () => {});
  }, [hide]);

  // Обновляем, когда пользователь возвращается в приложение (мог отметить еду в боте).
  useEffect(() => {
    const onVis = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [load]);

  const day = data?.day ?? null;
  const setDay = useCallback((d: Day) => setData((x) => (x ? { ...x, day: d } : x)), []);
  const actions = useDayActions(day, setDay, load);

  const nextId = useMemo(() => {
    if (!day) return null;
    const now = toMin(nowHM());
    const open = day.slots.filter((s) => s.status === 'pending');
    return (open.find((s) => toMin(s.time) >= now - 60) ?? null)?.id ?? null;
  }, [day]);

  const saveSleep = async (hours: number) => {
    haptic.tap();
    try {
      const r = await api<SleepMark>('/sleep', { body: { hours } });
      setData((x) => (x ? { ...x, sleep: r } : x));
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const adjust = async (action: 'apply' | 'snooze') => {
    setAdjusting(true);
    try {
      const r = await api<{ user?: User }>('/norm/adjust', { body: { action } });
      if (r.user) {
        onUser(r.user);
        haptic.success();
        toast(tr('Новая норма: {0} ккал', fmt(r.user.goal?.kcal ?? 0)));
        load();
        api<{ tip: string }>('/coach/tip').then((t) => setTip(t.tip), () => {});
      } else {
        setData((x) => (x ? { ...x, adjust: null } : x));
      }
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setAdjusting(false);
    }
  };

  if (err) return <div className="screen"><ErrorBox text={err} onRetry={load} /></div>;
  if (!data || !day) return <div className="screen" style={{ alignItems: 'center', justifyContent: 'center', color: 'var(--blue)' }}><Spinner /></div>;

  const summary = data.progress;
  const color = colorSoFar(day);
  const pill = DAY_PILL[color];
  const lastWeight = summary?.last ?? summary?.current ?? me.user.goal?.startWeight ?? 70;

  return (
    <div className="screen">
      <header className="col" style={{ gap: 6 }}>
        <div className="between" style={{ alignItems: 'flex-end' }}>
          <div>
            <div className="small muted" style={{ fontWeight: 700 }}>{dateLong(day.date)}</div>
            <h1 className="h1">{tr('Привет')}{me.user.firstName ? `, ${me.user.firstName}` : ''}</h1>
          </div>
          {pill && (
            <motion.span key={color} initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="pill" style={{ background: pill.bg, color: pill.fg }}>
              {pill.text}
            </motion.span>
          )}
        </div>
        <AnimatePresence>
          {tip && !hide.has('tip') && (
            <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="small" style={{ margin: 0, color: 'var(--ink2)', fontWeight: 600 }}>
              {tip}
            </motion.p>
          )}
        </AnimatePresence>
      </header>

      {!hide.has('sleep') && <SleepRow sleep={data.sleep} onSave={saveSleep} />}

      <AnimatePresence>{data.adjust && <AdjustCard a={data.adjust} busy={adjusting} onApply={() => adjust('apply')} onSnooze={() => adjust('snooze')} />}</AnimatePresence>

      {summary && !hide.has('goal') && <GoalCard s={summary} onWeigh={() => setWeighOpen(true)} />}
      <FuelCard day={day} hint={hide.has('hint') ? null : data.hint} />

      <motion.button whileTap={{ scale: 0.97 }} className="btn btn-ink" style={{ minHeight: 56 }} onClick={() => setFoodFor({ slotId: nextId })}>
        <I.plus /> {tr('Добавить еду')}</motion.button>

      <section className="col" aria-label={tr('Приёмы пищи')}>
        <div className="between" style={{ marginTop: 6 }}>
          <h2 className="h2">{tr('Приёмы пищи')}</h2>
          <span className="tiny muted">{tr('кружок: поел / пропустил')}</span>
        </div>
        <MealList day={day} nextId={nextId} actions={actions} onOpen={(slotId) => setFoodFor({ slotId })} />
      </section>

      {!hide.has('gym') && (
        <section className="col" aria-label={tr('Зал')}>
          <h2 className="h2" style={{ marginTop: 6 }}>{tr('Зал')}</h2>
          <GymCard gym={data.gym} training={day.training} onOpen={() => setGymOpen(true)} />
        </section>
      )}

      <AddFoodSheet
        open={foodFor !== null}
        onClose={() => setFoodFor(null)}
        date={day.date}
        slots={day.slots}
        initialSlotId={foodFor?.slotId ?? null}
        aiEnabled={me.aiEnabled}
        onDay={(d) => {
          setDay(d);
          load();
        }}
      />
      <WeightSheet
        open={weighOpen}
        onClose={() => setWeighOpen(false)}
        initial={lastWeight}
        aiEnabled={me.aiEnabled}
        onSaved={(s) => {
          setData((x) => (x ? { ...x, progress: s } : x));
          setWeighOpen(false);
        }}
      />
      <WorkoutSheet open={gymOpen} onClose={() => setGymOpen(false)} date={day.date} onChanged={(gym) => {
          setData((x) => (x ? { ...x, gym } : x));
          // Первое упражнение делает день «днём зала»: норма и полдник меняются.
          if (Boolean(gym.length) !== Boolean(day.training)) load();
        }}
      />
    </div>
  );
}
