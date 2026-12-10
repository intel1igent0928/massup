// Анкета при первом запуске (и «Пересчитать цель» из настроек). Один вопрос — один экран.
import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, type Me, type Plan, type StepsLevel, type User } from '../api';
import { addDays, dateDayMonth, daysBetween, fmt, kg, nextSummer, plural, tzOptions } from '../format';
import { haptic } from '../tg';
import { Bar, CountUp, ErrorBox, I, Picker, Spinner, Stepper } from '../ui';
import { lang, saveLang, tr, type Lang } from '../i18n';

const STEPS = ['hello', 'sex', 'body', 'weight', 'date', 'activity', 'food', 'schedule', 'plan'] as const;
type Step = (typeof STEPS)[number];

const STEPS_OPTIONS: { value: StepsLevel; title: string; sub: string }[] = [
  { value: 'low', title: tr('Мало'), sub: tr('до 5 тысяч шагов в день') },
  { value: 'mid', title: tr('Средне'), sub: tr('5–10 тысяч шагов') },
  { value: 'high', title: tr('Много'), sub: tr('10–14 тысяч шагов') },
  { value: 'very', title: tr('Очень много'), sub: tr('15 тысяч и больше') },
];


function Option({ on, onClick, title, sub }: { on: boolean; onClick: () => void; title: string; sub?: string }) {
  return (
    <motion.button
      whileTap={{ scale: 0.97 }}
      onClick={onClick}
      aria-pressed={on}
      style={{
        textAlign: 'left', padding: '16px 18px', borderRadius: 20, border: `2px solid ${on ? 'var(--blue)' : 'var(--line)'}`,
        background: on ? 'var(--blue-soft)' : 'var(--card)', display: 'flex', alignItems: 'center', gap: 12, transition: 'border-color .2s, background .2s',
      }}
    >
      <div className="grow">
        <div style={{ fontWeight: 800, fontSize: 18 }}>{title}</div>
        {sub && <div className="small muted">{sub}</div>}
      </div>
      <span style={{ width: 26, height: 26, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: on ? 'var(--blue)' : 'var(--surface)', color: '#fff' }}>
        {on && <I.check size={16} />}
      </span>
    </motion.button>
  );
}

const Title = ({ children, sub }: { children: ReactNode; sub?: ReactNode }) => (
  <div className="col" style={{ gap: 6, marginBottom: 6 }}>
    <h1 className="h1">{children}</h1>
    {sub && <div className="muted">{sub}</div>}
  </div>
);

