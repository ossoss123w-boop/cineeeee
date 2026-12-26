import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type TvDirection = 'up' | 'down' | 'left' | 'right';

export interface VirtualKeyboardSession {
  targetEl: HTMLInputElement | HTMLTextAreaElement;
  label: string;
  inputType: string;
  value: string;
  maxLength?: number;
}

export interface SelectPickerOption {
  value: string;
  label: string;
  selected: boolean;
}

export interface SelectPickerSession {
  targetEl: HTMLSelectElement;
  label: string;
  options: SelectPickerOption[];
}

export const TV_PLAYER_ACTION_EVENT = 'bymonta:tv-player-action';

export type TvPlayerActionDetail =
  | { action: 'togglePlay' }
  | { action: 'seekDelta'; delta: number }
  | { action: 'toggleFullscreen' }
  | { action: 'focusServers' }
  | { action: 'openSearch' };

const SMART_TV_UA_RE =
  /vidaa|hisense|web0s|webos|tizen|smart-tv|smarttv|netcast|bravia|hbbtv|viera|philipstv|aft[a-z]|android tv|googletv|roku/i;

export function isSmartTvUserAgent(ua?: string): boolean {
  const source =
    typeof ua === 'string'
      ? ua
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : '';
  return SMART_TV_UA_RE.test(source);
}

export interface ArrowInterceptContext {
  key: string;
  isSmartTv: boolean;
  isPlayerOpen: boolean;
  hasVirtualKeyboard: boolean;
  hasSelectPicker: boolean;
  isRangeInput: boolean;
  isTextField: boolean;
}

export function shouldInterceptArrowForTv(ctx: ArrowInterceptContext): boolean {
  if (
    ctx.key !== 'ArrowUp' &&
    ctx.key !== 'ArrowDown' &&
    ctx.key !== 'ArrowLeft' &&
    ctx.key !== 'ArrowRight'
  ) {
    return false;
  }

  // Virtual Keyboard and Select Picker overlays always support arrow navigation
  if (ctx.hasVirtualKeyboard || ctx.hasSelectPicker) {
    return true;
  }

  // Desktop PC browsers: never hijack keyboard arrows into PS4/TV mode (DualShock 4 uses Gamepad API)
  if (!ctx.isSmartTv) {
    return false;
  }

  // Smart TV remotes: keep Left/Right for range slider scrubbing and native text inputs
  if (ctx.isRangeInput && (ctx.key === 'ArrowLeft' || ctx.key === 'ArrowRight')) {
    return false;
  }
  if (ctx.isTextField && (ctx.key === 'ArrowLeft' || ctx.key === 'ArrowRight')) {
    return false;
  }

  return true;
}

export function dispatchTvPlayerAction(detail: TvPlayerActionDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<TvPlayerActionDetail>(TV_PLAYER_ACTION_EVENT, { detail }));
}

interface TvNavigationContextValue {
  tvModeActive: boolean;
  gamepadConnected: boolean;
  gamepadLabel: string;
  isPlayerOpen: boolean;
  setIsPlayerOpen: (open: boolean) => void;
  onRequestBack: (() => boolean) | null;
  setBackHandler: (fn: (() => boolean) | null) => void;
  virtualKeyboard: VirtualKeyboardSession | null;
  openVirtualKeyboardForElement: (el: HTMLInputElement | HTMLTextAreaElement) => void;
  updateVirtualKeyboardValue: (nextVal: string, submitAfter?: boolean) => void;
  closeVirtualKeyboard: () => void;
  selectPicker: SelectPickerSession | null;
  closeSelectPicker: () => void;
  chooseSelectOption: (value: string) => void;
}

const TvNavigationContext = createContext<TvNavigationContextValue | null>(null);

export function useTvNavigation(): TvNavigationContextValue {
  const ctx = useContext(TvNavigationContext);
  if (!ctx) {
    throw new Error('useTvNavigation must be used inside TvNavigationProvider');
  }
  return ctx;
}

function getInputLabel(el: HTMLElement): string {
  const id = el.getAttribute('id');
  if (id) {
    const lbl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
    if (lbl?.textContent) return lbl.textContent.trim();
  }
  return (
    el.getAttribute('aria-label') ||
    el.getAttribute('placeholder') ||
    'Escribir texto'
  );
}

