// Шторка «Добавить еду»: написать словами или сфоткать (считает ИИ), либо выбрать из «Моего».
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, type Day, type DaySlot, type Favorite, type FoodAnalysis, type FoodItem, type Recipe } from '../api';
import { fmt } from '../format';
import { fileToDataUrl } from '../img';
import { haptic } from '../tg';
import { I, Segmented, Sheet, Spinner, useToast } from '../ui';
import { GainerSheet } from './Gainer';
import { DEC, tr } from '../i18n';

type Mode = 'text' | 'photo' | 'mine';
export type Item = { name: string; grams: number; kcal: number; protein: number; fat: number; carbs: number };

const r1 = (n: number) => Math.round(n * 10) / 10;
const sum = (items: { kcal: number; protein: number }[]) => items.reduce((a, i) => ({ kcal: a.kcal + i.kcal, protein: a.protein + i.protein }), { kcal: 0, protein: 0 });
const numIn = (v: string) => Math.max(0, Number(v.replace(',', '.')) || 0);

// ---------- редактируемая строка результата ИИ ----------
export function ItemRow({ item, onChange, onRemove }: { item: Item; onChange: (i: Item) => void; onRemove: () => void }) {
  const setGrams = (g: number) => {
    // Меняешь граммы — калории и БЖУ пересчитываются пропорционально.
    const k = item.grams > 0 ? g / item.grams : 1;
    onChange(item.grams > 0 ? { name: item.name, grams: g, kcal: item.kcal * k, protein: item.protein * k, fat: item.fat * k, carbs: item.carbs * k } : { ...item, grams: g });
  };
  const field = { border: 0, background: 'var(--card)', padding: '8px 10px', fontSize: 15, borderRadius: 10, textAlign: 'center' as const };
  return (
    <motion.div layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0, marginTop: -8 }} className="card col" style={{ padding: 12, gap: 8 }}>
      <div className="row">
        <input aria-label={tr('Название')} value={item.name} onChange={(e) => onChange({ ...item, name: e.target.value })} style={{ ...field, textAlign: 'left', fontWeight: 800, background: 'transparent', padding: 0 }} />
        <button aria-label={tr('Убрать {0}', item.name)} onClick={onRemove} style={{ width: 32, height: 32, color: 'var(--ink3)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <I.x size={18} />
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
        {[
          [tr('граммы'), Math.round(item.grams), (v: number) => setGrams(v)],
          [tr('ккал'), Math.round(item.kcal), (v: number) => onChange({ ...item, kcal: v })],
          [tr('белок, г'), r1(item.protein), (v: number) => onChange({ ...item, protein: v })],
        ].map(([label, value, set]) => (
          <label key={label as string} style={{ textAlign: 'center' }}>
            <input className="num" inputMode="decimal" value={String(value).replace('.', DEC)} onChange={(e) => (set as (v: number) => void)(numIn(e.target.value))} style={field} />
            <span className="tiny muted">{label as string}</span>
          </label>
        ))}
      </div>
    </motion.div>
  );
}

