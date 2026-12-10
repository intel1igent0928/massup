// Обёртка над Telegram WebApp SDK (скрипт telegram-web-app.js в index.html).
import { useEffect, useRef } from 'react';

interface TgWebApp {
  initData: string;
  initDataUnsafe?: { user?: { first_name?: string } };
  ready(): void;
  colorScheme?: 'light' | 'dark';
  onEvent?(event: 'themeChanged', cb: () => void): void;
  expand(): void;
  setHeaderColor?(color: string): void;
  setBackgroundColor?(color: string): void;
  setBottomBarColor?(color: string): void;
  disableVerticalSwipes?(): void;
  isVersionAtLeast?(v: string): boolean;
  BackButton?: { show(): void; hide(): void; onClick(cb: () => void): void; offClick(cb: () => void): void };
  HapticFeedback?: {
    impactOccurred(style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft'): void;
    notificationOccurred(type: 'error' | 'success' | 'warning'): void;
    selectionChanged(): void;
  };
}

export const tg: TgWebApp | undefined = (window as unknown as { Telegram?: { WebApp?: TgWebApp } }).Telegram?.WebApp;
/** true — открыто внутри Telegram (есть подписанные данные пользователя). */
export const inTelegram = Boolean(tg?.initData);

const tgVersion = (x: string) => tg?.isVersionAtLeast?.(x) ?? false;

export function initTelegram() {
  // Тема: «Авто» следит и за Telegram, и за системой.
  applyTheme();
  tg?.onEvent?.('themeChanged', () => themePref() === 'auto' && applyTheme());
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => themePref() === 'auto' && applyTheme());
  if (!tg) return;
  tg.ready();
  tg.expand();
  if (tgVersion('7.7')) tg.disableVerticalSwipes?.();
}

// ---------- тема ----------
export type ThemePref = 'auto' | 'light' | 'dark';
const THEME_KEY = 'massup-theme';
const BG = { light: '#ffffff', dark: '#11152a' };

/** Тема, которую выбрал человек. Пока ничего не выбрал — светлая. */
export function themePref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'auto' || v === 'dark' ? v : 'light';
  } catch {
    return 'light';
  }
}

/** Ставит тему на страницу и красит шапку Telegram в тот же цвет. */
export function applyTheme(pref = themePref()) {
  const system = tg?.colorScheme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const mode = pref === 'auto' ? system : pref;
  document.documentElement.dataset.theme = mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BG[mode]);
  if (tgVersion('6.1')) {
    tg?.setHeaderColor?.(BG[mode]);
    tg?.setBackgroundColor?.(BG[mode]);
  }
  if (tgVersion('7.10')) tg?.setBottomBarColor?.(BG[mode]);
}

export function setThemePref(pref: ThemePref) {
  try {
    localStorage.setItem(THEME_KEY, pref);
  } catch {
    /* приватный режим: тема просто не запомнится */
  }
  applyTheme(pref);
}

/** Лёгкая вибрация на телефоне. В браузере просто ничего не делает. */
export const haptic = {
  tap: () => tg?.HapticFeedback?.impactOccurred('light'),
  soft: () => tg?.HapticFeedback?.impactOccurred('soft'),
  success: () => tg?.HapticFeedback?.notificationOccurred('success'),
  error: () => tg?.HapticFeedback?.notificationOccurred('error'),
  select: () => tg?.HapticFeedback?.selectionChanged(),
};

// Системная кнопка «Назад» Telegram: стек, чтобы закрывалась верхняя шторка.
const stack: (() => void)[] = [];
const onBack = () => stack[stack.length - 1]?.();
let wired = false;

export function useBackButton(active: boolean, handler: () => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const bb = tg?.BackButton;
    if (!active || !bb || !inTelegram) return;
    const fn = () => ref.current();
    stack.push(fn);
    if (!wired) {
      bb.onClick(onBack);
      wired = true;
    }
    bb.show();
    return () => {
      const i = stack.lastIndexOf(fn);
      if (i >= 0) stack.splice(i, 1);
      if (!stack.length) bb.hide();
    };
  }, [active]);
}