function setNativeInputValue(
  el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  nextVal: string
): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor?.set) {
    descriptor.set.call(el, nextVal);
  } else {
    el.value = nextVal;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function isElementVisible(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') return false;
  if (el.dataset.tvSkip === 'true') return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width >= 4 && rect.height >= 4;
}

function getActiveFocusScope(): HTMLElement {
  const vk = document.querySelector<HTMLElement>('[data-tv-virtual-keyboard="true"]');
  if (vk) return vk;

  const picker = document.querySelector<HTMLElement>('[data-tv-select-picker="true"]');
  if (picker) return picker;

  const dialogs = Array.from(
    document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')
  );
  if (dialogs.length > 0) {
    return dialogs[dialogs.length - 1];
  }

  const intro = document.getElementById('intro-overlay');
  if (intro) return intro;

  return document.body;
}

function getFocusableElements(scope: HTMLElement): HTMLElement[] {
  const selector = [
    'button:not([disabled])',
    'a[href]',
    'input:not([type="hidden"]):not([disabled])',
    'textarea:not([disabled])',
    'select:not([disabled])',
    '[role="button"]:not([aria-disabled="true"])',
    '[role="tab"]:not([aria-disabled="true"])',
    '[data-tv-focusable="true"]',
  ].join(',');

  return Array.from(scope.querySelectorAll<HTMLElement>(selector)).filter(isElementVisible);
}

function focusTvElement(el: HTMLElement): void {
  el.focus({ preventScroll: true });
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });

  // Prevent fixed top header (64px) from covering newly focused page elements
  const insideDialog = Boolean(el.closest('[role="dialog"], [data-tv-virtual-keyboard="true"]'));
  if (!insideDialog) {
    const rect = el.getBoundingClientRect();
    if (rect.top < 82) {
      window.scrollBy({ top: rect.top - 94, behavior: 'smooth' });
    }
  }
}

function moveSpatialFocus(dir: TvDirection): boolean {
  const scope = getActiveFocusScope();
  const candidates = getFocusableElements(scope);
  if (candidates.length === 0) return false;

  const active = document.activeElement as HTMLElement | null;
  if (!active || !scope.contains(active) || !candidates.includes(active)) {
    const preferred =
      candidates.find((c) => c.dataset.tvDefault === 'true') || candidates[0];
    focusTvElement(preferred);
    return true;
  }

  const curRect = active.getBoundingClientRect();
  const cx = curRect.left + curRect.width / 2;
  const cy = curRect.top + curRect.height / 2;

  let bestEl: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const cand of candidates) {
    if (cand === active) continue;
    const r = cand.getBoundingClientRect();
    const tx = r.left + r.width / 2;
    const ty = r.top + r.height / 2;

    let primary = 0;
    let secondary = 0;
    let hasPerpOverlap = false;

    if (dir === 'right') {
      if (tx <= cx + 4) continue;
      primary = tx - cx;
      secondary = Math.abs(ty - cy);
      hasPerpOverlap = r.bottom > curRect.top - 10 && r.top < curRect.bottom + 10;
    } else if (dir === 'left') {
      if (tx >= cx - 4) continue;
      primary = cx - tx;
      secondary = Math.abs(ty - cy);
      hasPerpOverlap = r.bottom > curRect.top - 10 && r.top < curRect.bottom + 10;
    } else if (dir === 'down') {
      if (ty <= cy + 4) continue;
      primary = ty - cy;
      secondary = Math.abs(tx - cx);
      hasPerpOverlap = r.right > curRect.left - 10 && r.left < curRect.right + 10;
    } else {
      if (ty >= cy - 4) continue;
      primary = cy - ty;
      secondary = Math.abs(tx - cx);
      hasPerpOverlap = r.right > curRect.left - 10 && r.left < curRect.right + 10;
    }

    // Prefer elements on the same row/column band so horizontal carousels stay intuitive
    const perpWeight = hasPerpOverlap ? 0.32 : 2.5;
    const score = primary + secondary * perpWeight;
    if (score < bestScore) {
      bestScore = score;
      bestEl = cand;
    }
  }

  if (bestEl) {
    focusTvElement(bestEl);
    return true;
  }
  return false;
}

