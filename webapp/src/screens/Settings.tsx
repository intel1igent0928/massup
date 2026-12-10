// Настройки: план и история нормы, оформление, что показывать на «Сегодня», мои упражнения,
// расписание приёмов пищи (напоминания), тихие часы, дни взвешивания, часовой пояс, мои данные.
import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, type Me, type NormChange, type SlotRow, type TodayPart, type User } from '../api';
import { dateDayMonth, dateShort, fmt, kg, todayIn, tzOptions } from '../format';
import { haptic, setThemePref, themePref, type ThemePref } from '../tg';
import { I, Picker, Segmented, Sheet, Spinner, useToast } from '../ui';
import { ShoppingSheet } from '../sheets/Shopping';
import { WorkoutSheet } from '../sheets/Workout';
import { lang, saveLang, tr, type Lang } from '../i18n';

/** Что можно спрятать на «Сегодня». */
const TODAY_PARTS: { key: TodayPart; title: string; hint: string }[] = [
  { key: 'tip', title: tr('Совет дня'), hint: tr('Короткая фраза под приветствием') },
  { key: 'goal', title: tr('Цель и вес'), hint: tr('Синяя карточка с прогрессом') },
  { key: 'sleep', title: tr('Сон'), hint: tr('Сколько спал этой ночью') },
  { key: 'hint', title: tr('Вечерняя подсказка'), hint: tr('Чем добрать норму, если не хватает') },
  { key: 'gym', title: tr('Зал'), hint: tr('Тренировка на сегодня') },
];

const WEEK = [tr('Пн'), tr('Вт'), tr('Ср'), tr('Чт'), tr('Пт'), tr('Сб'), tr('Вс')];

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} onClick={() => { haptic.select(); onChange(!on); }} style={{ width: 52, height: 32, borderRadius: 16, background: on ? 'var(--green)' : 'var(--line)', position: 'relative', flexShrink: 0, transition: 'background .2s' }}>
      <motion.span animate={{ x: on ? 22 : 2 }} transition={{ type: 'spring', stiffness: 600, damping: 35 }} style={{ position: 'absolute', top: 2, left: 0, width: 28, height: 28, borderRadius: 14, background: '#fff', boxShadow: '0 1px 4px rgba(20,24,40,.2)' }} />
    </button>
  );
}

const Section = ({ title, children, hint }: { title: string; children: ReactNode; hint?: string }) => (
  <section className="col" style={{ gap: 8 }}>
    <h2 className="h2" style={{ marginTop: 8 }}>{title}</h2>
    {hint && <div className="small muted" style={{ marginTop: -4 }}>{hint}</div>}
    {children}
  </section>
);

