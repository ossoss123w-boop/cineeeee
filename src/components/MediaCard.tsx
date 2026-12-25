import { useState } from 'react';
import { Heart, Info, Play, Plus, Check, Trash2 } from 'lucide-react';
import {
  getBackdropUrl,
  getDisplayTypeLabel,
  getMediaType,
  getRating,
  getTitle,
  getYear,
} from '../config/tmdb';
import type { MediaItem, MediaType, WatchHistoryItem } from '../types/app';
import { formatClock } from '../utils/security';

interface MediaCardProps {
  item: MediaItem | WatchHistoryItem;
  mediaTypeFallback?: MediaType;
  rankedIndex?: number;
  isFavorite: boolean;
  isInMyList: boolean;
  historyEntry?: WatchHistoryItem | null;
  gridMode?: boolean;
  onPlay: (item: MediaItem, mediaType: MediaType, historyEntry?: WatchHistoryItem | null) => void;
  onOpenDetail: (item: MediaItem, mediaType: MediaType) => void;
  onToggleFavorite: (item: MediaItem, mediaType: MediaType) => void;
  onToggleMyList: (item: MediaItem, mediaType: MediaType) => void;
  onRemoveHistory?: (mediaType: MediaType, id: number) => void;
}

export function MediaCard({
  item,
  mediaTypeFallback = 'movie',
  rankedIndex,
  isFavorite,
  isInMyList,
  historyEntry,
  gridMode = false,
  onPlay,
  onOpenDetail,
  onToggleFavorite,
  onToggleMyList,
  onRemoveHistory,
}: MediaCardProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const mediaType = getMediaType(item, mediaTypeFallback);
  const title = getTitle(item);
  const year = getYear(item);
  const rating = getRating(item);
  const typeLabel = getDisplayTypeLabel(item, mediaType);
  const imgUrl = getBackdropUrl(item, 'w780');

  const posSec = historyEntry?.positionSeconds ?? 0;
  const durSec = historyEntry?.durationSeconds ?? 0;
  const progressPct =
    historyEntry?.progressPercent ??
    (durSec > 0 ? Math.min(100, Math.max(0, Math.round((posSec / durSec) * 100))) : posSec > 0 ? 15 : 0);

  return (
    <article
      className={`group relative rounded-xl bg-[#141418] border border-white/10 overflow-hidden transition-transform duration-200 hover:-translate-y-1 hover:border-white/25 ${
        gridMode ? 'w-full' : 'w-[260px] sm:w-[290px] shrink-0'
      }`}
    >
      {/* Thumbnail */}
      <div
        onClick={() =>
          historyEntry
            ? onPlay(item, mediaType, historyEntry)
            : onOpenDetail(item, mediaType)
        }
        className="relative aspect-video bg-zinc-900 overflow-hidden cursor-pointer"
      >
        {imgUrl && !imgFailed ? (
          <img
            src={imgUrl}
            alt={title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-zinc-900 via-[#1a1114] to-zinc-950 flex flex-col items-center justify-center p-4 text-center">
            <span className="text-xs font-semibold text-zinc-400">{typeLabel}</span>
            <span className="text-sm font-bold text-white line-clamp-2 mt-1">{title}</span>
          </div>
        )}

        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent" />

        {typeof rankedIndex === 'number' && (
          <span className="absolute top-2.5 left-2.5 font-display text-3xl leading-none text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
            {rankedIndex + 1}
          </span>
        )}

        {/* Quick Play Overlay */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onPlay(item, mediaType, historyEntry);
          }}
          aria-label={`Reproducir ${title}`}
          className="absolute inset-0 m-auto w-11 h-11 rounded-full bg-white/95 hover:bg-white text-black flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus:opacity-100 transition-opacity shadow-xl"
        >
          <Play className="w-5 h-5 fill-current ml-0.5" />
        </button>

        {/* Exact timestamp indicator on Continue Watching */}
        {historyEntry && (
          <div className="absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between text-[11px] font-mono-nums text-zinc-100">
            <span>
              {mediaType === 'tv'
                ? `T${historyEntry.lastSeason} · E${historyEntry.lastEpisode}`
                : 'Reanudar'}
            </span>
            <span>
              {formatClock(posSec)}
              {durSec > 0 ? ` / ${formatClock(durSec)}` : ''}
            </span>
          </div>
        )}

        {/* Exact Progress Bar */}
        {historyEntry && (
          <div className="absolute bottom-0 inset-x-0 h-1 bg-white/20">
            <div
              className="h-full bg-[#e50914] transition-all"
              style={{ width: `${Math.max(4, progressPct)}%` }}
            />
          </div>
        )}
      </div>

      {/* Card Footer */}
      <div className="p-3.5 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <button
            type="button"
            onClick={() => onOpenDetail(item, mediaType)}
            className="text-left min-w-0 flex-1"
          >
            <h3 className="text-sm font-bold text-white truncate hover:text-[#e50914] transition-colors">
              {title}
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5 font-mono-nums">
              {typeLabel} · {year} · ★ {rating}
            </p>
          </button>
        </div>

        <div className="flex items-center justify-between gap-1.5 pt-0.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onToggleFavorite(item, mediaType)}
              aria-label={isFavorite ? 'Quitar de Me gusta' : 'Me gusta / Favorito'}
              title={isFavorite ? 'En Mis favoritos' : 'Me gusta / Favorito'}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 border transition-colors whitespace-nowrap ${
                isFavorite
                  ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                  : 'bg-zinc-900 hover:bg-zinc-800 border-white/10 text-zinc-300 hover:text-white'
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
              <span>{isFavorite ? 'Te gusta' : 'Me gusta'}</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleMyList(item, mediaType)}
              aria-label={isInMyList ? 'Quitar de Mi Lista' : 'Añadir a Mi Lista'}
              title={isInMyList ? 'En Mi Lista' : 'Añadir a Mi Lista'}
              className={`w-8 h-8 rounded-lg flex items-center justify-center border transition-colors ${
                isInMyList
                  ? 'bg-white text-black border-white'
                  : 'bg-zinc-900 hover:bg-zinc-800 border-white/10 text-zinc-300 hover:text-white'
              }`}
            >
              {isInMyList ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            </button>
          </div>

          <div className="flex items-center gap-1">
            {onRemoveHistory && historyEntry && (
              <button
                type="button"
                onClick={() => onRemoveHistory(mediaType, item.id)}
                aria-label={`Quitar ${title} de Continuar viendo`}
                title="Quitar de Continuar viendo"
                className="w-8 h-8 rounded-lg bg-zinc-900 hover:bg-red-950/60 border border-white/10 hover:border-red-500/40 text-zinc-400 hover:text-red-200 flex items-center justify-center transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenDetail(item, mediaType)}
              aria-label={`Detalles de ${title}`}
              title="Más información"
              className="w-8 h-8 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-300 hover:text-white flex items-center justify-center transition-colors"
            >
              <Info className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