export function TvNavigationProvider({ children }: { children: ReactNode }) {
  const [tvModeActive, setTvModeActive] = useState(false);
  const [gamepadConnected, setGamepadConnected] = useState(false);
  const [gamepadLabel, setGamepadLabel] = useState('');
  const [isPlayerOpen, setIsPlayerOpen] = useState(false);
  const [virtualKeyboard, setVirtualKeyboard] = useState<VirtualKeyboardSession | null>(null);
  const [selectPicker, setSelectPicker] = useState<SelectPickerSession | null>(null);

  const backHandlerRef = useRef<(() => boolean) | null>(null);
  const isPlayerOpenRef = useRef(false);
  const vkRef = useRef<VirtualKeyboardSession | null>(null);
  const selectRef = useRef<SelectPickerSession | null>(null);
  const lastActiveBeforeVkRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    isPlayerOpenRef.current = isPlayerOpen;
  }, [isPlayerOpen]);

  useEffect(() => {
    vkRef.current = virtualKeyboard;
  }, [virtualKeyboard]);

  useEffect(() => {
    selectRef.current = selectPicker;
  }, [selectPicker]);

  useEffect(() => {
    document.documentElement.classList.toggle('tv-nav-active', tvModeActive || gamepadConnected);
  }, [tvModeActive, gamepadConnected]);

  const setBackHandler = useCallback((fn: (() => boolean) | null) => {
    backHandlerRef.current = fn;
  }, []);

  const openVirtualKeyboardForElement = useCallback(
    (el: HTMLInputElement | HTMLTextAreaElement) => {
      lastActiveBeforeVkRef.current = el;
      setVirtualKeyboard({
        targetEl: el,
        label: getInputLabel(el),
        inputType: el instanceof HTMLInputElement ? el.type || 'text' : 'textarea',
        value: el.value || '',
        maxLength: el.maxLength > 0 ? el.maxLength : undefined,
      });
    },
    []
  );

  const closeVirtualKeyboard = useCallback(() => {
    const restore = lastActiveBeforeVkRef.current;
    setVirtualKeyboard(null);
    if (restore && document.contains(restore)) {
      window.requestAnimationFrame(() => focusTvElement(restore));
    }
  }, []);

  const updateVirtualKeyboardValue = useCallback(
    (nextVal: string, submitAfter = false) => {
      setVirtualKeyboard((prev) => {
        if (!prev) return null;
        const clamped =
          typeof prev.maxLength === 'number' && prev.maxLength > 0
            ? nextVal.slice(0, prev.maxLength)
            : nextVal;
        if (document.contains(prev.targetEl)) {
          setNativeInputValue(prev.targetEl, clamped);
          if (submitAfter) {
            const form = prev.targetEl.form;
            if (form) {
              window.setTimeout(() => {
                form.requestSubmit();
              }, 30);
            }
          }
        }
        return { ...prev, value: clamped };
      });
      if (submitAfter) {
        closeVirtualKeyboard();
      }
    },
    [closeVirtualKeyboard]
  );

  const openSelectPickerForElement = useCallback((el: HTMLSelectElement) => {
    lastActiveBeforeVkRef.current = el;
    const options: SelectPickerOption[] = Array.from(el.options).map((o) => ({
      value: o.value,
      label: o.textContent || o.value,
      selected: o.value === el.value,
    }));
    setSelectPicker({
      targetEl: el,
      label: getInputLabel(el),
      options,
    });
  }, []);

  const closeSelectPicker = useCallback(() => {
    const restore = lastActiveBeforeVkRef.current;
    setSelectPicker(null);
    if (restore && document.contains(restore)) {
      window.requestAnimationFrame(() => focusTvElement(restore));
    }
  }, []);

  const chooseSelectOption = useCallback(
    (value: string) => {
      const current = selectRef.current;
      if (current && document.contains(current.targetEl)) {
        setNativeInputValue(current.targetEl, value);
      }
      closeSelectPicker();
    },
    [closeSelectPicker]
  );

  const activateFocusedElement = useCallback(() => {
    const intro = document.getElementById('intro-overlay');
    if (intro) {
      intro.click();
      return;
    }

    const active = document.activeElement as HTMLElement | null;
    if (!active || active === document.body) {
      moveSpatialFocus('down');
      return;
    }

    if (active instanceof HTMLInputElement) {
      const t = active.type.toLowerCase();
      if (t === 'range') {
        if (isPlayerOpenRef.current) {
          dispatchTvPlayerAction({ action: 'togglePlay' });
        }
        return;
      }
      if (t === 'checkbox' || t === 'radio' || t === 'submit' || t === 'button') {
        active.click();
        return;
      }
      openVirtualKeyboardForElement(active);
      return;
    }

    if (active instanceof HTMLTextAreaElement) {
      openVirtualKeyboardForElement(active);
      return;
    }

    if (active instanceof HTMLSelectElement) {
      openSelectPickerForElement(active);
      return;
    }

    active.click();
  }, [openVirtualKeyboardForElement, openSelectPickerForElement]);

  const triggerBackAction = useCallback(() => {
    if (vkRef.current) {
      closeVirtualKeyboard();
      return;
    }
    if (selectRef.current) {
      closeSelectPicker();
      return;
    }
    if (backHandlerRef.current && backHandlerRef.current()) {
      return;
    }
  }, [closeSelectPicker, closeVirtualKeyboard]);

  // Unified Hisense VIDAA Smart TV Remote / Arrow Keyboard Listener
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const kc = e.keyCode || e.which || 0;
      const active = document.activeElement as HTMLElement | null;
      const tag = (active?.tagName || '').toLowerCase();
      const inputType = active instanceof HTMLInputElement ? active.type.toLowerCase() : '';
      const isTextField =
        (tag === 'input' && inputType !== 'range' && inputType !== 'checkbox' && inputType !== 'radio') ||
        tag === 'textarea';

      // TV Remote Back / Return keys (VIDAA, WebOS 461, Tizen 10009, BrowserBack)
      if (
        e.key === 'Escape' ||
        e.key === 'GoBack' ||
        e.key === 'BrowserBack' ||
        kc === 461 ||
        kc === 10009 ||
        (e.key === 'Backspace' && !isTextField)
      ) {
        if (vkRef.current || selectRef.current || tvModeActive || kc === 461 || kc === 10009) {
          e.preventDefault();
          triggerBackAction();
          return;
        }
      }

      // Smart TV remote dedicated media buttons
      if (kc === 415 || kc === 19 || e.key === 'MediaPlayPause') {
        if (isPlayerOpenRef.current) {
          e.preventDefault();
          dispatchTvPlayerAction({ action: 'togglePlay' });
        }
        return;
      }
      if (kc === 412 || e.key === 'MediaRewind') {
        if (isPlayerOpenRef.current) {
          e.preventDefault();
          dispatchTvPlayerAction({ action: 'seekDelta', delta: -10 });
        }
        return;
      }
      if (kc === 417 || e.key === 'MediaFastForward') {
        if (isPlayerOpenRef.current) {
          e.preventDefault();
          dispatchTvPlayerAction({ action: 'seekDelta', delta: 10 });
        }
        return;
      }

      // Arrow keys: move focus on Smart TV remote / Virtual Keyboard / Select Picker,
      // while leaving desktop PC keyboard arrows free (player seek ±5s, scrolling, cursor)
      if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        const isSmartTv = isSmartTvUserAgent();
        const isRangeInput = tag === 'input' && inputType === 'range';
        if (
          !shouldInterceptArrowForTv({
            key: e.key,
            isSmartTv,
            isPlayerOpen: isPlayerOpenRef.current,
            hasVirtualKeyboard: Boolean(vkRef.current),
            hasSelectPicker: Boolean(selectRef.current),
            isRangeInput,
            isTextField,
          })
        ) {
          return;
        }

        if (isSmartTv) {
          setTvModeActive(true);
        }
        e.preventDefault();
        const dirMap: Record<string, TvDirection> = {
          ArrowUp: 'up',
          ArrowDown: 'down',
          ArrowLeft: 'left',
          ArrowRight: 'right',
        };
        moveSpatialFocus(dirMap[e.key]);
        return;
      }

      // Enter key on focused input/select in TV / PS4 mode opens virtual keyboard / select picker
      if (e.key === 'Enter' && (tvModeActive || gamepadConnected || isSmartTvUserAgent())) {
        if (active && (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement)) {
          if (active instanceof HTMLSelectElement || (active instanceof HTMLInputElement && active.type !== 'submit' && active.type !== 'range')) {
            e.preventDefault();
            activateFocusedElement();
          }
        }
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && !gamepadConnected && !isSmartTvUserAgent() && tvModeActive) {
        setTvModeActive(false);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [tvModeActive, gamepadConnected, triggerBackAction, activateFocusedElement]);

  // PlayStation 4 DualShock 4 Gamepad API Poll Loop
  useEffect(() => {
    const syncGamepadConnection = () => {
      const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
      const activePad = Array.from(pads || []).find((p) => Boolean(p && p.connected));
      if (activePad) {
        setGamepadConnected(true);
        setTvModeActive(true);
        const rawId = activePad.id || 'Mando PS4';
        if (/054c|dualshock|wireless controller|ps4|sony/i.test(rawId)) {
          setGamepadLabel('PS4 DualShock 4');
        } else {
          setGamepadLabel('Mando Conectado');
        }
      } else {
        setGamepadConnected(false);
        setGamepadLabel('');
      }
    };

    window.addEventListener('gamepadconnected', syncGamepadConnection);
    window.addEventListener('gamepaddisconnected', syncGamepadConnection);
    syncGamepadConnection();

    const prevButtons: Record<number, boolean[]> = {};
    const dirHoldNextAt: Record<TvDirection, number> = { up: 0, down: 0, left: 0, right: 0 };
    const dirWasHeld: Record<TvDirection, boolean> = { up: false, down: false, left: false, right: false };

    let rafId = 0;

    const handleDirectionalTick = (dir: TvDirection, pressed: boolean, now: number) => {
      if (!pressed) {
        dirWasHeld[dir] = false;
        dirHoldNextAt[dir] = 0;
        return;
      }
      if (!dirWasHeld[dir]) {
        dirWasHeld[dir] = true;
        dirHoldNextAt[dir] = now + 290;
        setTvModeActive(true);
        // Handle <input type="range"> scrub on Left/Right
        const active = document.activeElement;
        if (
          active instanceof HTMLInputElement &&
          active.type === 'range' &&
          (dir === 'left' || dir === 'right') &&
          isPlayerOpenRef.current
        ) {
          dispatchTvPlayerAction({ action: 'seekDelta', delta: dir === 'right' ? 5 : -5 });
          return;
        }
        moveSpatialFocus(dir);
      } else if (now >= dirHoldNextAt[dir]) {
        dirHoldNextAt[dir] = now + 125;
        const active = document.activeElement;
        if (
          active instanceof HTMLInputElement &&
          active.type === 'range' &&
          (dir === 'left' || dir === 'right') &&
          isPlayerOpenRef.current
        ) {
          dispatchTvPlayerAction({ action: 'seekDelta', delta: dir === 'right' ? 5 : -5 });
          return;
        }
        moveSpatialFocus(dir);
      }
    };

    const poll = () => {
      const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
      const now = performance.now();
      let anyConnected = false;

      let dUp = false;
      let dDown = false;
      let dLeft = false;
      let dRight = false;

      for (let i = 0; i < (pads?.length || 0); i += 1) {
        const pad = pads?.[i];
        if (!pad || !pad.connected) continue;
        anyConnected = true;

        const btnStates = pad.buttons.map((b) => Boolean(b && b.pressed));
        const prev = prevButtons[i] || [];
        const justPressed = (idx: number) => Boolean(btnStates[idx] && !prev[idx]);

        const axX = pad.axes?.[0] ?? 0;
        const axY = pad.axes?.[1] ?? 0;
        if (btnStates[12] || axY < -0.52) dUp = true;
        if (btnStates[13] || axY > 0.52) dDown = true;
        if (btnStates[14] || axX < -0.52) dLeft = true;
        if (btnStates[15] || axX > 0.52) dRight = true;

        // Cross (X - buttons[0]): Confirm / OK / Virtual Keyboard
        if (justPressed(0)) {
          setTvModeActive(true);
          activateFocusedElement();
        }

        // Circle (O - buttons[1]): Back / Close
        if (justPressed(1)) {
          setTvModeActive(true);
          triggerBackAction();
        }

        // Square (□ - buttons[2]): Context action (VK Space / Player Play-Pause / Search)
        if (justPressed(2)) {
          setTvModeActive(true);
          if (vkRef.current) {
            window.dispatchEvent(new CustomEvent('bymonta:vk-shortcut', { detail: 'space' }));
          } else if (isPlayerOpenRef.current) {
            dispatchTvPlayerAction({ action: 'togglePlay' });
          } else {
            dispatchTvPlayerAction({ action: 'openSearch' });
          }
        }

        // Triangle (△ - buttons[3]): Context action (VK Backspace / Player Fullscreen)
        if (justPressed(3)) {
          setTvModeActive(true);
          if (vkRef.current) {
            window.dispatchEvent(new CustomEvent('bymonta:vk-shortcut', { detail: 'backspace' }));
          } else if (isPlayerOpenRef.current) {
            dispatchTvPlayerAction({ action: 'toggleFullscreen' });
          }
        }

        // L1 (buttons[4]): VK Mode cycle or Player -10s
        if (justPressed(4)) {
          setTvModeActive(true);
          if (vkRef.current) {
            window.dispatchEvent(new CustomEvent('bymonta:vk-shortcut', { detail: 'mode' }));
          } else if (isPlayerOpenRef.current) {
            dispatchTvPlayerAction({ action: 'seekDelta', delta: -10 });
          }
        }

        // R1 (buttons[5]): VK Submit or Player +10s
        if (justPressed(5)) {
          setTvModeActive(true);
          if (vkRef.current) {
            window.dispatchEvent(new CustomEvent('bymonta:vk-shortcut', { detail: 'done' }));
          } else if (isPlayerOpenRef.current) {
            dispatchTvPlayerAction({ action: 'seekDelta', delta: 10 });
          }
        }

        // Options (buttons[9]): Jump directly to Server list inside Player
        if (justPressed(9)) {
          setTvModeActive(true);
          if (isPlayerOpenRef.current) {
            dispatchTvPlayerAction({ action: 'focusServers' });
          }
        }

        prevButtons[i] = btnStates;
      }

      if (anyConnected) {
        handleDirectionalTick('up', dUp, now);
        handleDirectionalTick('down', dDown, now);
        handleDirectionalTick('left', dLeft, now);
        handleDirectionalTick('right', dRight, now);
      }

      rafId = window.requestAnimationFrame(poll);
    };

    rafId = window.requestAnimationFrame(poll);
    return () => {
      window.removeEventListener('gamepadconnected', syncGamepadConnection);
      window.removeEventListener('gamepaddisconnected', syncGamepadConnection);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [activateFocusedElement, triggerBackAction]);

  const ctxValue = useMemo<TvNavigationContextValue>(
    () => ({
      tvModeActive,
      gamepadConnected,
      gamepadLabel,
      isPlayerOpen,
      setIsPlayerOpen,
      onRequestBack: backHandlerRef.current,
      setBackHandler,
      virtualKeyboard,
      openVirtualKeyboardForElement,
      updateVirtualKeyboardValue,
      closeVirtualKeyboard,
      selectPicker,
      closeSelectPicker,
      chooseSelectOption,
    }),
    [
      tvModeActive,
      gamepadConnected,
      gamepadLabel,
      isPlayerOpen,
      setBackHandler,
      virtualKeyboard,
      openVirtualKeyboardForElement,
      updateVirtualKeyboardValue,
      closeVirtualKeyboard,
      selectPicker,
      closeSelectPicker,
      chooseSelectOption,
    ]
  );

  return (
    <TvNavigationContext.Provider value={ctxValue}>
      {children}

      {/* Controller-Friendly Select Picker Overlay for Smart TV / PS4 */}
      {selectPicker && (
        <div
          data-tv-select-picker="true"
          role="dialog"
          aria-modal="true"
          aria-label={selectPicker.label}
          onClick={(e) => {
            if (e.target === e.currentTarget) closeSelectPicker();
          }}
          className="fixed inset-0 z-[130] bg-black/80 backdrop-blur-xl flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#141418] border border-white/15 p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-3">
              <h3 className="text-sm font-bold text-white truncate">{selectPicker.label}</h3>
              <button
                type="button"
                onClick={closeSelectPicker}
                className="px-3 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200"
              >
                Cerrar (○)
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
              {selectPicker.options.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  data-tv-default={opt.selected ? 'true' : undefined}
                  onClick={() => chooseSelectOption(opt.value)}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl text-sm font-semibold border transition-colors ${
                    opt.selected
                      ? 'bg-[#e50914] border-red-400 text-white'
                      : 'bg-zinc-900 hover:bg-zinc-800 border-white/10 text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </TvNavigationContext.Provider>
  );
}
