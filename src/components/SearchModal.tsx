import { useEffect, useRef, useState } from 'react';
import { Film, Keyboard, Search, Tv, X } from 'lucide-react';
import { useTvNavigation } from '../context/TvNavigationContext';
import {
  getDisplayTypeLabel,
  getMediaType,
  getPosterUrl,
  getRating,
  getTitle,
  getYear,
  tmdbFetch,
} from '../config/tmdb';
import type { MediaItem, MediaType } from '../types/app';
import { mergeBilingualSearchResults, sanitizeSearchQuery } from '../utils/search';

interface SearchModalProps {
  isOpen: boolean;
  apiKey: string;
  language: 'es-ES' | 'en-US';
  onChangeLanguage?: (lang: 'es-ES' | 'en-US') => void;
  onClose: () => void;
  onSelectMedia: (item: MediaItem, mediaType: MediaType) => void;
}

function SearchPosterThumbnail({
  item,
  mediaType,
}: {
  item: MediaItem;
  mediaType: MediaType;
}) {
  const poster = getPosterUrl(item);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [poster]);

  return (
    <div className="w-12 h-16 rounded-lg bg-zinc-900 overflow-hidden shrink-0 border border-white/10">
      {poster && !imgFailed ? (
        <img
          src={poster}
          alt={getTitle(item)}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <div
          aria-hidden="true"
          className="w-full h-full flex items-center justify-center bg-gradient-to-br from-zinc-800 via-zinc-900 to-black text-zinc-500"
        >
          {mediaType === 'tv' ? <Tv className="w-4 h-4" /> : <Film className="w-4 h-4" />}
        </div>
      )}
    </div>
  );
}

export function SearchModal({
  isOpen,
  apiKey,
  language,
  onChangeLanguage,
  onClose,
  onSelectMedia,
}: SearchModalProps) {
  const { openVirtualKeyboardForElement } = useTvNavigation();
  const [queryText, setQueryText] = useState('');
  const [results, setResults] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const isEnglish = language === 'en-US';
  const cleanedQuery = sanitizeSearchQuery(queryText);

  useEffect(() => {
    if (!isOpen) return;
    if (!cleanedQuery) {
      setResults([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      const primaryLang = language === 'en-US' ? 'en-US' : 'es-ES';
      const secondaryLang = primaryLang === 'en-US' ? 'es-ES' : 'en-US';

      try {
        const [primaryRes, secondaryRes] = await Promise.allSettled([
          tmdbFetch<{ results?: MediaItem[] }>(
            '/search/multi',
            { query: cleanedQuery, include_adult: 'false', page: 1 },
            apiKey,
            primaryLang
          ),
          tmdbFetch<{ results?: MediaItem[] }>(
            '/search/multi',
            { query: cleanedQuery, include_adult: 'false', page: 1 },
            apiKey,
            secondaryLang
          ),
        ]);

        if (cancelled) return;

        const primaryList =
          primaryRes.status === 'fulfilled' && Array.isArray(primaryRes.value.results)
            ? primaryRes.value.results
            : [];
        const secondaryList =
          secondaryRes.status === 'fulfilled' && Array.isArray(secondaryRes.value.results)
            ? secondaryRes.value.results
            : [];

        const merged = mergeBilingualSearchResults(primaryList, secondaryList);
        setResults(merged.slice(0, 20));
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 260);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOpen, cleanedQuery, apiKey, language]);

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
        <div className="flex items-center gap-2.5 sm:gap-3 px-4 py-3.5 border-b border-white/10">
          <Search className="w-5 h-5 text-zinc-400 shrink-0" />
          <input
            ref={searchInputRef}
            data-tv-default="true"
            type="text"
            autoFocus
            aria-label="Buscar películas, series o anime"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder={
              isEnglish
                ? 'Search movies, series or anime (English)...'
                : 'Buscar películas, series o anime (Español / Inglés)...'
            }
            className="w-full bg-transparent text-sm sm:text-base text-white placeholder-zinc-500 focus:outline-none min-w-0"
          />
          {onChangeLanguage && (
            <div
              role="group"
              aria-label="Idioma de búsqueda ES o ING"
              className="inline-flex items-center p-0.5 rounded-lg bg-zinc-900 border border-white/10 shrink-0"
            >
              <button
                type="button"
                onClick={() => onChangeLanguage('es-ES')}
                aria-pressed={!isEnglish}
                className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors ${
                  !isEnglish ? 'bg-[#e50914] text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                ES
              </button>
              <button
                type="button"
                onClick={() => onChangeLanguage('en-US')}
                aria-pressed={isEnglish}
                className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors ${
                  isEnglish ? 'bg-[#e50914] text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                ING
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => searchInputRef.current && openVirtualKeyboardForElement(searchInputRef.current)}
            aria-label="Abrir teclado en pantalla"
            title="Teclado para mando"
            className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 hover:text-white inline-flex items-center gap-1.5 text-xs font-semibold shrink-0"
          >
            <Keyboard className="w-4 h-4" />
            <span className="hidden sm:inline">Teclado</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar buscador"
            className="w-8 h-8 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[65vh] overflow-y-auto p-3 space-y-2">
          {!cleanedQuery ? (
            <p className="text-center text-sm text-zinc-500 py-10">
              Escribe un título en español o inglés para buscar (pulsa ✕ en el mando para usar el teclado).
            </p>
          ) : loading ? (
            <p className="text-center text-sm text-zinc-400 py-10">Buscando en español e inglés...</p>
          ) : results.length === 0 ? (
            <p className="text-center text-sm text-zinc-400 py-10">
              Sin resultados para &ldquo;{cleanedQuery}&rdquo;.
            </p>
          ) : (
            results.map((item) => {
              const mediaType = getMediaType(item);
              const year = getYear(item);
              const hasRating = Number(item.vote_average || 0) > 0;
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
                  <SearchPosterThumbnail item={item} mediaType={mediaType} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-white truncate">{getTitle(item)}</p>
                    <p className="text-xs text-zinc-400 font-mono-nums mt-0.5">
                      {getDisplayTypeLabel(item, mediaType)}
                      {year !== '—' ? ` · ${year}` : ''}
                      {hasRating ? ` · ★ ${getRating(item)}` : ''}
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
