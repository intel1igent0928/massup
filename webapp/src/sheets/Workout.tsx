// Шторка «Тренировка»: свои упражнения, рабочий вес × повторы × подходы и подсказка, когда добавить вес.
// Свой список собирается из подробного каталога (по группам мышц) или вписывается вручную.
import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, type GymSet, type LiftTip, type WorkoutDay } from '../api';
import { dateShort, plural } from '../format';
import { haptic } from '../tg';
import { I, Sheet, Spinner, Stepper, useToast } from '../ui';
import { DEC, tr } from '../i18n';

/** 60 → «60», 62.5 → «62,5» */
export const w = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace('.', DEC));
export const setText = (s: Pick<GymSet, 'weight' | 'reps' | 'sets'>) => (s.weight > 0 ? tr('{0} кг × {1} × {2}', w(s.weight), s.reps, s.sets) : tr('{0} повт. × {1}', s.reps, s.sets));

/** Упражнения со своим весом: по умолчанию без отягощения. */
const bodyweight = (name: string) => /подтяг|отжим|брусь|скручив|в висе|гиперэкст|ролик|pull-?up|chin-?up|push-?up|\bdips?\b|crunch|hanging|hyperextension|ab wheel/i.test(name);
const cap = (s: string) => {
  const t = s.trim().replace(/\s+/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
};

type Edit = GymSet & LiftTip;
type View = 'list' | 'edit' | 'manage';

export function WorkoutSheet({
  open,
  onClose,
  date,
  onChanged,
  manageOnly = false,
}: {
  open: boolean;
  onClose: () => void;
  date: string;
  onChanged?: (gym: GymSet[]) => void;
  /** Открыть сразу «Мои упражнения» (из настроек). */
  manageOnly?: boolean;
}) {
  const toast = useToast();
  const [data, setData] = useState<WorkoutDay | null>(null);
  const [view, setView] = useState<View>('list');
  const [edit, setEdit] = useState<Edit | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setEdit(null);
    setView(manageOnly ? 'manage' : 'list');
    api<WorkoutDay>(`/workouts?date=${date}`).then(setData, (e: Error) => toast(e.message));
  }, [open, date, manageOnly]);

  const update = (d: WorkoutDay) => {
    setData(d);
    onChanged?.(d.items.map(({ exercise, weight, reps, sets }) => ({ exercise, weight, reps, sets })));
  };

  const start = (name: string) => {
    haptic.select();
    const done = data?.items.find((i) => i.exercise === name);
    if (done) {
      setEdit({ ...done });
    } else {
      const tip = data?.exercises.find((e) => e.name === name) ?? { last: null, next: null };
      setEdit({
        exercise: name,
        weight: tip.next?.weight ?? (bodyweight(name) ? 0 : 20),
        reps: tip.next?.reps ?? 8,
        sets: tip.last?.sets ?? 3,
        last: tip.last,
        next: tip.next,
      });
    }
    setView('edit');
  };

  const save = async () => {
    if (!edit) return;
    setSaving(true);
    try {
      update(await api<WorkoutDay>('/workouts', { method: 'PUT', body: { date, exercise: edit.exercise, weight: edit.weight, reps: edit.reps, sets: edit.sets } }));
      haptic.success();
      setEdit(null);
      setView('list');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: number) => {
    haptic.tap();
    try {
      update(await api<WorkoutDay>(`/workouts/${id}`, { method: 'DELETE' }));
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const saveMine = async (names: string[]) => {
    setSaving(true);
    try {
      update(await api<WorkoutDay>('/exercises', { method: 'PUT', body: { date, names } }));
      haptic.success();
      toast(tr('В списке {0} {1}', names.length, plural(names.length, tr('упражнение'), tr('упражнения'), tr('упражнений'))));
      if (manageOnly) onClose();
      else setView('list');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const doneNames = new Set(data?.items.map((i) => i.exercise));
  const rest = data?.exercises.filter((e) => !doneNames.has(e.name)) ?? [];
  const title = view === 'edit' && edit ? edit.exercise : view === 'manage' ? tr('Мои упражнения') : tr('Тренировка');

  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {!data && (
        <div className="row small muted">
          <Spinner /> {tr('Загружаю…')}</div>
      )}
      <AnimatePresence mode="wait" initial={false}>
        {data && view === 'edit' && edit && (
          <motion.div key="edit" className="col" style={{ gap: 12 }} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}>
            {edit.last ? (
              <div className="card col" style={{ background: 'var(--blue-soft)', gap: 4 }}>
                <span className="small muted" style={{ fontWeight: 700 }}>
                  {tr('В прошлый раз (')}{dateShort(edit.last.date)}): {setText(edit.last)}
                </span>
                {edit.next && <b style={{ color: 'var(--blue)' }}>{edit.next.text}</b>}
              </div>
            ) : (
              <div className="small muted">{tr('Запиши рабочий подход. В следующий раз подскажу, когда добавить вес.')}</div>
            )}
            <Stepper label={edit.weight === 0 ? tr('свой вес') : tr('рабочий вес')} value={edit.weight} step={2.5} min={0} max={300} format={w} suffix={edit.weight === 0 ? undefined : tr('кг')} onChange={(v) => setEdit({ ...edit, weight: v })} />
            <div className="row" style={{ gap: 8 }}>
              <div className="grow">
                <Stepper label={tr('повторов')} value={edit.reps} step={1} min={1} max={30} onChange={(v) => setEdit({ ...edit, reps: v })} />
              </div>
              <div className="grow">
                <Stepper label={tr('подходов')} value={edit.sets} step={1} min={1} max={10} onChange={(v) => setEdit({ ...edit, sets: v })} />
              </div>
            </div>
            <button className="btn btn-primary" disabled={saving} onClick={save}>
              {saving ? <Spinner /> : tr('Записать')}
            </button>
            <button className="btn btn-ghost" onClick={() => setView('list')}>
              {tr('Назад к списку')}</button>
          </motion.div>
        )}

        {data && view === 'manage' && (
          <motion.div key="manage" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}>
            <ManageList data={data} saving={saving} onSave={saveMine} onBack={manageOnly ? undefined : () => setView('list')} />
          </motion.div>
        )}

        {data && view === 'list' && (
          <motion.div key="list" className="col" style={{ gap: 12 }} initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 20 }}>
            {data.items.length > 0 && (
              <div className="col" style={{ gap: 6 }}>
                <AnimatePresence initial={false}>
                  {data.items.map((it) => (
                    <motion.div key={it.id} layout initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
                      <div className="meal" style={{ alignItems: 'center', cursor: 'pointer' }} onClick={() => start(it.exercise)} role="button" tabIndex={0} aria-label={tr('Изменить: {0}', it.exercise)}>
                        <span className="meal-status done" style={{ width: 36, height: 36 }}>
                          <I.check size={18} />
                        </span>
                        <div className="grow">
                          <b>{it.exercise}</b>
                          <div className="small muted num">{setText(it)}</div>
                        </div>
                        <button
                          aria-label={tr('Удалить {0}', it.exercise)}
                          onClick={(e) => {
                            e.stopPropagation();
                            remove(it.id);
                          }}
                          style={{ width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink3)' }}
                        >
                          <I.x size={16} />
                        </button>
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            )}

            {data.exercises.length === 0 ? (
              <div className="card col" style={{ background: 'var(--violet-soft)', gap: 10 }}>
                <b>{tr('Собери свой список')}</b>
                <div className="small muted">{tr('Выбери из каталога только то, что реально делаешь. Здесь будут только они, без лишнего.')}</div>
                <button className="btn btn-primary" style={{ background: 'var(--violet)' }} onClick={() => setView('manage')}>
                  <I.dumbbell /> {tr('Выбрать упражнения')}</button>
              </div>
            ) : (
              <>
                {data.items.length === 0 && <div className="small muted">{tr('Выбери упражнение и запиши рабочий вес. Мышцы растут, когда веса растут: я подскажу, когда добавить.')}</div>}
                {rest.length > 0 && (
                  <div className="col" style={{ gap: 8 }}>
                    <b>{data.items.length ? tr('Ещё упражнение') : tr('Мои упражнения')}</b>
                    <div className="col" style={{ gap: 6 }}>
                      {rest.map((e) => (
                        <button key={e.name} className="between card" style={{ padding: '12px 14px', borderRadius: 16, textAlign: 'left' }} onClick={() => start(e.name)}>
                          <span>
                            <b>{e.name}</b>
                            {e.next && <div className="tiny" style={{ color: 'var(--blue)', fontWeight: 700 }}>{e.next.text}</div>}
                          </span>
                          <I.plus size={18} />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <button className="btn btn-soft btn-sm" style={{ width: '100%' }} onClick={() => setView('manage')}>
                  <I.edit size={18} /> {tr('Изменить мой список')}</button>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </Sheet>
  );
}

// ---------- мои упражнения: каталог + своё ----------
function ManageList({ data, saving, onSave, onBack }: { data: WorkoutDay; saving: boolean; onSave: (names: string[]) => void; onBack?: () => void }) {
  const [picked, setPicked] = useState<string[]>(() => data.exercises.map((e) => e.name));
  const [q, setQ] = useState('');
  const has = new Set(picked);
  const toggle = (name: string) => {
    haptic.select();
    setPicked((l) => (l.includes(name) ? l.filter((x) => x !== name) : [...l, name]));
  };

  const all = useMemo(() => new Set(data.catalog.flatMap((g) => g.items)), [data.catalog]);
  const query = q.trim().toLowerCase();
  const groups = data.catalog.map((g) => ({ ...g, items: query ? g.items.filter((x) => x.toLowerCase().includes(query)) : g.items })).filter((g) => g.items.length);
  // Своё: то, что в списке, но не из каталога (раньше вписал руками).
  const own = picked.filter((x) => !all.has(x));
  const newName = cap(q);
  const canAdd = newName.length >= 2 && ![...all, ...picked].some((x) => x.toLowerCase() === newName.toLowerCase());
  const changed = picked.join('|') !== data.exercises.map((e) => e.name).join('|');

  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="small muted">{tr('Отметь, что делаешь. Что не делаешь — сними, и оно пропадёт из тренировки. История записей не удалится.')}</div>

      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!canAdd) return;
          setPicked((l) => [...l, newName]);
          setQ('');
          haptic.success();
        }}
      >
        <input value={q} maxLength={40} placeholder={tr('Найти или вписать своё')} aria-label={tr('Найти или вписать своё упражнение')} onChange={(e) => setQ(e.target.value)} />
      </form>
      {canAdd && (
        <button
          className="between card"
          style={{ padding: '12px 14px', borderRadius: 16, textAlign: 'left', background: 'var(--violet-soft)' }}
          onClick={() => {
            setPicked((l) => [...l, newName]);
            setQ('');
            haptic.success();
          }}
        >
          <span>
            {tr('Добавить своё:')}{' '}<b>{newName}</b>
          </span>
          <I.plus size={18} />
        </button>
      )}

      {own.length > 0 && !query && (
        <ExGroup name={tr('Своё')} items={own} has={has} onToggle={toggle} />
      )}
      {groups.map((g) => (
        <ExGroup key={g.name} name={g.name} items={g.items} has={has} onToggle={toggle} />
      ))}
      {query && !groups.length && !canAdd && <div className="small muted">{tr('Ничего не нашлось.')}</div>}

      <div style={{ position: 'sticky', bottom: 0, paddingTop: 8, background: 'linear-gradient(transparent, var(--bg) 30%)' }} className="col">
        <button className="btn btn-primary" disabled={saving || !changed} onClick={() => onSave(picked)}>
          {saving ? <Spinner /> : tr('Сохранить: {0} {1}', picked.length, plural(picked.length, tr('упражнение'), tr('упражнения'), tr('упражнений')))}
        </button>
        {onBack && (
          <button className="btn btn-ghost" onClick={onBack}>
            {tr('Назад')}</button>
        )}
      </div>
    </div>
  );
}

function ExGroup({ name, items, has, onToggle }: { name: string; items: string[]; has: Set<string>; onToggle: (n: string) => void }) {
  const count = items.filter((x) => has.has(x)).length;
  return (
    <section className="col" style={{ gap: 6 }} aria-label={name}>
      <div className="between">
        <b className="small" style={{ color: 'var(--ink2)' }}>{name}</b>
        {count > 0 && <span className="tiny" style={{ fontWeight: 800, color: 'var(--violet)' }}>{tr('выбрано')}{' '}{count}</span>}
      </div>
      <div className="col" style={{ gap: 6 }}>
        {items.map((x) => {
          const on = has.has(x);
          return (
            <button key={x} className={`pick-opt ${on ? 'on' : ''}`} style={{ minHeight: 50 }} aria-pressed={on} onClick={() => onToggle(x)}>
              <b style={{ fontWeight: on ? 800 : 700 }}>{x}</b>
              <span className="pick-check" style={{ background: on ? 'var(--blue)' : 'transparent', boxShadow: on ? 'none' : 'inset 0 0 0 2px var(--line)', color: '#fff' }}>
                {on && <I.check size={16} />}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