/** Скачать файл в браузере (в Telegram файлы присылает бот). */
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function MyData({ onDeleted, onReset }: { onDeleted: () => void; onReset: (u: User) => void }) {
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const [askReset, setAskReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const reset = async () => {
    setResetting(true);
    try {
      const r = await api<{ user: User }>('/reset', { body: {} });
      haptic.success();
      setAskReset(false);
      onReset(r.user);
    } catch (e) {
      toast((e as Error).message);
      setResetting(false);
    }
  };
  const [askDelete, setAskDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const exportData = async () => {
    setExporting(true);
    try {
      const r = await api<{ sent: boolean; files: { name: string; csv: string }[] }>('/export', { body: {} });
      if (r.sent) toast(tr('Отправил файлы в чат с ботом 📄'));
      else r.files.forEach((f, i) => setTimeout(() => download(f.name, f.csv), i * 300));
      haptic.success();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setExporting(false);
    }
  };
  const remove = async () => {
    setDeleting(true);
    try {
      await api('/account', { method: 'DELETE' });
      haptic.success();
      setAskDelete(false);
      onDeleted();
    } catch (e) {
      toast((e as Error).message);
      setDeleting(false);
    }
  };
  return (
    <Section title={tr('Мои данные')} hint={tr('Вес, еда по дням и зал в таблицах CSV: открываются в Excel и Google Таблицах.')}>
      <button className="btn btn-ghost" disabled={exporting} onClick={exportData}>
        {exporting ? <Spinner /> : <I.download />} {tr('Выгрузить в CSV')}</button>
      <button className="btn btn-ghost" onClick={() => setAskReset(true)}>
        <I.left /> {tr('Сбросить и начать заново')}</button>
      <Sheet open={askReset} onClose={() => setAskReset(false)} title={tr('Сбросить и начать заново?')}>
        <div>{tr('Анкета начнётся с первого экрана: язык, цель, вес и режим дня. Вес, еда и тренировки останутся.')}</div>
        <button className="btn btn-primary" disabled={resetting} onClick={reset}>
          {resetting ? <Spinner /> : tr('Да, сбросить')}
        </button>
        <button className="btn btn-ghost" onClick={() => setAskReset(false)}>
          {tr('Отмена')}</button>
      </Sheet>
      <button className="btn btn-danger" onClick={() => setAskDelete(true)}>
        <I.trash /> {tr('Удалить аккаунт')}</button>
      <Sheet open={askDelete} onClose={() => setAskDelete(false)} title={tr('Удалить аккаунт?')}>
        <div>{tr('Удалю всё: анкету, вес, еду, тренировки, фото тела и чат с тренером. Вернуть будет нельзя.')}</div>
        <div className="small muted">{tr('Если хочешь сохранить историю, сначала выгрузи данные в CSV.')}</div>
        <button className="btn" disabled={deleting} style={{ background: 'var(--red)', color: '#fff' }} onClick={remove}>
          {deleting ? <Spinner /> : tr('Да, удалить всё')}
        </button>
        <button className="btn btn-ghost" onClick={() => setAskDelete(false)}>
          {tr('Отмена')}</button>
      </Sheet>
    </Section>
  );
}

export function Settings({ me, onUser, onEditGoal, onDeleted }: { me: Me; onUser: (u: User) => void; onEditGoal: () => void; onDeleted: () => void }) {
  const toast = useToast();
  const u = me.user;
  const g = u.goal;
  const [slots, setSlots] = useState<SlotRow[] | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const [history, setHistory] = useState<NormChange[]>([]);
  const [shopOpen, setShopOpen] = useState(false);
  const [gymOpen, setGymOpen] = useState(false);
  const [theme, setTheme] = useState<ThemePref>(themePref);

  useEffect(() => {
    api<SlotRow[]>('/slots').then(setSlots, (e: Error) => toast(e.message));
    api<NormChange[]>('/norm/history').then(setHistory, () => {});
  }, []);

  const saveSettings = async (patch: Partial<{ timezone: string; quietFrom: string; quietTo: string; weighDays: number[]; remindersOn: boolean; todayHide: TodayPart[] }>) => {
    try {
      const r = await api<{ user: User }>('/settings', { method: 'PUT', body: patch });
      onUser(r.user);
      toast(tr('Сохранено'));
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const editSlot = (i: number, patch: Partial<SlotRow>) => {
    setSlots((l) => l!.map((s, j) => (j === i ? { ...s, ...patch } : s)));
    setDirty(true);
  };

  const saveSlots = async () => {
    if (!slots) return;
    setSaving(true);
    try {
      const r = await api<SlotRow[]>('/slots', { method: 'PUT', body: slots.map((s) => ({ ...s, planKcal: Math.round(s.planKcal), planProtein: Math.round(s.planProtein) })) });
      setSlots(r);
      setDirty(false);
      haptic.success();
      toast(tr('Расписание сохранено'));
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const planSum = slots?.filter((s) => s.enabled).reduce((a, s) => a + s.planKcal, 0) ?? 0;

  /** Вернуть базовые подсказки «что съесть» (обычные продукты) в приёмы с привычными названиями. */
  const basicTexts = async () => {
    try {
      const r = await api<{ texts: Record<string, string> }>('/slots/basic');
      let n = 0;
      setSlots((l) => l!.map((s) => (r.texts[s.name] && r.texts[s.name] !== s.planText ? (n++, { ...s, planText: r.texts[s.name] }) : s)));
      setDirty(true);
      haptic.tap();
      toast(n ? tr('Подставил базовые подсказки. Не забудь сохранить.') : tr('Подсказки и так базовые.'));
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const hidden = new Set(u.settings.todayHide);
  const toggleToday = (key: TodayPart, show: boolean) => {
    const next = new Set(hidden);
    if (show) next.delete(key);
    else next.add(key);
    saveSettings({ todayHide: [...next] });
  };

  return (
    <div className="screen">
      <h1 className="h1">{tr('Настройки')}</h1>

      {g && (
        <section className="card col" style={{ background: 'var(--blue-soft)' }} aria-label={tr('Мой план')}>
          <div className="between" style={{ alignItems: 'flex-start' }}>
            <div>
              <div className="small" style={{ fontWeight: 700, color: 'var(--blue)' }}>{tr('Мой план')}</div>
              <div style={{ fontSize: 26, fontWeight: 900 }} className="num">{fmt(g.kcal)} {tr('ккал в день')}</div>
              <div className="small muted">
                {tr('Белок')}{' '}{g.protein} {tr('г, жиры')}{' '}{g.fat} {tr('г, углеводы')}{' '}{g.carbs} {tr('г')}</div>
            </div>
          </div>
          <div className="small">
            {kg(g.startWeight)} → <b>{kg(g.targetWeight)} {tr('кг')}</b> {tr('к')}{' '}{dateDayMonth(g.targetDate)}{tr(', темп +')}{kg(g.rate, 2)} {tr('кг в неделю')}</div>
          {history[0] && (
            <div className="small" style={{ background: 'var(--card)', borderRadius: 14, padding: '8px 12px' }}>
              <b className="num">
                {dateShort(history[0].date)}: {fmt(history[0].kcalFrom)} → {fmt(history[0].kcalTo)} {tr('ккал')}</b>
              <div className="muted">{history[0].reason}</div>
            </div>
          )}
          <button className="btn btn-sm" style={{ background: 'var(--blue)', color: '#fff', width: '100%' }} onClick={() => setShopOpen(true)}>
            {tr('🛒 Список покупок на неделю')}</button>
          <button className="btn btn-sm" style={{ background: 'var(--card)', color: 'var(--blue)', width: '100%' }} onClick={onEditGoal}>
            {tr('Изменить цель или данные')}</button>
        </section>
      )}

      <Section title="Язык / Language" hint={tr('Бот тоже будет писать на этом языке.')}>
        <Segmented<Lang>
          id="lang"
          value={lang}
          options={[
            { value: 'ru', label: 'Русский' },
            { value: 'en', label: 'English' },
          ]}
          onChange={(v) => {
            haptic.select();
            api('/lang', { body: { lang: v } }).then(
              () => saveLang(v),
              (e: Error) => toast(e.message),
            );
          }}
        />
      </Section>

      <Section title={tr('Оформление')} hint={tr('Сначала стоит светлая. «Авто» — как в Telegram или в телефоне.')}>
        <Segmented
          id="theme"
          value={theme}
          options={[
            { value: 'light', label: tr('☀️ Светлая') },
            { value: 'dark', label: tr('🌙 Тёмная') },
            { value: 'auto', label: tr('Авто') },
          ]}
          onChange={(v) => {
            haptic.select();
            setTheme(v);
            setThemePref(v);
          }}
        />
      </Section>

      <Section title={tr('Экран «Сегодня»')} hint={tr('Убери то, что тебе не нужно. Еда и калории остаются всегда.')}>
        <div className="card col" style={{ gap: 12 }}>
          {TODAY_PARTS.map((p) => (
            <div key={p.key} className="between">
              <div>
                <b>{p.title}</b>
                <div className="tiny muted">{p.hint}</div>
              </div>
              <Toggle label={p.title} on={!hidden.has(p.key)} onChange={(v) => toggleToday(p.key, v)} />
            </div>
          ))}
        </div>
      </Section>

      <Section title={tr('Зал')} hint={tr('В тренировке видны только твои упражнения.')}>
        <button className="card between" style={{ textAlign: 'left' }} onClick={() => setGymOpen(true)}>
          <span className="row">
            <span className="icon-btn" style={{ background: 'var(--violet-soft)', color: 'var(--violet)' }}>
              <I.dumbbell />
            </span>
            <span>
              <b>{tr('Мои упражнения')}</b>
              <div className="small muted">{tr('Выбрать из каталога или вписать своё')}</div>
            </span>
          </span>
          <I.right size={18} />
        </button>
      </Section>

      <Section title={tr('Напоминания и план еды')} hint={tr('Бот напишет в это время, что поесть, с кнопками ✅ ❌ ⏰. «Что съесть» пиши как удобно: это твоя подсказка себе.')}>
        <div className="card between">
          <b>{tr('Присылать напоминания')}</b>
          <Toggle label={tr('Присылать напоминания')} on={u.settings.remindersOn} onChange={(v) => saveSettings({ remindersOn: v })} />
        </div>
        {!slots && <div className="row small muted"><Spinner /> {tr('Загружаю…')}</div>}
        <AnimatePresence initial={false}>
          {slots?.map((s, i) => (
            <motion.div key={s.id ?? `new${i}`} layout initial={{ opacity: 0, height: 0 }} animate={{ opacity: s.enabled ? 1 : 0.55, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="card col" style={{ padding: 12, gap: 8 }}>
              <div className="row">
                <input type="time" aria-label={tr('Время: {0}', s.name)} value={s.time} onChange={(e) => e.target.value && editSlot(i, { time: e.target.value })} style={{ width: 104, padding: '8px 10px', background: 'var(--card)' }} />
                <input aria-label={tr('Название приёма')} value={s.name} maxLength={40} onChange={(e) => editSlot(i, { name: e.target.value })} style={{ fontWeight: 800, background: 'var(--card)', padding: '8px 10px' }} />
                <Toggle label={tr('Включить {0}', s.name)} on={s.enabled} onChange={(v) => editSlot(i, { enabled: v })} />
              </div>
              <textarea aria-label={tr('Что съесть')} value={s.planText} maxLength={200} rows={1} placeholder={tr('Что съесть, например: омлет + хлеб')} onChange={(e) => editSlot(i, { planText: e.target.value })} style={{ background: 'var(--card)', padding: '8px 10px', fontSize: 14, fontWeight: 600, minHeight: 40, fieldSizing: 'content' } as React.CSSProperties} />
              <div className="between">
                <div className="row" style={{ gap: 10 }}>
                  <label className="row small muted" style={{ gap: 6 }}>
                    <input inputMode="numeric" aria-label={tr('Калории: {0}', s.name)} className="num" value={s.planKcal} onChange={(e) => editSlot(i, { planKcal: Number(e.target.value.replace(/\D/g, '')) || 0 })} style={{ width: 70, padding: '6px 8px', background: 'var(--card)', textAlign: 'center' }} />
                    {tr('ккал')}</label>
                  <label className="row small muted" style={{ gap: 6 }}>
                    <input inputMode="numeric" aria-label={tr('Белок: {0}', s.name)} className="num" value={s.planProtein} onChange={(e) => editSlot(i, { planProtein: Math.min(300, Number(e.target.value.replace(/\D/g, '')) || 0) })} style={{ width: 54, padding: '6px 8px', background: 'var(--card)', textAlign: 'center' }} />
                    {tr('г белка')}</label>
                </div>
                <button className="row small" style={{ color: 'var(--ink3)', gap: 4, fontWeight: 700, padding: 6 }} onClick={() => { setSlots((l) => l!.filter((_, j) => j !== i)); setDirty(true); }}>
                  <I.trash size={16} /> {tr('Удалить')}</button>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
        {slots && (
          <div className="row" style={{ gap: 8 }}>
            {slots.length < 12 && (
              <button className="btn btn-ghost btn-sm grow" onClick={() => { setSlots((l) => [...l!, { name: tr('Перекус'), time: '16:00', planText: '', planKcal: 300, planProtein: 15, enabled: true }]); setDirty(true); }}>
                <I.plus size={18} /> {tr('Добавить приём')}</button>
            )}
            <button className="btn btn-ghost btn-sm grow" onClick={basicTexts}>
              {tr('Базовые подсказки')}</button>
          </div>
        )}
        {slots && g && (
          <div className="small muted num">
            {tr('По расписанию')}{' '}{fmt(planSum)} {tr('ккал из')}{' '}{fmt(g.kcal)}.{Math.abs(planSum - g.kcal) > 150 ? tr(' Поправь калории приёмов, чтобы сходилось.') : ''}
          </div>
        )}
        <AnimatePresence>
          {dirty && (
            <motion.div initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 20, opacity: 0 }} style={{ position: 'sticky', bottom: 'calc(84px + var(--safe-bottom))', zIndex: 5 }}>
              <button className="btn btn-primary" disabled={saving} onClick={saveSlots} style={{ boxShadow: '0 8px 24px rgba(74,108,247,.35)' }}>
                {saving ? <Spinner /> : tr('Сохранить расписание')}
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </Section>

      <Section title={tr('Тихие часы')} hint={tr('В это время бот молчит.')}>
        <div className="row">
          <label className="grow">
            <span className="label">{tr('С')}</span>
            <input type="time" value={u.settings.quietFrom} onChange={(e) => e.target.value && saveSettings({ quietFrom: e.target.value })} />
          </label>
          <label className="grow">
            <span className="label">{tr('До')}</span>
            <input type="time" value={u.settings.quietTo} onChange={(e) => e.target.value && saveSettings({ quietTo: e.target.value })} />
          </label>
        </div>
      </Section>

      <Section title={tr('Дни взвешивания')} hint={tr('Утром в эти дни бот напомнит взвеситься.')}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6 }}>
          {WEEK.map((d, i) => {
            const n = i + 1;
            const on = u.settings.weighDays.includes(n);
            return (
              <button
                key={d}
                aria-pressed={on}
                className={`chip ${on ? 'on' : ''}`}
                style={{ justifyContent: 'center', padding: '10px 0' }}
                onClick={() => saveSettings({ weighDays: on ? u.settings.weighDays.filter((x) => x !== n) : [...u.settings.weighDays, n] })}
              >
                {d}
              </button>
            );
          })}
        </div>
      </Section>

      <Section title={tr('Часовой пояс')}>
        <Picker title={tr('Часовой пояс')} value={u.timezone} options={tzOptions(u.timezone)} onChange={(tz) => saveSettings({ timezone: tz })} />
      </Section>

      <div className="card small row" style={{ background: me.aiEnabled ? 'var(--green-soft)' : 'var(--yellow-soft)', marginTop: 8 }}>
        <I.spark />
        <span>
          {me.aiProvider === 'gemini'
            ? tr('Бесплатный ИИ (Gemini): считает еду по фото и тексту и читает весы, до {0} фото в день. Вопросы тренеру выключены.', me.photoLimit)
            : me.aiEnabled
              ? tr('ИИ подключён: считает еду по фото и тексту, читает весы, отвечает как тренер.')
              : tr('ИИ не подключён. Нужен ключ ИИ на сервере.')}
        </span>
      </div>

      <MyData onDeleted={onDeleted} onReset={onUser} />
      <ShoppingSheet open={shopOpen} onClose={() => setShopOpen(false)} />
      <WorkoutSheet open={gymOpen} onClose={() => setGymOpen(false)} date={todayIn(u.timezone)} manageOnly />
    </div>
  );
}
