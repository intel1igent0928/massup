// Шторка «прошлый день» из календаря: исправить отметки задним числом и дописать забытую еду.
import { useCallback, useEffect, useState } from 'react';
import { api, type Day, type TodayData } from '../api';
import { dateLong, fmt } from '../format';
import { Bar, ErrorBox, I, Sheet, Spinner } from '../ui';
import { MealList, useDayActions } from '../components/Meals';
import { AddFoodSheet } from './AddFood';
import { tr } from '../i18n';

export function DaySheet({ date, onClose, aiEnabled }: { date: string | null; onClose: (changed: boolean) => void; aiEnabled: boolean }) {
  const [day, setDayState] = useState<Day | null>(null);
  const [err, setErr] = useState('');
  const [changed, setChanged] = useState(false);
  const [foodFor, setFoodFor] = useState<{ slotId: number | null } | null>(null);

  const load = useCallback(() => {
    if (!date) return;
    setErr('');
    api<TodayData>(`/today?date=${date}`).then((r) => setDayState(r.day), (e: Error) => setErr(e.message));
  }, [date]);
  useEffect(() => {
    setDayState(null);
    setChanged(false);
    load();
  }, [load]);

  const setDay = useCallback((d: Day) => {
    setDayState(d);
    setChanged(true);
  }, []);
  const actions = useDayActions(day, setDay, load);
  const close = () => onClose(changed);

  return (
    <Sheet open={date !== null} onClose={close} title={date ? dateLong(date) : ''}>
      {err && <ErrorBox text={err} onRetry={load} />}
      {!day && !err && (
        <div className="row small muted">
          <Spinner /> {tr('Загружаю…')}</div>
      )}
      {day && (
        <>
          <div className="card col" style={{ gap: 8, background: 'var(--card)', border: '1.5px solid var(--line)' }}>
            <div className="between num" style={{ fontWeight: 800 }}>
              <span>{fmt(day.eaten.kcal)} {tr('из')}{' '}{fmt(day.norm.kcal)} {tr('ккал')}</span>
              <span className="muted">{tr('белок')}{' '}{day.eaten.protein} {tr('г')}</span>
            </div>
            <Bar value={day.eaten.kcal} max={day.norm.kcal} color="var(--orange)" track="var(--orange-soft)" />
          </div>
          <div className="small muted">{tr('Забыл отметить? Нажми на кружок: поел или пропустил. Или добавь, что ел.')}</div>
          <MealList day={day} nextId={null} actions={actions} onOpen={(slotId) => setFoodFor({ slotId })} />
          <button className="btn btn-ghost" onClick={() => setFoodFor({ slotId: null })}>
            <I.plus /> {tr('Добавить еду за этот день')}</button>
          <AddFoodSheet open={foodFor !== null} onClose={() => setFoodFor(null)} date={day.date} slots={day.slots} initialSlotId={foodFor?.slotId ?? null} aiEnabled={aiEnabled} onDay={setDay} />
        </>
      )}
    </Sheet>
  );
}