export function Onboarding({ me, editing, onDone, onCancel }: { me: Me; editing: boolean; onDone: (u: User) => void; onCancel?: () => void }) {
  const today = me.today;
  const p = me.user.profile;
  const g = me.user.goal;
  const [d, setD] = useState(() => ({
    sex: p.sex,
    age: p.age,
    heightCm: p.heightCm,
    weight: me.lastWeight ?? g?.startWeight ?? 70,
    targetWeight: g?.targetWeight ?? 80,
    targetDate: g && g.targetDate > today ? g.targetDate : nextSummer(today),
    stepsLevel: p.stepsLevel,
    workoutsPerWeek: p.workoutsPerWeek,
    morningAppetite: p.morningAppetite,
    restrictions: p.restrictions,
    wakeTime: p.wakeTime,
    sleepTime: p.sleepTime,
    timezone: editing ? me.user.timezone : Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Tashkent',
  }));
  const set = (patch: Partial<typeof d>) => setD((x) => ({ ...x, ...patch }));
  const [i, setI] = useState(editing ? 3 : 0);
  const [dir, setDir] = useState(1);
  const step: Step = STEPS[i];
  const go = (n: number) => {
    setDir(n > i ? 1 : -1);
    setI(n);
    haptic.select();
    window.scrollTo(0, 0);
  };

  const [plan, setPlan] = useState<Plan | null>(null);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [keepFast, setKeepFast] = useState(false);

  useEffect(() => {
    if (step !== 'plan') return;
    setPlan(null);
    setErr('');
    setKeepFast(false);
    api<Plan>('/plan/preview', { body: d }).then(setPlan, (e: Error) => setErr(e.message));
  }, [step, d.targetDate, d.targetWeight]);

  const save = async () => {
    setSaving(true);
    try {
      const r = await api<{ user: User }>('/profile', { body: d });
      haptic.success();
      onDone(r.user);
    } catch (e) {
      setErr((e as Error).message);
      haptic.error();
    } finally {
      setSaving(false);
    }
  };

  /** Язык выбирают на первом экране: сохраняем у себя и на сервере (для бота) и перезапускаем на новом языке. */
  const pickLang = (l: Lang) => {
    haptic.select();
    if (l === lang) return;
    setErr('');
    api('/lang', { body: { lang: l } }).then(
      () => saveLang(l),
      (e: Error) => setErr(e.message),
    );
  };

  const weeks = Math.max(1, Math.round(daysBetween(today, d.targetDate) / 7));
  const gain = d.targetWeight - d.weight;
  const canNext = step !== 'weight' || gain > 0;
  const mustChoose = plan?.verdict === 'bad' || (plan?.verdict === 'warn' && !keepFast);

  let body: ReactNode = null;
  switch (step) {
    case 'hello':
      body = (
        <>
          <div className="row" style={{ gap: 14, alignItems: 'center' }}>
            <motion.img
              src="/logo.png"
              alt=""
              width={72}
              height={72}
              initial={{ scale: 0.6, rotate: -12, opacity: 0 }}
              animate={{ scale: 1, rotate: 0, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 260, damping: 16 }}
              style={{ borderRadius: 22, flexShrink: 0, boxShadow: '0 10px 24px -10px var(--blue)' }}
            />
            <div>
              <div style={{ fontWeight: 900, fontSize: 22, lineHeight: 1.1 }}>MassUp</div>
              <div className="small muted">{tr('тренер для набора массы')}</div>
            </div>
          </div>
          <Title sub={tr('Пара минут на вопросы — и я посчитаю твою норму калорий, белок и реальный темп до цели.')}>{tr('Наберём массу, а не живот')}</Title>
          <div className="col" style={{ gap: 10, marginTop: 2 }}>
            <div style={{ fontWeight: 800 }}>Язык / Language</div>
            <Option on={lang === 'ru'} onClick={() => pickLang('ru')} title="Русский" />
            <Option on={lang === 'en'} onClick={() => pickLang('en')} title="English" />
            {err && <ErrorBox text={err} />}
          </div>
          <div className="card col" style={{ gap: 14, padding: 16 }}>
            {[
              [tr('Норма и план под тебя'), tr('с честной проверкой: успеешь к сроку или нет')],
              [tr('Напоминания в боте'), tr('когда поесть и что именно, с кнопками ✅ ❌ ⏰')],
              [tr('ИИ считает еду'), tr('по фото тарелки или по словам «плов и 2 нона»')],
            ].map(([t, s], k) => (
              <div key={t} className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
                <span style={{ width: 32, height: 32, borderRadius: 10, background: ['var(--blue-soft)', 'var(--orange-soft)', 'var(--violet-soft)'][k], color: ['var(--blue)', 'var(--orange)', 'var(--violet)'][k], display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  {[<I.chart key="a" size={18} />, <I.clock key="b" size={18} />, <I.spark key="c" size={18} />][k]}
                </span>
                <div>
                  <b>{t}</b>
                  <div className="small muted">{s}</div>
                </div>
              </div>
            ))}
          </div>
        </>
      );
      break;
    case 'sex':
      body = (
        <>
          <Title sub={tr('Нужно для формулы обмена веществ.')}>{tr('Кто ты?')}</Title>
          <Option on={d.sex === 'm'} onClick={() => { set({ sex: 'm' }); go(i + 1); }} title={tr('Парень')} />
          <Option on={d.sex === 'f'} onClick={() => { set({ sex: 'f' }); go(i + 1); }} title={tr('Девушка')} />
        </>
      );
      break;
    case 'body':
      body = (
        <>
          <Title>{tr('Возраст и рост')}</Title>
          <Stepper label={tr('лет')} value={d.age} onChange={(v) => set({ age: v })} step={1} min={14} max={80} />
          <Stepper label={tr('рост')} suffix={tr('см')} value={d.heightCm} onChange={(v) => set({ heightCm: v })} step={1} min={130} max={225} />
        </>
      );
      break;
    case 'weight':
      body = (
        <>
          <Title sub={tr('Взвешивайся утром натощак — так точнее.')}>{tr('Вес сейчас и цель')}</Title>
          <Stepper label={tr('вес сейчас')} suffix={tr('кг')} value={d.weight} onChange={(v) => set({ weight: v })} step={0.5} min={35} max={200} format={(n) => kg(n)} />
          <Stepper label={tr('хочу весить')} suffix={tr('кг')} value={d.targetWeight} onChange={(v) => set({ targetWeight: v })} step={0.5} min={35} max={220} format={(n) => kg(n)} />
          <motion.div key={gain} initial={{ scale: 0.9 }} animate={{ scale: 1 }} className="pill" style={{ alignSelf: 'center', background: gain > 0 ? 'var(--green-soft)' : 'var(--red-soft)', color: gain > 0 ? 'var(--green)' : 'var(--red)', fontSize: 15, padding: '8px 14px' }}>
            {gain > 0 ? tr('Набрать +{0} кг', kg(gain)) : tr('Цель должна быть больше текущего веса')}
          </motion.div>
        </>
      );
      break;
    case 'date':
      body = (
        <>
          <Title sub={tr('Это {0} {1}. Проверю, реально ли.', weeks, plural(weeks, tr('неделя'), tr('недели'), tr('недель')))}>{tr('К какому сроку?')}</Title>
          <div className="chips" style={{ flexWrap: 'wrap' }}>
            {[
              [tr('К лету'), nextSummer(today)],
              [tr('Через 3 месяца'), addDays(today, 91)],
              [tr('Через полгода'), addDays(today, 182)],
              [tr('Через год'), addDays(today, 365)],
            ].map(([t, v]) => (
              <button key={t} className={`chip ${d.targetDate === v ? 'on' : ''}`} onClick={() => { set({ targetDate: v }); haptic.select(); }}>
                {t}
              </button>
            ))}
          </div>
          <label>
            <span className="label">{tr('Или своя дата')}</span>
            <input type="date" value={d.targetDate} min={addDays(today, 14)} onChange={(e) => e.target.value && set({ targetDate: e.target.value })} />
          </label>
        </>
      );
      break;
    case 'activity':
      body = (
        <>
          <Title sub={tr('Шаги сильно влияют на расход калорий.')}>{tr('Сколько ходишь?')}</Title>
          {STEPS_OPTIONS.map((o) => (
            <Option key={o.value} on={d.stepsLevel === o.value} onClick={() => { set({ stepsLevel: o.value }); haptic.select(); }} title={o.title} sub={o.sub} />
          ))}
          <span className="label" style={{ marginTop: 8 }}>{tr('Тренировок в неделю')}</span>
          <div className="chips">
            {[0, 1, 2, 3, 4, 5, 6].map((n) => (
              <button key={n} className={`chip ${d.workoutsPerWeek === n ? 'on' : ''}`} style={{ minWidth: 48, justifyContent: 'center' }} onClick={() => { set({ workoutsPerWeek: n }); haptic.select(); }}>
                {n}
              </button>
            ))}
          </div>
        </>
      );
      break;
    case 'food':
      body = (
        <>
          <Title sub={tr('Если утром не лезет, поставлю на завтрак что-то лёгкое: пить легче, чем есть.')}>{tr('Аппетит утром')}</Title>
          <Option on={d.morningAppetite} onClick={() => set({ morningAppetite: true })} title={tr('Ем нормально')} />
          <Option on={!d.morningAppetite} onClick={() => set({ morningAppetite: false })} title={tr('Утром не хочется')} />
          <label>
            <span className="label">{tr('Что не ешь или аллергия (если есть)')}</span>
            <textarea value={d.restrictions} maxLength={300} placeholder={tr('Например: не пью молоко')} onChange={(e) => set({ restrictions: e.target.value })} />
          </label>
        </>
      );
      break;
    case 'schedule':
      body = (
        <>
          <Title sub={tr('Под это подстрою напоминания. Ночью писать не буду.')}>{tr('Режим дня')}</Title>
          <div className="row">
            <label className="grow">
              <span className="label">{tr('Встаю')}</span>
              <input type="time" value={d.wakeTime} onChange={(e) => e.target.value && set({ wakeTime: e.target.value })} />
            </label>
            <label className="grow">
              <span className="label">{tr('Ложусь')}</span>
              <input type="time" value={d.sleepTime} onChange={(e) => e.target.value && set({ sleepTime: e.target.value })} />
            </label>
          </div>
          <div>
            <span className="label">{tr('Часовой пояс')}</span>
            <Picker title={tr('Часовой пояс')} value={d.timezone} options={tzOptions(d.timezone)} onChange={(tz) => set({ timezone: tz })} />
          </div>
        </>
      );
      break;
    case 'plan':
      body = (
        <>
          <Title>{tr('Твой план')}</Title>
          {err && <ErrorBox text={err} />}
          {!plan && !err && (
            <div className="row muted" style={{ justifyContent: 'center', padding: 40 }}>
              <Spinner /> {tr('Считаю…')}</div>
          )}
          {plan && (
            <>
              <motion.div className="goal-card" initial={{ scale: 0.94, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 220, damping: 20 }}>
                <div className="sub small" style={{ fontWeight: 700 }}>{tr('Есть в день')}</div>
                <div style={{ fontSize: 48, fontWeight: 900, lineHeight: 1.05 }}>
                  <CountUp value={plan.kcal} duration={1.1} /> <span style={{ fontSize: 20 }}>{tr('ккал')}</span>
                </div>
                <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                  {[
                    [tr('Белок'), plan.protein],
                    [tr('Жиры'), plan.fat],
                    [tr('Углеводы'), plan.carbs],
                  ].map(([t, v]) => (
                    <span key={t} className="pill" style={{ background: 'rgba(255,255,255,.18)', color: '#fff' }}>
                      {t} {v} {tr('г')}</span>
                  ))}
                </div>
              </motion.div>
              <div className="card small col" style={{ gap: 6 }}>
                <div>{tr('Расход сейчас ≈')}{' '}<b>{fmt(plan.tdee)} {tr('ккал')}</b>{tr('. Сверху')}{' '}<b>+{fmt(plan.surplus)}</b> {tr('на рост мышц.')}</div>
                <div>{tr('Темп:')}{' '}<b>+{kg(plan.rate, 2)} {tr('кг в неделю')}</b>, {Math.round(plan.weeks)} {plural(Math.round(plan.weeks), tr('неделя'), tr('недели'), tr('недель'))} {tr('до')}{' '}{dateDayMonth(d.targetDate)}.</div>
              </div>
              {plan.verdict === 'ok' && (
                <motion.div className="card" style={{ background: 'var(--green-soft)' }} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>
                  <b style={{ color: 'var(--green)' }}>{tr('Реальный темп для сухого набора 👍')}</b>
                  <div className="small">{tr('Немного жира при наборе — это нормально. Будем следить за талией.')}</div>
                </motion.div>
              )}
              {plan.verdict !== 'ok' && (
                <motion.div className="card col" style={{ background: plan.verdict === 'bad' ? 'var(--red-soft)' : 'var(--yellow-soft)' }} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>
                  <b style={{ color: plan.verdict === 'bad' ? 'var(--red)' : 'var(--yellow-ink)' }}>
                    {plan.verdict === 'bad' ? tr('Слишком быстро: так пойдёт в живот') : tr('Быстровато: будет больше жира')}
                  </b>
                  <div className="small">{tr('Нормальный темп — до 0,5 кг в неделю. Выбери, что важнее:')}</div>
                  <button className="btn btn-sm" style={{ background: 'var(--card)', width: '100%', justifyContent: 'flex-start' }} onClick={() => set({ targetDate: plan.realisticDate })}>
                    {kg(d.targetWeight)} {tr('кг, но к')}{' '}{dateDayMonth(plan.realisticDate)}
                  </button>
                  <button className="btn btn-sm" style={{ background: 'var(--card)', width: '100%', justifyContent: 'flex-start' }} onClick={() => set({ targetWeight: Math.max(d.weight + 0.5, plan.realisticWeight) })}>
                    {dateDayMonth(d.targetDate)}{tr(', но цель')}{' '}{kg(plan.realisticWeight)} {tr('кг')}</button>
                  {plan.verdict === 'warn' && (
                    <button className="btn btn-sm" style={{ background: keepFast ? 'var(--ink)' : 'var(--card)', color: keepFast ? 'var(--on-ink)' : 'var(--ink)', width: '100%', justifyContent: 'flex-start' }} onClick={() => setKeepFast((v) => !v)}>
                      {tr('Оставить как есть')}</button>
                  )}
                </motion.div>
              )}
              <div className="small muted">{tr('Напомню поесть 6 раз в день и взвеситься утром. Время и всё остальное меняется в настройках.')}</div>
            </>
          )}
        </>
      );
      break;
  }

  const last = i === STEPS.length - 1;
  return (
    <div className="app">
      <div className="screen" style={{ paddingBottom: 'calc(110px + var(--safe-bottom))' }}>
        <div className="row" style={{ minHeight: 44 }}>
          {i > (editing ? 3 : 0) ? (
            <button className="icon-btn" aria-label={tr('Назад')} onClick={() => go(i - 1)}>
              <I.left size={20} />
            </button>
          ) : (
            <span style={{ width: 44 }} />
          )}
          <div className="grow">
            {i > 0 && <Bar value={i} max={STEPS.length - 1} color="var(--blue)" height={8} />}
          </div>
          {onCancel ? (
            <button className="btn btn-sm btn-ghost" onClick={onCancel}>{tr('Отмена')}</button>
          ) : (
            <span style={{ width: 44 }} />
          )}
        </div>
        <AnimatePresence mode="wait" custom={dir} initial={false}>
          <motion.div
            key={step}
            custom={dir}
            variants={{ enter: (k: number) => ({ x: k * 48, opacity: 0 }), center: { x: 0, opacity: 1 }, exit: (k: number) => ({ x: k * -48, opacity: 0 }) }}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.22, ease: 'easeOut' }}
            className="col"
            style={{ gap: 14 }}
          >
            {body}
          </motion.div>
        </AnimatePresence>
      </div>
      {step !== 'sex' && (
        <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, padding: '12px 16px calc(14px + var(--safe-bottom))', background: 'linear-gradient(transparent, var(--bg) 30%)' }}>
          <div style={{ maxWidth: 448, margin: '0 auto' }}>
            {last ? (
              <button className="btn btn-primary" disabled={!plan || mustChoose || saving} onClick={save}>
                {saving ? <Spinner /> : mustChoose ? tr('Выбери вариант выше') : editing ? tr('Сохранить план') : tr('Начинаем 💪')}
              </button>
            ) : (
              <button className="btn btn-primary" disabled={!canNext} onClick={() => go(i + 1)}>
                {i === 0 ? tr('Поехали') : tr('Дальше')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
