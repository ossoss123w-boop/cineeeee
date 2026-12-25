import { useEffect, useState } from 'react';
import { Check, Delete, Keyboard, Space, X } from 'lucide-react';
import { useTvNavigation } from '../context/TvNavigationContext';

type KeyboardLayout = 'lower' | 'upper' | 'symbols';

const ROWS_LOWER: string[][] = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'ñ'],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm', '@', '.', '_'],
];

const ROWS_UPPER: string[][] = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P'],
  ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', 'Ñ'],
  ['Z', 'X', 'C', 'V', 'B', 'N', 'M', '-', '.', '_'],
];

const ROWS_SYMBOLS: string[][] = [
  ['!', '"', '#', '$', '%', '&', '/', '(', ')', '='],
  ['@', '.', '-', '_', '+', '*', '?', '¿', '¡', ':'],
  [';', ',', "'", '\\', '|', '[', ']', '{', '}', '~'],
  ['á', 'é', 'í', 'ó', 'ú', 'ü', '<', '>', '^', '`'],
];

const QUICK_TOKENS = ['@gmail.com', '@hotmail.com', '@outlook.com', '.com', 'https://'];

export function VirtualKeyboardModal() {
  const {
    virtualKeyboard,
    updateVirtualKeyboardValue,
    closeVirtualKeyboard,
  } = useTvNavigation();
  const [layout, setLayout] = useState<KeyboardLayout>('lower');

  const activeValue = virtualKeyboard?.value || '';

  useEffect(() => {
    if (!virtualKeyboard) return;
    // Move TV focus automatically into the first key row when keyboard opens
    const timer = window.setTimeout(() => {
      const def = document.querySelector<HTMLElement>(
        '[data-tv-virtual-keyboard="true"] [data-tv-default="true"]'
      );
      def?.focus({ preventScroll: true });
    }, 30);
    return () => window.clearTimeout(timer);
  }, [Boolean(virtualKeyboard)]);

  useEffect(() => {
    if (!virtualKeyboard) return;
    const onShortcut = (evt: Event) => {
      const action = (evt as CustomEvent<'space' | 'backspace' | 'mode' | 'done'>).detail;
      if (action === 'space') {
        updateVirtualKeyboardValue(`${activeValue} `);
      } else if (action === 'backspace') {
        updateVirtualKeyboardValue(activeValue.slice(0, -1));
      } else if (action === 'mode') {
        setLayout((prev) =>
          prev === 'lower' ? 'upper' : prev === 'upper' ? 'symbols' : 'lower'
        );
      } else if (action === 'done') {
        updateVirtualKeyboardValue(activeValue, true);
      }
    };
    window.addEventListener('bymonta:vk-shortcut', onShortcut);
    return () => window.removeEventListener('bymonta:vk-shortcut', onShortcut);
  }, [virtualKeyboard, activeValue, updateVirtualKeyboardValue]);

  if (!virtualKeyboard) return null;

  const isPassword = virtualKeyboard.inputType === 'password';
  const rows =
    layout === 'lower' ? ROWS_LOWER : layout === 'upper' ? ROWS_UPPER : ROWS_SYMBOLS;

  const appendText = (chunk: string) => {
    updateVirtualKeyboardValue(`${activeValue}${chunk}`);
  };

  const handleBackspace = () => {
    updateVirtualKeyboardValue(activeValue.slice(0, -1));
  };

  const handleClear = () => {
    updateVirtualKeyboardValue('');
  };

  return (
    <div
      data-tv-virtual-keyboard="true"
      role="dialog"
      aria-modal="true"
      aria-label={`Teclado virtual: ${virtualKeyboard.label}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) closeVirtualKeyboard();
      }}
      className="fixed inset-0 z-[140] bg-black/80 backdrop-blur-xl flex items-end sm:items-center justify-center p-3 sm:p-6"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-[#13141c] border border-white/15 p-4 sm:p-5 space-y-3.5 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Keyboard className="w-4 h-4 text-[#e50914] shrink-0" />
            <span className="text-xs sm:text-sm font-bold text-white truncate">
              {virtualKeyboard.label}
            </span>
          </div>
          <button
            type="button"
            onClick={closeVirtualKeyboard}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
            <span>Cerrar (○)</span>
          </button>
        </div>

        {/* Live Input Preview */}
        <div className="rounded-xl bg-black/60 border border-white/15 px-3.5 py-2.5 flex items-center justify-between gap-2">
          <span className="font-mono-nums text-sm sm:text-base text-white break-all min-h-[24px]">
            {activeValue
              ? isPassword
                ? '•'.repeat(activeValue.length)
                : activeValue
              : ''}
            <span className="inline-block w-0.5 h-4 bg-[#e50914] align-middle ml-0.5 animate-pulse" />
          </span>
          <span className="text-[11px] font-mono-nums text-zinc-400 shrink-0">
            {activeValue.length} car.
          </span>
        </div>

        {/* Quick Email & URL Tokens */}
        {!isPassword && (
          <div className="flex flex-wrap gap-1.5">
            {QUICK_TOKENS.map((tok) => (
              <button
                key={tok}
                type="button"
                onClick={() => appendText(tok)}
                className="px-2.5 py-1.5 rounded-lg bg-[#1c1f2e] hover:bg-[#272b3f] border border-white/10 text-xs font-semibold text-zinc-200 font-mono-nums transition-colors"
              >
                {tok}
              </button>
            ))}
          </div>
        )}

        {/* QWERTY Key Grid */}
        <div className="space-y-1.5">
          {rows.map((row, rowIdx) => (
            <div key={rowIdx} className="grid grid-cols-10 gap-1.5">
              {row.map((keyChar, colIdx) => (
                <button
                  key={`${rowIdx}_${keyChar}`}
                  type="button"
                  data-tv-default={rowIdx === 1 && colIdx === 0 ? 'true' : undefined}
                  onClick={() => appendText(keyChar)}
                  className="h-10 sm:h-11 rounded-lg bg-[#1b1d28] hover:bg-[#282b3b] border border-white/10 text-sm sm:text-base font-bold text-white flex items-center justify-center transition-colors"
                >
                  {keyChar}
                </button>
              ))}
            </div>
          ))}
        </div>

        {/* Action Row */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
          <button
            type="button"
            onClick={() =>
              setLayout((prev) =>
                prev === 'lower' ? 'upper' : prev === 'upper' ? 'symbols' : 'lower'
              )
            }
            className="px-3 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-xs font-bold text-white"
          >
            {layout === 'lower' ? 'ABC (L1)' : layout === 'upper' ? '#+= (L1)' : 'abc (L1)'}
          </button>

          <button
            type="button"
            onClick={() => appendText(' ')}
            className="px-3 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-xs font-bold text-white inline-flex items-center justify-center gap-1.5"
          >
            <Space className="w-3.5 h-3.5" />
            <span>Espacio (□)</span>
          </button>

          <button
            type="button"
            onClick={handleBackspace}
            className="px-3 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-xs font-bold text-amber-200 inline-flex items-center justify-center gap-1.5"
          >
            <Delete className="w-3.5 h-3.5" />
            <span>Borrar (△)</span>
          </button>

          <button
            type="button"
            onClick={handleClear}
            className="px-3 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-xs font-semibold text-zinc-300"
          >
            Vaciar
          </button>

          <button
            type="button"
            onClick={() => updateVirtualKeyboardValue(activeValue, true)}
            className="col-span-2 sm:col-span-1 px-3 py-2.5 rounded-xl bg-[#e50914] hover:bg-red-600 text-xs font-bold text-white inline-flex items-center justify-center gap-1.5"
          >
            <Check className="w-4 h-4" />
            <span>Listo (R1)</span>
          </button>
        </div>

        <p className="text-[11px] text-zinc-400 text-center">
          Mando PS4: Cruceta mueve · ✕ escribe · □ espacio · △ borra · ○ cierra · R1 listo
        </p>
      </div>
    </div>
  );
}
