// Приём пищи со статусом и списком еды. Общий для «Сегодня» и правки прошлых дней из календаря.
import { useCallback } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, type Day, type DaySlot, type FoodEntry, type SlotStatus } from '../api';
import { fmt } from '../format';
import { haptic } from '../tg';
import { I, useToast } from '../ui';
import { tr } from '../i18n';

const NEXT_STATUS: Record<SlotStatus, SlotStatus> = { pending: 'done', done: 'missed', missed: 'pending' };
const STATUS_LABEL: Record<SlotStatus, string> = { pending: tr('не отмечен'), done: tr('поел'), missed: tr('пропустил') };

export function FoodLine({ f, onDelete }: { f: FoodEntry; onDelete: (id: number) => void }) {
  return (
    <motion.div layout initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="food-line">
      <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {f.name}
        {f.grams ? <span className="muted">, {Math.round(f.grams)} {tr('г')}</span> : null}
      </span>
      <span className="num muted" style={{ fontWeight: 700 }}>{fmt(f.kcal)}</span>
      <button
        aria-label={tr('Удалить {0}', f.name)}
        onClick={(e) => {
          e.stopPropagation();
          onDelete(f.id);
        }}
        style={{ width: 32, height: 32, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ink3)' }}
      >
        <I.x size={16} />
      </button>
    </motion.div>
  );
}

export function MealRow({ slot, isNext, onStatus, onOpen, onDelete }: { slot: DaySlot; isNext: boolean; onStatus: (s: SlotStatus) => void; onOpen: () => void; onDelete: (id: number) => void }) {
  const hasFood = slot.food.length > 0;
  const kcal = hasFood ? slot.food.reduce((a, f) => a + f.kcal, 0) : slot.planKcal;
  return (
    <motion.div
      layout
      className="meal"
      style={{ boxShadow: isNext ? 'inset 0 0 0 2px var(--blue)' : undefined, background: isNext ? 'var(--blue-soft)' : undefined, cursor: 'pointer' }}
      onClick={onOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === 'Enter' && onOpen()}
      aria-label={tr('{0} в {1}: добавить еду', slot.name, slot.time)}
    >
      <motion.button
        whileTap={{ scale: 0.85 }}
        className={`meal-status ${slot.status}`}
        disabled={hasFood}
        style={{ opacity: 1 }}
        aria-label={tr('{0}: {1}. Нажми, чтобы отметить', slot.name, STATUS_LABEL[slot.status])}
        onClick={(e) => {
          e.stopPropagation();
          onStatus(NEXT_STATUS[slot.status]);
        }}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.span key={slot.status} initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.4, opacity: 0 }} transition={{ type: 'spring', stiffness: 500, damping: 25 }} style={{ display: 'flex' }}>
            {slot.status === 'done' ? <I.check size={22} /> : slot.status === 'missed' ? <I.x size={20} /> : <span className="tiny num" style={{ fontWeight: 800 }}>{slot.time}</span>}
          </motion.span>
        </AnimatePresence>
      </motion.button>
      <div className="grow">
        <div className="between">
          <div className="row" style={{ gap: 8 }}>
            <b style={{ fontSize: 17 }}>{slot.name}</b>
            {isNext && <span className="pill" style={{ background: 'var(--blue)', color: '#fff', padding: '2px 8px', fontSize: 12 }}>{tr('сейчас')}</span>}
          </div>
          <span className="num" style={{ fontWeight: 800, color: hasFood ? 'var(--ink)' : 'var(--ink3)' }}>
            {fmt(kcal)} <span className="tiny">{tr('ккал')}</span>
          </span>
        </div>
        {!hasFood && (
          <div className="small muted" style={{ marginTop: 2 }}>
            {slot.status === 'missed' ? tr('Пропущен. Доберём на следующем.') : slot.planText || tr('Нажми, чтобы добавить еду')}
          </div>
        )}
        <AnimatePresence initial={false}>
          {slot.food.map((f) => (
            <FoodLine key={f.id} f={f} onDelete={onDelete} />
          ))}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}

/** Отметить приём или удалить еду: сразу меняем на экране, потом сохраняем. */
export function useDayActions(day: Day | null, setDay: (d: Day) => void, reload: () => void) {
  const toast = useToast();
  const setStatus = useCallback(
    async (slot: DaySlot, status: SlotStatus) => {
      if (!day) return;
      haptic.tap();
      if (status === 'done') haptic.success();
      setDay({ ...day, slots: day.slots.map((s) => (s.id === slot.id ? { ...s, status } : s)) });
      try {
        setDay(await api<Day>(`/slots/${slot.id}/status`, { body: { date: day.date, status } }));
      } catch (e) {
        toast((e as Error).message);
        reload();
      }
    },
    [day, setDay, reload, toast],
  );
  const deleteFood = useCallback(
    async (id: number) => {
      haptic.tap();
      try {
        setDay(await api<Day>(`/food/${id}`, { method: 'DELETE' }));
      } catch (e) {
        toast((e as Error).message);
      }
    },
    [setDay, toast],
  );
  return { setStatus, deleteFood };
}

/** Список приёмов дня + «Без приёма». */
export function MealList({ day, nextId, onOpen, actions }: { day: Day; nextId: number | null; onOpen: (slotId: number) => void; actions: ReturnType<typeof useDayActions> }) {
  return (
    <>
      {day.slots.map((s) => (
        <MealRow key={s.id} slot={s} isNext={s.id === nextId} onStatus={(st) => actions.setStatus(s, st)} onOpen={() => onOpen(s.id)} onDelete={actions.deleteFood} />
      ))}
      {day.extra.length > 0 && (
        <div className="meal" style={{ flexDirection: 'column', gap: 4 }}>
          <b>{tr('Без приёма')}</b>
          <AnimatePresence initial={false}>
            {day.extra.map((f) => (
              <FoodLine key={f.id} f={f} onDelete={actions.deleteFood} />
            ))}
          </AnimatePresence>
        </div>
      )}
      {day.slots.length === 0 && <div className="card small muted">{tr('Приёмов пищи нет. Добавь их в настройках.')}</div>}
    </>
  );
}
