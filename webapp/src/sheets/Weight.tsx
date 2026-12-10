// Шторка «Взвеситься»: ввод числом или фото экрана весов (ИИ прочитает цифры).
import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { api, type Summary } from '../api';
import { kg } from '../format';
import { fileToDataUrl } from '../img';
import { haptic } from '../tg';
import { I, Sheet, Spinner, useToast } from '../ui';
import { tr } from '../i18n';

export function WeightSheet({ open, onClose, initial, aiEnabled, onSaved }: { open: boolean; onClose: () => void; initial: number; aiEnabled: boolean; onSaved: (s: Summary) => void }) {
  const toast = useToast();
  const [text, setText] = useState(kg(initial));
  const [fromPhoto, setFromPhoto] = useState(false);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setText(kg(initial));
      setFromPhoto(false);
    }
  }, [open, initial]);

  const value = Number(text.replace(',', '.'));
  const valid = Number.isFinite(value) && value >= 30 && value <= 250;
  const bump = (d: number) => {
    haptic.select();
    setFromPhoto(false);
    setText(kg(Math.round(((valid ? value : initial) + d) * 10) / 10));
  };

  const readPhoto = async (file: File) => {
    setReading(true);
    try {
      const image = await fileToDataUrl(file, 1024);
      const r = await api<{ weight: number; confidence: string }>('/ai/weight', { body: { image } });
      setText(kg(r.weight));
      setFromPhoto(true);
      haptic.success();
    } catch (e) {
      toast((e as Error).message);
      haptic.error();
    } finally {
      setReading(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const r = await api<{ progress: Summary }>('/weight', { body: { weight: value, source: fromPhoto ? 'photo' : 'manual' } });
      haptic.success();
      toast(tr('Записал {0} кг ✅', kg(value)));
      onSaved(r.progress);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title={tr('Взвеситься')}>
      <div className="small muted">{tr('Утром натощак, после туалета. Скачки за день — это вода, я считаю по тренду.')}</div>
      <div className="between card" style={{ padding: 12, borderRadius: 24 }}>
        <button className="icon-btn" style={{ background: 'var(--card)', width: 52, height: 52 }} aria-label={tr('Минус 100 грамм')} onClick={() => bump(-0.1)}>
          <I.minus />
        </button>
        <label style={{ textAlign: 'center', flex: 1 }}>
          <input
            value={text}
            inputMode="decimal"
            aria-label={tr('Вес в килограммах')}
            onChange={(e) => {
              setFromPhoto(false);
              setText(e.target.value.replace(/[^\d.,]/g, '').slice(0, 5));
            }}
            className="num"
            style={{ border: 0, background: 'transparent', textAlign: 'center', fontSize: 44, fontWeight: 900, padding: 0 }}
          />
          <div className="small muted" style={{ fontWeight: 700 }}>{tr('кг')}</div>
        </label>
        <button className="icon-btn" style={{ background: 'var(--card)', width: 52, height: 52 }} aria-label={tr('Плюс 100 грамм')} onClick={() => bump(0.1)}>
          <I.plus />
        </button>
      </div>
      {fromPhoto && (
        <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="small" style={{ color: 'var(--green)', fontWeight: 700, textAlign: 'center' }}>
          {tr('Распознал с фото. Проверь, что цифры те же.')}</motion.div>
      )}
      {aiEnabled && (
        <>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && readPhoto(e.target.files[0])} />
          <button className="btn btn-soft" disabled={reading} onClick={() => fileRef.current?.click()}>
            {reading ? <Spinner /> : <I.camera />} {reading ? tr('Читаю цифры…') : tr('Сфоткать экран весов')}
          </button>
        </>
      )}
      <button className="btn btn-primary" disabled={!valid || saving} onClick={save}>
        {saving ? <Spinner /> : valid ? tr('Записать {0} кг', kg(value)) : tr('Введи вес от 30 до 250')}
      </button>
    </Sheet>
  );
}
