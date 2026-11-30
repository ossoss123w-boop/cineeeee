import { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import { getDisplayTypeLabel, getMediaType, getPosterUrl, getRating, getTitle, getYear, tmdbFetch } from '../config/tmdb';
import type { MediaItem, MediaType } from '../types/app';

interface SearchModalProps {
  isOpen: boolean;
  apiKey: string;
  language: string;
  onClose: () => void;
  onSelectMedia: (item: MediaItem, mediaType: MediaType) => void;
}

export function SearchModal({
  isOpen,
  apiKey,
  language,
  onClose,
  onSelectMedia,
}: SearchModalProps) {
  const [queryText, setQueryText] = useState('');
  const [results, setResults] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = queryText.trim();
    if (!trimmed) {
      setResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const data = await tmdbFetch<{ results?: MediaItem[] }>(
          '/search/multi',
          { query: trimmed, include_adult: 'false', page: 1 },
          apiKey,
          language
        );
        const filtered = (data.results || []).filter(
          (r) => r.media_type === 'movie' || r.media_type === 'tv'
        );
        setResults(filtered.slice(0, 18));
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 280);
    return () => window.clearTimeout(timer);
  }, [isOpen, queryText, apiKey, language]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Buscador global"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-xl flex items-start justify-center p-4 pt-16 sm:pt-24"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-[#141418] border border-white/10 shadow-2xl overflow-hidden">
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-white/10">
          <Search className="w-5 h-5 text-zinc-400 shrink-0" />
          <input
            type="text"
            autoFocus
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Buscar películas, series o anime..."
            className="w-full bg-transparent text-sm sm:text-base text-white placeholder-zinc-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar buscador"
            className="w-8 h-8 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[65vh] overflow-y-auto p-3 space-y-2">
          {!queryText.trim() ? (
            <p className="text-center text-sm text-zinc-500 py-10">
              Escribe un título para buscar en tiempo real.
            </p>
          ) : loading ? (
            <p className="text-center text-sm text-zinc-400 py-10">Buscando...</p>
          ) : results.length === 0 ? (
            <p className="text-center text-sm text-zinc-400 py-10">
              Sin resultados para "{queryText}".
            </p>
          ) : (
            results.map((item) => {
              const mediaType = getMediaType(item);
              const poster = getPosterUrl(item);
              return (
                <button
                  key={`${mediaType}_${item.id}`}
                  type="button"
                  onClick={() => {
                    onSelectMedia(item, mediaType);
                    onClose();
                  }}
                  className="w-full flex items-center gap-3.5 p-2.5 rounded-xl hover:bg-white/5 text-left transition-colors"
                >
                  <div className="w-12 h-16 rounded-lg bg-zinc-900 overflow-hidden shrink-0 border border-white/10">
                    {poster ? (
                      <img
                        src={poster}
                        alt={getTitle(item)}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[10px] text-zinc-500">
                        N/A
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-white truncate">{getTitle(item)}</p>
                    <p className="text-xs text-zinc-400 font-mono-nums mt-0.5">
                      {getDisplayTypeLabel(item, mediaType)} · {getYear(item)} · ★ {getRating(item)}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
