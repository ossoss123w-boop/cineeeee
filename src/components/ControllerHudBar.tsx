import { Gamepad2 } from 'lucide-react';
import { useTvNavigation } from '../context/TvNavigationContext';

export function ControllerHudBar() {
  const { tvModeActive, gamepadConnected, gamepadLabel, isPlayerOpen, virtualKeyboard } =
    useTvNavigation();

  if ((!tvModeActive && !gamepadConnected) || virtualKeyboard) return null;

  return (
    <div
      data-tv-skip="true"
      className="fixed bottom-3 left-1/2 -translate-x-1/2 z-[95] pointer-events-none px-3.5 py-2 rounded-xl bg-[#0d0e14]/92 backdrop-blur-xl border border-white/15 shadow-2xl flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-zinc-200 max-w-[95vw]"
    >
      <span className="inline-flex items-center gap-1.5 font-bold text-white">
        <Gamepad2 className="w-3.5 h-3.5 text-[#e50914]" />
        <span>{gamepadConnected ? gamepadLabel : 'Modo Mando TV'}</span>
      </span>
      <span>Cruceta: Mover</span>
      <span>✕: OK / Teclado</span>
      <span>○: Volver</span>
      {isPlayerOpen ? (
        <>
          <span>□: Play/Pausa</span>
          <span>L1/R1: ±10s</span>
          <span>△: Pantalla completa</span>
          <span>Options: Servidores</span>
        </>
      ) : (
        <span>□: Buscar</span>
      )}
    </div>
  );
}
