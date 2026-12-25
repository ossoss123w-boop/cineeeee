import { useRef, useState, type FormEvent } from 'react';
import { Keyboard, Tv, X } from 'lucide-react';
import { useTvNavigation } from '../context/TvNavigationContext';
import type { MediaItem } from '../types/app';
import { getTitle } from '../config/tmdb';

interface WatchLobbyModalProps {
  isOpen: boolean;
  quickMovies: MediaItem[];
  onClose: () => void;
  onJoinRoom: (roomId: string) => void;
  onCreateRoom: (movie?: MediaItem) => Promise<void>;
}

export function WatchLobbyModal({
  isOpen,
  quickMovies,
  onClose,
  onJoinRoom,
  onCreateRoom,
}: WatchLobbyModalProps) {
  const { openVirtualKeyboardForElement } = useTvNavigation();
  const [codeInput, setCodeInput] = useState('');
  const [creating, setCreating] = useState(false);
  const codeInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const handleJoin = (e: FormEvent) => {
    e.preventDefault();
    const raw = codeInput.trim();
    if (!raw) return;
    const match = raw.match(/#?watch\/([a-zA-Z0-9_-]+)/);
    const extracted = match ? match[1] : raw.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!extracted) return;
    onJoinRoom(extracted);
    onClose();
  };

  const handleCreate = async (movie?: MediaItem) => {
    setCreating(true);
    try {
      await onCreateRoom(movie);
      onClose();
    } finally {
      setCreating(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Salas Watch2Together"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[75] bg-black/80 backdrop-blur-xl flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#141418] border border-white/10 p-6 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Tv className="w-5 h-5 text-[#e50914]" />
            <h2 className="text-lg font-bold text-white">Watch2Together</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar Watch2Together"
            className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-300 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleJoin} className="space-y-2">
          <label htmlFor="watch-room-code" className="block text-xs font-semibold text-zinc-300">
            Entrar con código o enlace de sala
          </label>
          <div className="flex gap-2">
            <input
              ref={codeInputRef}
              data-tv-default="true"
              id="watch-room-code"
              type="text"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder="Ej: MONTA-AB12CD o enlace"
              className="flex-1 px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-white/15 text-sm text-white placeholder-zinc-500 focus:outline-none"
            />
            <button
              type="button"
              aria-label="Teclado en pantalla para código de sala"
              onClick={() => codeInputRef.current && openVirtualKeyboardForElement(codeInputRef.current)}
              className="px-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-200 flex items-center justify-center shrink-0"
            >
              <Keyboard className="w-4 h-4" />
            </button>
            <button
              type="submit"
              className="px-4 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-black text-xs font-bold shrink-0"
            >
              Unirse
            </button>
          </div>
        </form>

        <div className="border-t border-white/10 pt-4 space-y-2.5">
          <p className="text-xs font-semibold text-zinc-300">O crea una sala nueva ahora</p>
          {quickMovies.slice(0, 3).map((movie) => (
            <button
              key={movie.id}
              type="button"
              disabled={creating}
              onClick={() => handleCreate(movie)}
              className="w-full text-left px-3.5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/10 flex items-center justify-between gap-2 text-xs text-white transition-colors"
            >
              <span className="truncate font-semibold">{getTitle(movie)}</span>
              <span className="text-[#e50914] font-semibold shrink-0">Crear sala →</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
