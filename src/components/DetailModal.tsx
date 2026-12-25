import { useEffect, useState } from 'react';
import { Bookmark, Check, Heart, Play, Plus, Tv, X } from 'lucide-react';
import {
  getBackdropUrl,
  getDisplayTypeLabel,
  getPosterUrl,
  getRating,
  getTmdbImageBase,
  getTitle,
  getYear,
  tmdbFetch,
} from '../config/tmdb';
import type { EpisodeSummary, MediaItem, MediaType, WatchHistoryItem } from '../types/app';
import { formatClock, sanitizeHttpUrl } from '../utils/security';

interface DetailFullData extends MediaItem {
  genres?: { id: number; name: string }[];
  runtime?: number;
  episode_run_time?: number[];
  number_of_seasons?: number;
  seasons?: { season_number: number; name: string; episode_count: number }[];
  credits?: {
    cast?: { id: number; name: string; character?: string; profile_path?: string | null }[];
  };
}

interface DetailModalProps {
  item: MediaItem | null;
  mediaType: MediaType;
  apiKey: string;
  language: string;
  isFavorite: boolean;
  isInMyList: boolean;
  isInWatchlist: boolean;
  historyEntry?: WatchHistoryItem | null;
  onClose: () => void;
  onPlay: (item: MediaItem, mediaType: MediaType, opts?: { season?: number; episode?: number; episodes?: EpisodeSummary[]; imdbId?: string; resumeSeconds?: number }) => void;
  onStartWatchTogether: (item: MediaItem, mediaType: MediaType, opts?: { season?: number; episode?: number; episodes?: EpisodeSummary[]; imdbId?: string }) => void;
  onToggleFavorite: (item: MediaItem, mediaType: MediaType) => void;
  onToggleMyList: (item: MediaItem, mediaType: MediaType) => void;
  onToggleWatchlist: (item: MediaItem, mediaType: MediaType) => void;
}

