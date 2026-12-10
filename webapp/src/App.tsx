// Корень приложения: загрузка профиля, анкета или четыре вкладки.
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { api, type Me, type User } from './api';
import { haptic, inTelegram } from './tg';
import { ErrorBox, I, Spinner } from './ui';
import { Onboarding } from './screens/Onboarding';
import { Today } from './screens/Today';
import { ProgressScreen } from './screens/Progress';
import { Coach } from './screens/Coach';
import { Settings } from './screens/Settings';
import { Camera, type Shot } from './screens/Camera';
import { lang, saveLang, tr } from './i18n';

type Tab = 'today' | 'coach' | 'camera' | 'progress' | 'settings';

// «Камера» стоит посередине и выглядит как большая круглая кнопка.
const TABS: { id: Tab; label: string; icon: (p: { size?: number }) => React.ReactNode }[] = [
  { id: 'today', label: tr('Сегодня'), icon: I.home },
  { id: 'coach', label: tr('Тренер'), icon: I.chat },
  { id: 'camera', label: tr('Камера'), icon: I.camera },
  { id: 'progress', label: tr('Прогресс'), icon: I.chart },
  { id: 'settings', label: tr('Настройки'), icon: I.gear },
];

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState<Tab>('today');
  const [editingGoal, setEditingGoal] = useState(false);
  // Камера телефона открывается прямо из нажатия на кнопку (иначе телефон её не пустит), поэтому поле для фото живёт здесь.
  const camInput = useRef<HTMLInputElement>(null);
  const [shot, setShot] = useState<Shot | null>(null);
  const openCamera = () => camInput.current?.click();

  const load = useCallback(() => {
    setErr('');
    api<Me>('/me').then(
      (m) => {
        // Язык хранится на сервере: его меняют в анкете, в настройках и в боте (/language). Другой — переключаемся.
        if (m.user.lang && m.user.lang !== lang) return saveLang(m.user.lang);
        setMe(m);
      },
      (e: Error) => setErr(e.message),
    );
  }, []);
  useEffect(load, [load]);

  const setUser = (user: User) => setMe((m) => (m ? { ...m, user } : m));

  if (err) {
    return (
      <div className="app">
        <div className="screen" style={{ justifyContent: 'center' }}>
          <h1 className="h1">MassUp</h1>
          <ErrorBox text={err} onRetry={load} />
          {!inTelegram && <div className="small muted">{tr('Похоже, приложение открыто не из Telegram. Открой его кнопкой в боте.')}</div>}
        </div>
      </div>
    );
  }
  if (!me) {
    return (
      <div className="app" style={{ alignItems: 'center', justifyContent: 'center', color: 'var(--blue)' }}>
        <Spinner />
      </div>
    );
  }
  if (!me.user.onboarded || editingGoal) {
    return (
      <Onboarding
        me={me}
        editing={editingGoal}
        onCancel={editingGoal ? () => setEditingGoal(false) : undefined}
        onDone={(u) => {
          setUser(u);
          setEditingGoal(false);
          setTab('today');
        }}
      />
    );
  }

  return (
    <div className="app">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={tab} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
          {tab === 'today' && <Today me={me} onUser={setUser} />}
          {tab === 'coach' && <Coach aiEnabled={me.coachAi} foodAi={me.aiEnabled} />}
          {tab === 'camera' && <Camera me={me} shot={shot} onShotUsed={() => setShot(null)} openCamera={openCamera} onGoToday={() => setTab('today')} />}
          {tab === 'progress' && <ProgressScreen aiEnabled={me.aiEnabled} coachAi={me.coachAi} />}
          {tab === 'settings' && <Settings me={me} onUser={setUser} onEditGoal={() => setEditingGoal(true)} onDeleted={() => { setMe(null); setTab('today'); load(); }} />}
        </motion.div>
      </AnimatePresence>
      <input
        ref={camInput}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) setShot({ file: f, n: Date.now() });
        }}
      />
      <nav className="tabbar" aria-label={tr('Разделы')}>
        <div className="tabbar-inner">
          {TABS.map((t) =>
            t.id === 'camera' ? (
              <button
                key={t.id}
                className={`tab tab-cam ${tab === t.id ? 'on' : ''}`}
                aria-current={tab === t.id ? 'page' : undefined}
                aria-label={tr('Камера: сфоткать еду')}
                onClick={() => {
                  haptic.tap();
                  setTab('camera');
                  window.scrollTo(0, 0);
                  if (me.cameraAi) openCamera();
                }}
              >
                <span className="cam-btn">
                  <I.camera size={28} />
                </span>
                {t.label}
              </button>
            ) : (
            <button
              key={t.id}
              className={`tab ${tab === t.id ? 'on' : ''}`}
              aria-current={tab === t.id ? 'page' : undefined}
              onClick={() => {
                if (tab !== t.id) haptic.select();
                setTab(t.id);
                window.scrollTo(0, 0);
              }}
            >
              {tab === t.id && <motion.span layoutId="tab-dot" className="tab-dot" />}
              <t.icon size={24} />
              {t.label}
            </button>
            ),
          )}
        </div>
      </nav>
    </div>
  );
}