export function AddFoodSheet({ open, onClose, date, slots, initialSlotId, aiEnabled, onDay }: { open: boolean; onClose: () => void; date: string; slots: DaySlot[]; initialSlotId: number | null; aiEnabled: boolean; onDay: (d: Day) => void }) {
  const toast = useToast();
  const [mode, setMode] = useState<Mode>('text');
  const [slotId, setSlotId] = useState<number | null>(null);

  // ИИ
  const [text, setText] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<Item[] | null>(null);
  const [meta, setMeta] = useState<Pick<FoodAnalysis, 'kcal_min' | 'kcal_max' | 'question' | 'comment'> | null>(null);
  const [answer, setAnswer] = useState('');
  const [saveFav, setSaveFav] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // «Моё»
  const [favs, setFavs] = useState<Favorite[] | null>(null);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [portion, setPortion] = useState(1);
  const [added, setAdded] = useState({ count: 0, kcal: 0 });
  const [gainer, setGainer] = useState<{ recipe: Recipe | null } | null>(null);
  const [manual, setManual] = useState<null | { name: string; grams: string; kcal: string; protein: string; fat: string; carbs: string; fav: boolean }>(null);

  const loadMine = () => {
    api<Favorite[]>('/favorites').then(setFavs, (e: Error) => toast(e.message));
    api<Recipe[]>('/recipes').then(setRecipes, () => {});
  };

  useEffect(() => {
    if (!open) return;
    setMode(aiEnabled ? 'text' : 'mine');
    setSlotId(initialSlotId);
    setText('');
    setImage(null);
    setItems(null);
    setMeta(null);
    setAnswer('');
    setSaveFav(false);
    setPortion(1);
    setAdded({ count: 0, kcal: 0 });
    setManual(null);
    loadMine();
  }, [open]);

  const slotName = slots.find((s) => s.id === slotId)?.name;

  async function write(list: FoodItem[], source: string) {
    const day = await api<Day>('/food', { body: { date, slotId, items: list, source } });
    onDay(day);
    return sum(list);
  }

  // ---------- ИИ ----------
  const analyze = async (prompt: string, withImage: boolean) => {
    setBusy(true);
    try {
      const r = await api<FoodAnalysis>('/ai/food', { body: { text: prompt || undefined, image: withImage && image ? image : undefined } });
      if (!r.is_food || !r.items.length) {
        toast(tr('Не вижу тут еды. Опиши словами, что съел.'));
        haptic.error();
        return;
      }
      setItems(r.items.map((i) => ({ ...i })));
      setMeta({ kcal_min: r.kcal_min, kcal_max: r.kcal_max, question: r.question, comment: r.comment });
      setAnswer('');
      haptic.success();
    } catch (e) {
      toast((e as Error).message);
      haptic.error();
    } finally {
      setBusy(false);
    }
  };

  const refine = () => {
    if (!items || !answer.trim()) return;
    const was = items.map((i) => tr('{0} {1} г', i.name, Math.round(i.grams))).join(', ');
    void analyze(tr('Прошлая оценка: {0}. Уточнение: {1}', was, answer.trim()).slice(0, 500), false);
  };

  const saveAi = async () => {
    if (!items?.length) return;
    setBusy(true);
    try {
      const list = items.map((i) => ({ ...i, grams: Math.round(i.grams), kcal: Math.round(i.kcal) }));
      const t = await write(list, 'ai');
      if (saveFav) await Promise.all(list.map((i) => api('/favorites', { body: i })));
      haptic.success();
      toast(tr('Записал +{0} ккал{1}', fmt(t.kcal), slotName ? tr(' в «{0}»', slotName) : ''));
      onClose();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // ---------- «Моё» ----------
  const addOne = async (item: FoodItem, source: string) => {
    haptic.tap();
    try {
      const scaled = { ...item, grams: item.grams ? Math.round(item.grams * portion) : null, kcal: Math.round(item.kcal * portion), protein: r1(item.protein * portion), fat: r1(item.fat * portion), carbs: r1(item.carbs * portion) };
      const t = await write([scaled], source);
      setAdded((a) => ({ count: a.count + 1, kcal: a.kcal + t.kcal }));
      haptic.success();
      toast(tr('{0}: +{1} ккал', item.name, fmt(t.kcal)));
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const addFav = (f: Favorite) => {
    void api(`/favorites/${f.id}/use`, { body: {} }).catch(() => {});
    void addOne(f, 'favorite');
  };

  const addRecipe = (r: Recipe) => {
    const grams = r.ingredients.reduce((a, l) => a + l.grams, 0);
    void addOne({ name: r.name, grams, kcal: r.kcal, protein: r.protein, fat: r.fat, carbs: r.carbs }, 'recipe');
  };

  const deleteFav = async (f: Favorite) => {
    setFavs((l) => l?.filter((x) => x.id !== f.id) ?? null);
    await api(`/favorites/${f.id}`, { method: 'DELETE' }).catch(() => loadMine());
  };

  const saveManual = async () => {
    if (!manual) return;
    const item = { name: manual.name.trim(), grams: numIn(manual.grams) || null, kcal: numIn(manual.kcal), protein: numIn(manual.protein), fat: numIn(manual.fat), carbs: numIn(manual.carbs) };
    try {
      if (manual.fav) {
        const f = await api<Favorite>('/favorites', { body: item });
        setFavs((l) => [f, ...(l ?? [])]);
      }
      const t = await write([item], 'manual');
      setAdded((a) => ({ count: a.count + 1, kcal: a.kcal + t.kcal }));
      haptic.success();
      toast(tr('{0}: +{1} ккал', item.name, fmt(t.kcal)));
      setManual(null);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const total = items ? sum(items) : null;

  return (
    <Sheet open={open} onClose={onClose} title={tr('Добавить еду')}>
      {/* Куда записать */}
      <div>
        <span className="label">{tr('Куда записать')}</span>
        <div className="chips">
          {slots.map((s) => (
            <button key={s.id} className={`chip ${slotId === s.id ? 'on' : ''}`} onClick={() => { haptic.select(); setSlotId(s.id); }}>
              {s.name}
            </button>
          ))}
          <button className={`chip ${slotId === null ? 'on' : ''}`} onClick={() => { haptic.select(); setSlotId(null); }}>
            {tr('Без приёма')}</button>
        </div>
      </div>

      {aiEnabled ? (
        !items && (
          <Segmented
            id="food-mode"
            value={mode}
            onChange={(m) => { haptic.select(); setMode(m); }}
            options={[
              { value: 'text', label: <><I.spark size={16} /> {tr('Написать')}</> },
              { value: 'photo', label: <><I.camera size={16} /> {tr('Фото')}</> },
              { value: 'mine', label: <><I.star size={16} /> {tr('Моё')}</> },
            ]}
          />
        )
      ) : (
        <div className="card small" style={{ background: 'var(--yellow-soft)' }}>
          {tr('ИИ пока не подключён, поэтому по фото и тексту считать не могу. Выбирай из «Моего» или введи вручную.')}</div>
      )}

      {/* ---------- ИИ думает ---------- */}
      {busy && !items && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="card row" style={{ background: 'var(--violet-soft)', color: 'var(--violet)', fontWeight: 800 }}>
          <Spinner /> {tr('Считаю калории…')}</motion.div>
      )}

      {/* ---------- результат ИИ ---------- */}
      {items && meta && total && (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="col" style={{ gap: 10 }}>
          <div className="card" style={{ background: 'var(--orange-soft)' }}>
            <div className="between" style={{ alignItems: 'baseline' }}>
              <span style={{ fontSize: 30, fontWeight: 900 }} className="num">≈ {fmt(total.kcal)} <span style={{ fontSize: 16 }}>{tr('ккал')}</span></span>
              <span className="pill" style={{ background: 'var(--card)', color: 'var(--violet)' }}>{tr('белок')}{' '}{Math.round(total.protein)} {tr('г')}</span>
            </div>
            <div className="small muted">{tr('Разброс')}{' '}{fmt(meta.kcal_min)}–{fmt(meta.kcal_max)} {tr('ккал. Поправь граммы, если знаешь точнее.')}</div>
          </div>
          {meta.comment && <div className="small" style={{ color: 'var(--ink2)' }}>{meta.comment}</div>}
          <AnimatePresence initial={false}>
            {items.map((it, k) => (
              <ItemRow key={k} item={it} onChange={(n) => setItems(items.map((x, j) => (j === k ? n : x)))} onRemove={() => setItems(items.filter((_, j) => j !== k))} />
            ))}
          </AnimatePresence>
          {meta.question && (
            <div className="card col" style={{ background: 'var(--yellow-soft)', gap: 8 }}>
              <b className="small">{meta.question}</b>
              <div className="row">
                <input value={answer} placeholder={tr('Ответ')} maxLength={200} onChange={(e) => setAnswer(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && refine()} />
                <button className="btn btn-sm btn-ghost" style={{ background: 'var(--card)' }} disabled={!answer.trim() || busy} onClick={refine}>
                  {busy ? <Spinner /> : tr('Пересчитать')}
                </button>
              </div>
            </div>
          )}
          <button className={`chip ${saveFav ? 'on' : ''}`} style={{ alignSelf: 'flex-start' }} onClick={() => { haptic.select(); setSaveFav((v) => !v); }} aria-pressed={saveFav}>
            <I.star size={16} /> {tr('Запомнить в «Моё»')}</button>
          <button className="btn btn-primary" disabled={!items.length || busy} onClick={saveAi}>
            {busy ? <Spinner /> : slotName ? tr('Записать в «{0}»', slotName) : tr('Записать')}
          </button>
          <button className="link small" style={{ alignSelf: 'center', padding: 8 }} onClick={() => { setItems(null); setMeta(null); }}>
            {tr('Начать заново')}</button>
        </motion.div>
      )}

      {/* ---------- написать ---------- */}
      {aiEnabled && !items && !busy && mode === 'text' && (
        <div className="col">
          <textarea
            value={text}
            autoFocus
            maxLength={400}
            placeholder={tr('Например: тарелка плова, 2 куска нона и чай с сахаром')}
            onChange={(e) => setText(e.target.value)}
          />
          <button className="btn btn-primary" disabled={!text.trim()} onClick={() => analyze(text.trim(), false)}>
            <I.spark /> {tr('Посчитать')}</button>
        </div>
      )}

      {/* ---------- фото ---------- */}
      {aiEnabled && !items && !busy && mode === 'photo' && (
        <div className="col">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                setImage(await fileToDataUrl(f));
              } catch (err) {
                toast((err as Error).message);
              }
            }}
          />
          {image ? (
            <div style={{ position: 'relative' }}>
              <img src={image} alt={tr('Фото еды')} style={{ width: '100%', maxHeight: 260, objectFit: 'cover', borderRadius: 20, display: 'block' }} />
              <button className="icon-btn" aria-label={tr('Убрать фото')} style={{ position: 'absolute', top: 10, right: 10, background: 'var(--card)' }} onClick={() => setImage(null)}>
                <I.x size={18} />
              </button>
            </div>
          ) : (
            <motion.button
              whileTap={{ scale: 0.98 }}
              onClick={() => fileRef.current?.click()}
              style={{ height: 170, borderRadius: 22, border: '2px dashed var(--line)', background: 'var(--surface)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, color: 'var(--ink2)', fontWeight: 800 }}
            >
              <span style={{ width: 56, height: 56, borderRadius: 18, background: 'var(--blue-soft)', color: 'var(--blue)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <I.camera size={28} />
              </span>
              {tr('Сфоткать тарелку или выбрать фото')}</motion.button>
          )}
          <input value={text} maxLength={200} placeholder={tr('Подсказка, если нужно: «это половина порции»')} onChange={(e) => setText(e.target.value)} />
          <button className="btn btn-primary" disabled={!image} onClick={() => analyze(text.trim(), true)}>
            <I.spark /> {tr('Посчитать по фото')}</button>
        </div>
      )}

      {/* ---------- моё ---------- */}
      {!items && !busy && mode === 'mine' && (
        <div className="col" style={{ gap: 14 }}>
          <div className="row">
            <span className="small muted" style={{ fontWeight: 700 }}>{tr('Порция')}</span>
            <div className="chips">
              {[0.5, 1, 1.5, 2].map((p) => (
                <button key={p} className={`chip ${portion === p ? 'on' : ''}`} onClick={() => { haptic.select(); setPortion(p); }}>
                  ×{String(p).replace('.', DEC)}
                </button>
              ))}
            </div>
          </div>

          <div className="col" style={{ gap: 8 }}>
            <div className="between">
              <b>{tr('Свои рецепты')}</b>
              <button className="link small" onClick={() => setGainer({ recipe: null })}>{tr('Собрать')}</button>
            </div>
            {recipes.map((r) => (
              <motion.div key={r.id} whileTap={{ scale: 0.98 }} className="meal" style={{ background: 'var(--orange-soft)', alignItems: 'center', cursor: 'pointer' }} onClick={() => addRecipe(r)} role="button" aria-label={tr('Добавить {0}', r.name)}>
                <span style={{ width: 40, height: 40, borderRadius: 14, background: 'var(--card)', color: 'var(--orange)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <I.cup />
                </span>
                <div className="grow">
                  <b>{r.name}</b>
                  <div className="small muted num">{fmt(r.kcal * portion)} {tr('ккал, белок')}{' '}{Math.round(r.protein * portion)} {tr('г')}</div>
                </div>
                <button className="icon-btn" style={{ background: 'var(--card)', width: 38, height: 38 }} aria-label={tr('Изменить {0}', r.name)} onClick={(e) => { e.stopPropagation(); setGainer({ recipe: r }); }}>
                  <I.edit size={18} />
                </button>
              </motion.div>
            ))}
            {!recipes.length && <div className="small muted">{tr('Пока нет. Собери из продуктов свой коктейль, кашу или гейнер, и он будет считаться одним нажатием.')}</div>}
          </div>

          <div className="col" style={{ gap: 8 }}>
            <div className="between">
              <b>{tr('Частая еда')}</b>
              {!manual && (
                <button className="link small" onClick={() => setManual({ name: '', grams: '', kcal: '', protein: '', fat: '', carbs: '', fav: true })}>
                  {tr('Ввести вручную')}</button>
              )}
            </div>

            <AnimatePresence>
              {manual && (
                <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} style={{ overflow: 'hidden' }}>
                  <div className="card col" style={{ gap: 10 }}>
                    <input placeholder={tr('Название, например «Сомса»')} value={manual.name} maxLength={120} onChange={(e) => setManual({ ...manual, name: e.target.value })} />
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                      {(
                        [
                          ['grams', tr('граммы')],
                          ['kcal', tr('ккал')],
                          ['protein', tr('белок')],
                          ['fat', tr('жиры')],
                          ['carbs', tr('углеводы')],
                        ] as const
                      ).map(([k, label]) => (
                        <label key={k}>
                          <input inputMode="decimal" className="num" value={manual[k]} onChange={(e) => setManual({ ...manual, [k]: e.target.value.replace(/[^\d.,]/g, '') })} style={{ textAlign: 'center', padding: '10px 6px' }} />
                          <span className="tiny muted" style={{ display: 'block', textAlign: 'center' }}>{label}</span>
                        </label>
                      ))}
                    </div>
                    <button className={`chip ${manual.fav ? 'on' : ''}`} style={{ alignSelf: 'flex-start' }} aria-pressed={manual.fav} onClick={() => setManual({ ...manual, fav: !manual.fav })}>
                      <I.star size={16} /> {tr('Запомнить')}</button>
                    <div className="row">
                      <button className="btn btn-sm btn-ghost" style={{ background: 'var(--card)' }} onClick={() => setManual(null)}>{tr('Отмена')}</button>
                      <button className="btn btn-sm btn-primary grow" disabled={!manual.name.trim() || !numIn(manual.kcal)} onClick={saveManual}>{tr('Записать')}</button>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {favs === null && <div className="row muted small"><Spinner /> {tr('Загружаю…')}</div>}
            {favs?.map((f) => (
              <motion.div key={f.id} layout whileTap={{ scale: 0.98 }} className="meal" style={{ alignItems: 'center', padding: '10px 12px', cursor: 'pointer' }} onClick={() => addFav(f)} role="button" aria-label={tr('Добавить {0}', f.name)}>
                <span style={{ width: 34, height: 34, borderRadius: 12, background: 'var(--blue-soft)', color: 'var(--blue)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <I.plus size={18} />
                </span>
                <div className="grow">
                  <b style={{ fontSize: 15 }}>{f.name}</b>
                  <div className="tiny muted num">
                    {f.grams ? tr('{0} г, ', Math.round(f.grams * portion)) : ''}
                    {fmt(f.kcal * portion)} {tr('ккал, белок')}{' '}{Math.round(f.protein * portion)} {tr('г')}</div>
                </div>
                <button aria-label={tr('Удалить {0} из «Моего»', f.name)} style={{ width: 34, height: 34, color: 'var(--ink3)', display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={(e) => { e.stopPropagation(); void deleteFav(f); }}>
                  <I.trash size={18} />
                </button>
              </motion.div>
            ))}
          </div>

          <AnimatePresence>
            {added.count > 0 && (
              <motion.div initial={{ y: 20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ opacity: 0 }} style={{ position: 'sticky', bottom: 0, paddingTop: 8, background: 'linear-gradient(transparent, var(--bg) 35%)' }}>
                <button className="btn btn-primary" onClick={onClose}>
                  {tr('Готово: добавлено')}{' '}{added.count}, +{fmt(added.kcal)} {tr('ккал')}</button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      <GainerSheet open={gainer !== null} recipe={gainer?.recipe ?? null} onClose={() => setGainer(null)} onSaved={loadMine} />
    </Sheet>
  );
}