export function DetailModal({
  item,
  mediaType,
  apiKey,
  language,
  isFavorite,
  isInMyList,
  isInWatchlist,
  historyEntry,
  onClose,
  onPlay,
  onStartWatchTogether,
  onToggleFavorite,
  onToggleMyList,
  onToggleWatchlist,
}: DetailModalProps) {
  const [fullData, setFullData] = useState<DetailFullData | null>(null);
  const [selectedSeason, setSelectedSeason] = useState(1);
  const [episodes, setEpisodes] = useState<EpisodeSummary[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);

  useEffect(() => {
    if (!item) {
      setFullData(null);
      setEpisodes([]);
      return;
    }
    let active = true;
    const loadDetail = async () => {
      try {
        const data = await tmdbFetch<DetailFullData>(
          `/${mediaType}/${item.id}`,
          { append_to_response: 'credits,external_ids' },
          apiKey,
          language
        );
        if (!active) return;
        setFullData(data);
        if (mediaType === 'tv') {
          const initialSeason = historyEntry?.lastSeason || 1;
          setSelectedSeason(initialSeason);
        }
      } catch {
        if (active) setFullData(item as DetailFullData);
      }
    };
    loadDetail();
    return () => {
      active = false;
    };
  }, [item, mediaType, apiKey, language, historyEntry?.lastSeason]);

  useEffect(() => {
    if (!item || mediaType !== 'tv') return;
    let active = true;
    const loadSeason = async () => {
      setLoadingEpisodes(true);
      try {
        const data = await tmdbFetch<{ episodes?: EpisodeSummary[] }>(
          `/tv/${item.id}/season/${selectedSeason}`,
          {},
          apiKey,
          language
        );
        if (active) setEpisodes(data.episodes || []);
      } catch {
        if (active) setEpisodes([]);
      } finally {
        if (active) setLoadingEpisodes(false);
      }
    };
    loadSeason();
    return () => {
      active = false;
    };
  }, [item, mediaType, selectedSeason, apiKey, language]);

  if (!item) return null;

  const data = fullData || (item as DetailFullData);
  const title = getTitle(data);
  const backdrop = getBackdropUrl(data, 'original');
  const poster = getPosterUrl(data);
  const imdbId = data.external_ids?.imdb_id || data.imdb_id || '';
  const seasons = (data.seasons || []).filter((s) => s.season_number >= 1);
  const cast = (data.credits?.cast || []).slice(0, 12);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[65] bg-black/80 backdrop-blur-xl overflow-y-auto p-4 sm:p-6"
    >
      <div className="max-w-5xl mx-auto my-6 rounded-2xl bg-[#141418] border border-white/10 overflow-hidden shadow-2xl">
        {/* Backdrop */}
        <div className="relative h-64 sm:h-80 bg-zinc-900">
          {backdrop && (
            <img
              src={backdrop}
              alt={title}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#141418] via-[#141418]/45 to-black/30" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar detalle"
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-black/70 hover:bg-black text-white border border-white/15 flex items-center justify-center transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 sm:px-8 pb-8 -mt-20 relative z-10 space-y-6">
          <div className="flex flex-col sm:flex-row gap-6 items-start">
            {poster && (
              <img
                src={poster}
                alt={title}
                referrerPolicy="no-referrer"
                className="w-32 sm:w-40 rounded-xl border border-white/15 shadow-2xl hidden sm:block shrink-0"
              />
            )}

            <div className="space-y-3 flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300 font-mono-nums">
                <span>{getDisplayTypeLabel(data, mediaType)}</span>
                <span>·</span>
                <span>{getYear(data)}</span>
                <span>·</span>
                <span className="text-amber-300">★ {getRating(data)}</span>
                {data.genres && data.genres.length > 0 && (
                  <>
                    <span>·</span>
                    <span className="text-zinc-400">
                      {data.genres.slice(0, 3).map((g) => g.name).join(', ')}
                    </span>
                  </>
                )}
              </div>

              <h2 className="text-2xl sm:text-4xl font-extrabold text-white text-balance">
                {title}
              </h2>

              <p className="text-sm text-zinc-300 leading-relaxed">
                {data.overview || 'Sinopsis no disponible en español para este título.'}
              </p>

              <div className="flex flex-wrap items-center gap-2.5 pt-2">
                <button
                  type="button"
                  data-tv-default="true"
                  onClick={() =>
                    onPlay(data, mediaType, {
                      season: selectedSeason,
                      episode: historyEntry?.lastEpisode || episodes[0]?.episode_number || 1,
                      episodes,
                      imdbId,
                      resumeSeconds: historyEntry?.positionSeconds || 0,
                    })
                  }
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-black text-sm font-semibold transition-colors whitespace-nowrap"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>
                    {historyEntry && historyEntry.positionSeconds > 0
                      ? `Reanudar (${formatClock(historyEntry.positionSeconds)})`
                      : 'Reproducir'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onStartWatchTogether(data, mediaType, {
                      season: selectedSeason,
                      episode: historyEntry?.lastEpisode || episodes[0]?.episode_number || 1,
                      episodes,
                      imdbId,
                    })
                  }
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#e50914] hover:bg-red-600 text-white text-sm font-semibold transition-colors whitespace-nowrap"
                >
                  <Tv className="w-4 h-4" />
                  <span>Watch2Together</span>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleFavorite(data, mediaType)}
                  className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-semibold transition-colors whitespace-nowrap ${
                    isFavorite
                      ? 'bg-rose-500/20 border-rose-500/40 text-rose-200'
                      : 'bg-zinc-800/90 hover:bg-zinc-700 border-white/15 text-white'
                  }`}
                >
                  <Heart className={`w-4 h-4 ${isFavorite ? 'fill-current' : ''}`} />
                  <span>{isFavorite ? 'Te gusta' : 'Me gusta / Favorito'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleMyList(data, mediaType)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-zinc-800/90 hover:bg-zinc-700 border border-white/15 text-white text-sm font-semibold transition-colors whitespace-nowrap"
                >
                  {isInMyList ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                  <span>{isInMyList ? 'En Mi Lista' : 'Mi Lista'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleWatchlist(data, mediaType)}
                  className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border text-sm font-semibold transition-colors whitespace-nowrap ${
                    isInWatchlist
                      ? 'bg-indigo-500/20 border-indigo-400/40 text-indigo-200'
                      : 'bg-zinc-800/90 hover:bg-zinc-700 border-white/15 text-white'
                  }`}
                >
                  <Bookmark className={`w-4 h-4 ${isInWatchlist ? 'fill-current' : ''}`} />
                  <span>{isInWatchlist ? 'Por ver ✓' : 'Por ver'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Cast */}
          {cast.length > 0 && (
            <div className="space-y-3 border-t border-white/10 pt-6">
              <h3 className="text-base font-bold text-white">Reparto principal</h3>
              <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                {cast.map((actor) => {
                  const faceUrl = actor.profile_path
                    ? sanitizeHttpUrl(`${getTmdbImageBase('w185')}${actor.profile_path}`)
                    : '';
                  return (
                    <div
                      key={actor.id}
                      className="w-28 shrink-0 rounded-xl bg-zinc-900 border border-white/10 overflow-hidden"
                    >
                      <div className="h-32 bg-zinc-800">
                        {faceUrl ? (
                          <img
                            src={faceUrl}
                            alt={actor.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-xs text-zinc-500">
                            Sin foto
                          </div>
                        )}
                      </div>
                      <div className="p-2">
                        <p className="text-xs font-semibold text-white truncate">{actor.name}</p>
                        <p className="text-[11px] text-zinc-400 truncate">{actor.character || ''}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Seasons & Episodes */}
          {mediaType === 'tv' && (
            <div className="space-y-4 border-t border-white/10 pt-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h3 className="text-lg font-bold text-white">Temporadas y episodios</h3>
                {seasons.length > 0 && (
                  <div className="flex items-center gap-2.5">
                    <label htmlFor="detail-season-select" className="text-xs font-medium text-zinc-400">
                      Temporada
                    </label>
                    <select
                      id="detail-season-select"
                      value={selectedSeason}
                      onChange={(e) => setSelectedSeason(Number(e.target.value))}
                      className="px-3.5 py-2 rounded-xl bg-zinc-900 border border-white/15 text-sm text-white focus:outline-none"
                    >
                      {seasons.map((s) => (
                        <option key={s.season_number} value={s.season_number}>
                          {s.name || `Temporada ${s.season_number}`} ({s.episode_count} ep.)
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {loadingEpisodes ? (
                <p className="text-sm text-zinc-400">Cargando episodios...</p>
              ) : (
                <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                  {episodes.map((ep) => {
                    const stillUrl = ep.still_path
                      ? sanitizeHttpUrl(`${getTmdbImageBase('w780')}${ep.still_path}`)
                      : '';
                    return (
                      <div
                        key={ep.episode_number}
                        className="flex flex-col sm:flex-row gap-3 p-3 rounded-xl bg-zinc-900/80 border border-white/10 hover:border-white/25 transition-colors"
                      >
                        <div className="w-full sm:w-40 aspect-video rounded-lg bg-zinc-800 overflow-hidden shrink-0">
                          {stillUrl ? (
                            <img
                              src={stillUrl}
                              alt={ep.name || `Episodio ${ep.episode_number}`}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-xs text-zinc-500">
                              E{ep.episode_number}
                            </div>
                          )}
                        </div>
                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-sm font-bold text-white truncate">
                              {ep.episode_number}. {ep.name || `Episodio ${ep.episode_number}`}
                            </h4>
                            <button
                              type="button"
                              onClick={() =>
                                onPlay(data, 'tv', {
                                  season: selectedSeason,
                                  episode: ep.episode_number,
                                  episodes,
                                  imdbId,
                                })
                              }
                              className="px-3 py-1.5 rounded-lg bg-white hover:bg-zinc-200 text-black text-xs font-semibold inline-flex items-center gap-1 shrink-0"
                            >
                              <Play className="w-3 h-3 fill-current" />
                              <span>Ver</span>
                            </button>
                          </div>
                          <p className="text-xs text-zinc-400 line-clamp-2">
                            {ep.overview || 'Sin descripción disponible.'}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
