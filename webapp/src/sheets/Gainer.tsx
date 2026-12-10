// Свой рецепт (коктейль, каша, гейнер): выбираешь продукты и граммы, сразу видишь калории и белок.
import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, type Ingredient, type Recipe } from '../api';
import { fmt } from '../format';
import { haptic } from '../tg';
import { CountUp, I, Sheet, Spinner, useToast } from '../ui';
import { DEC, tr } from '../i18n';

let ingredientsCache: Promise<Ingredient[]> | null = null;
export const loadIngredients = () => (ingredientsCache ??= api<Ingredient[]>('/ingredients').catch((e) => {
  ingredientsCache = null;
  throw e;
}));

type Line = { id: string; grams: number };

export function totals(lines: Line[], all: Ingredient[]) {
  const t = { kcal: 0, protein: 0, fat: 0, carbs: 0, grams: 0 };
  for (const l of lines) {
    const i = all.find((x) => x.id === l.id);
    if (!i) continue;
    const k = l.grams / 100;
    t.kcal += i.kcal * k;
    t.protein += i.protein * k;
    t.fat += i.fat * k;
    t.carbs += i.carbs * k;
    t.grams += l.grams;
  }
  return t;
}

function unitText(i: Ingredient, grams: number) {
  if (!i.unit) return '';
  const n = Math.round((grams / i.unit.grams) * 10) / 10;
  return `≈ ${String(n).replace('.', DEC)} ${i.unit.label}`;
}

export function GainerSheet({ open, onClose, recipe, onSaved }: { open: boolean; onClose: () => void; recipe: Recipe | null; onSaved: () => void }) {
  const toast = useToast();
  const [all, setAll] = useState<Ingredient[]>([]);
  const [name, setName] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    loadIngredients().then(setAll, (e: Error) => toast(e.message));
    setName(recipe?.name ?? tr('Мой рецепт'));
    setLines(recipe?.ingredients ?? [{ id: 'milk', grams: 400 }, { id: 'banana', grams: 120 }, { id: 'oats', grams: 50 }]);
  }, [open, recipe]);

  const t = useMemo(() => totals(lines, all), [lines, all]);
  const unused = all.filter((i) => !lines.some((l) => l.id === i.id));

  const setGrams = (id: string, grams: number) => setLines((ls) => ls.map((l) => (l.id === id ? { ...l, grams: Math.max(1, Math.min(2000, grams)) } : l)));

  const save = async () => {
    setSaving(true);
    try {
      const payload = { name: name.trim() || tr('Мой рецепт'), ingredients: lines };
      if (recipe) await api(`/recipes/${recipe.id}`, { method: 'PUT', body: payload });
      else await api('/recipes', { body: payload });
      haptic.success();
      toast(tr('Рецепт сохранён в «Моё»'));
      onSaved();
      onClose();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!recipe) return;
    await api(`/recipes/${recipe.id}`, { method: 'DELETE' });
    toast(tr('Удалил'));
    onSaved();
    onClose();
  };

  return (
    <Sheet open={open} onClose={onClose} title={recipe ? tr('Свой рецепт') : tr('Собрать рецепт')}>
      <label>
        <span className="label">{tr('Название')}</span>
        <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      </label>

      <div className="row" style={{ gap: 8 }}>
        <div className="card grow" style={{ background: 'var(--orange-soft)', padding: 14 }}>
          <div className="tiny" style={{ fontWeight: 800, color: 'var(--orange)' }}>{tr('Калории')}</div>
          <div style={{ fontSize: 26, fontWeight: 900 }}><CountUp value={t.kcal} duration={0.4} /></div>
        </div>
        <div className="card grow" style={{ background: 'var(--violet-soft)', padding: 14 }}>
          <div className="tiny" style={{ fontWeight: 800, color: 'var(--violet)' }}>{tr('Белок')}</div>
          <div style={{ fontSize: 26, fontWeight: 900 }}><CountUp value={t.protein} duration={0.4} /> {tr('г')}</div>
        </div>
      </div>
      <div className="tiny muted num" style={{ marginTop: -6 }}>
        {tr('Жиры')}{' '}{Math.round(t.fat)} {tr('г, углеводы')}{' '}{Math.round(t.carbs)} {tr('г, объём ≈')}{' '}{fmt(t.grams)} {tr('г')}</div>

      <div className="col" style={{ gap: 8 }}>
        <AnimatePresence initial={false}>
          {lines.map((l) => {
            const i = all.find((x) => x.id === l.id);
            if (!i) return null;
            const step = i.unit && i.unit.grams <= 60 ? i.unit.grams : 10;
            return (
              <motion.div key={l.id} layout initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, height: 0 }} className="meal" style={{ alignItems: 'center', padding: 10 }}>
                <div className="grow">
                  <b>{i.name}</b>
                  <div className="tiny muted">
                    {fmt((i.kcal * l.grams) / 100)} {tr('ккал')}{' '}{unitText(i, l.grams)}
                  </div>
                </div>
                <div className="row" style={{ gap: 4 }}>
                  <button className="icon-btn" style={{ background: 'var(--card)', width: 36, height: 36 }} aria-label={tr('{0}: меньше', i.name)} onClick={() => setGrams(l.id, l.grams - step)}>
                    <I.minus size={18} />
                  </button>
                  <span className="num" style={{ minWidth: 52, textAlign: 'center', fontWeight: 800 }}>{Math.round(l.grams)} {tr('г')}</span>
                  <button className="icon-btn" style={{ background: 'var(--card)', width: 36, height: 36 }} aria-label={tr('{0}: больше', i.name)} onClick={() => setGrams(l.id, l.grams + step)}>
                    <I.plus size={18} />
                  </button>
                  <button aria-label={tr('Убрать {0}', i.name)} style={{ width: 32, height: 36, color: 'var(--ink3)', display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => setLines((ls) => ls.filter((x) => x.id !== l.id))}>
                    <I.x size={16} />
                  </button>
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>

      {unused.length > 0 && (
        <div>
          <span className="label">{tr('Добавить')}</span>
          <div className="chips" style={{ flexWrap: 'wrap' }}>
            {unused.map((i) => (
              <button key={i.id} className="chip" onClick={() => { haptic.select(); setLines((ls) => [...ls, { id: i.id, grams: i.defaultGrams }]); }}>
                <I.plus size={14} /> {i.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <button className="btn btn-primary" disabled={!lines.length || saving} onClick={save}>
        {saving ? <Spinner /> : tr('Сохранить')}
      </button>
      {recipe && (
        <button className="btn btn-danger" onClick={remove}>
          {tr('Удалить рецепт')}</button>
      )}
    </Sheet>
  );
}
