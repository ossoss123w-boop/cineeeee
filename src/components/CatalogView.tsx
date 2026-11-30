import { useEffect, useState } from 'react';
import { tmdbFetch } from '../config/tmdb';
import type {
  LibraryTab,
  MediaItem,
  MediaType,
  SavedMediaItem,
  ViewName,
  WatchHistoryItem,
} from '../types/app';
import { MediaCard } from './MediaCard';

interface CatalogViewProps {
  viewName: Exclude<ViewName, 'home' | 'amigos' | 'watch'>;
  libraryTab: LibraryTab;
  onChangeLibraryTab: (tab: LibraryTab) => void;
  apiKey: string;
  language: string;
  mylist: SavedMediaItem[];
  favorites: SavedMediaItem[];
  watchlist: SavedMediaItem[];
  history: WatchHistoryItem[];
  isFavorite: (id: number, mediaType: MediaType) => boolean;
  isInMyList: (id: number, mediaType: MediaType) => boolean;
  getHistoryFor: (id: number, mediaType: MediaType) => WatchHistoryItem | null;
  onPlay: (item: MediaItem, mediaType: MediaType, historyEntry?: WatchHistoryItem | null) => void;
  onOpenDetail: (item: MediaItem, mediaType: MediaType) => void;
  onToggleFavorite: (item: MediaItem, mediaType: MediaType) => void;
  onToggleMyList: (item: MediaItem, mediaType: MediaType) => void;
  onRemoveHistory: (mediaType: MediaType, id: number) => void;
  onBackHome: () => void;
}

export function CatalogView({
  viewName,
  libraryTab,
  onChangeLibraryTab,
  apiKey,
  language,
  mylist,
  favorites,
  watchlist,
  history,
  isFavorite,
  isInMyList,
  getHistoryFor,
  onPlay,
  onOpenDetail,
  onToggleFavorite,
  onToggleMyList,
  onRemoveHistory,
  onBackHome,
}: CatalogViewProps) {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);

  // Filters
  const [movieCat, setMovieCat] = useState<'popular' | 'now_playing' | 'top_rated'>('popular');
  const [tvCat, setTvCat] = useState<'popular' | 'on_the_air' | 'top_rated'>('popular');
  const [discoverType, setDiscoverType] = useState<MediaType>('movie');
  const [discoverSort, setDiscoverSort] = useState<string>('popularity.desc');
  const [discoverGenre, setDiscoverGenre] = useState<string>('');

  useEffect(() => {
    setPage(1);
  }, [viewName, movieCat, tvCat, discoverType, discoverSort, discoverGenre]);

  useEffect(() => {
    if (viewName === 'mylist') return;
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        let endpoint = '/movie/popular';
        let params: Record<string, string | number | undefined> = { page };
        let fallbackType: MediaType = 'movie';

        if (viewName === 'movies') {
          endpoint = `/movie/${movieCat}`;
          fallbackType = 'movie';
        } else if (viewName === 'tv') {
          endpoint = `/tv/${tvCat}`;
          fallbackType = 'tv';
        } else if (viewName === 'anime') {
          endpoint = '/discover/tv';
          fallbackType = 'tv';
          params = {
            ...params,
            with_genres: '16',
            with_original_language: 'ja',
            sort_by: 'popularity.desc',
          };
        } else if (viewName === 'discover') {
          fallbackType = discoverType;
          endpoint = `/discover/${discoverType}`;
          params = {
            ...params,
            sort_by: discoverSort,
            with_genres: discoverGenre || undefined,
          };
        }

        const data = await tmdbFetch<{ results?: MediaItem[]; total_pages?: number }>(
          endpoint,
          params,
          apiKey,
          language
        );
        if (!active) return;
        const mapped = (data.results || []).map((r) => ({ ...r, media_type: fallbackType }));
        setTotalPages(data.total_pages || 1);
        setItems((prev) => (page === 1 ? mapped : [...prev, ...mapped]));
      } catch {
        if (active && page === 1) setItems([]);
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [viewName, page, movieCat, tvCat, discoverType, discoverSort, discoverGenre, apiKey, language]);

  const titles: Record<Exclude<ViewName, 'home' | 'amigos' | 'watch'>, { title: string; subtitle: string }> = {
    movies: { title: 'Películas', subtitle: 'Estrenos, éxitos y mejor valoradas.' },
    tv: { title: 'Series', subtitle: 'Temporadas y episodios actualizados.' },
    anime: { title: 'Anime', subtitle: 'Series de animación japonesa SUB / DUB.' },
    discover: { title: 'Explorar', subtitle: 'Filtra por formato, género u orden.' },
    mylist: {
      title:
        libraryTab === 'favorites'
          ? 'Mis favoritos (Me gusta)'
          : libraryTab === 'history'
            ? 'Continuar viendo'
            : libraryTab === 'watchlist'
              ? 'Por ver'
              : 'Mi Lista',
      subtitle: 'Sincronizado con tu cuenta de BY_MONTA.',
    },
  };

  const activeLibraryItems =
    libraryTab === 'favorites'
      ? favorites
      : libraryTab === 'history'
        ? history
        : libraryTab === 'watchlist'
          ? watchlist
          : mylist;

  const displayedItems = viewName === 'mylist' ? activeLibraryItems : items;

  return (
    <section className="pt-24 sm:pt-28 max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 pb-16 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
            {titles[viewName].title}
          </h1>
          <p className="text-sm text-zinc-400 mt-1">{titles[viewName].subtitle}</p>
        </div>

        {/* Dynamic Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {viewName === 'movies' && (
            <select
              value={movieCat}
              onChange={(e) => setMovieCat(e.target.value as 'popular' | 'now_playing' | 'top_rated')}
              className="px-3.5 py-2 rounded-xl bg-zinc-900 border border-white/15 text-xs sm:text-sm text-white"
            >
              <option value="popular">Populares</option>
              <option value="now_playing">En cartelera</option>
              <option value="top_rated">Mejor valoradas</option>
            </select>
          )}

          {viewName === 'tv' && (
            <select
              value={tvCat}
              onChange={(e) => setTvCat(e.target.value as 'popular' | 'on_the_air' | 'top_rated')}
              className="px-3.5 py-2 rounded-xl bg-zinc-900 border border-white/15 text-xs sm:text-sm text-white"
            >
              <option value="popular">Populares</option>
              <option value="on_the_air">En emisión</option>
              <option value="top_rated">Mejor valoradas</option>
            </select>
          )}

          {viewName === 'discover' && (
            <>
              <select
                value={discoverType}
                onChange={(e) => setDiscoverType(e.target.value as MediaType)}
                className="px-3.5 py-2 rounded-xl bg-zinc-900 border border-white/15 text-xs sm:text-sm text-white"
              >
                <option value="movie">Películas</option>
                <option value="tv">Series</option>
              </select>
              <select
                value={discoverGenre}
                onChange={(e) => setDiscoverGenre(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-zinc-900 border border-white/15 text-xs sm:text-sm text-white"
              >
                <option value="">Todos los géneros</option>
                <option value="28">Acción</option>
                <option value="35">Comedia</option>
                <option value="18">Drama</option>
                <option value="27">Terror</option>
                <option value="878">Ciencia ficción</option>
                <option value="16">Animación</option>
              </select>
              <select
                value={discoverSort}
                onChange={(e) => setDiscoverSort(e.target.value)}
                className="px-3.5 py-2 rounded-xl bg-zinc-900 border border-white/15 text-xs sm:text-sm text-white"
              >
                <option value="popularity.desc">Más populares</option>
                <option value="vote_average.desc">Mejor nota</option>
              </select>
            </>
          )}

          {viewName === 'mylist' && (
            <div
              role="tablist"
              aria-label="Colecciones personales"
              className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-zinc-900 border border-white/10"
            >
              {(
                [
                  { id: 'mylist', label: `Mi Lista (${mylist.length})` },
                  { id: 'favorites', label: `Favoritos (${favorites.length})` },
                  { id: 'watchlist', label: `Por ver (${watchlist.length})` },
                  { id: 'history', label: `Continuar viendo (${history.length})` },
                ] as { id: LibraryTab; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={libraryTab === tab.id}
                  onClick={() => onChangeLibraryTab(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold font-mono-nums transition-colors ${
                    libraryTab === tab.id
                      ? 'bg-white text-black'
                      : 'text-zinc-300 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {loading && page === 1 && viewName !== 'mylist' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="aspect-video rounded-xl bg-zinc-900 border border-white/5 skeleton-shimmer" />
          ))}
        </div>
      ) : displayedItems.length === 0 ? (
        <div className="py-20 text-center space-y-4">
          <p className="text-base text-zinc-400">No hay títulos guardados en esta sección.</p>
          <button
            type="button"
            onClick={onBackHome}
            className="px-5 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-black text-sm font-semibold"
          >
            Explorar inicio
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {displayedItems.map((item) => {
            const mediaType: MediaType =
              item.media_type || (viewName === 'tv' || viewName === 'anime' ? 'tv' : 'movie');
            const hist =
              viewName === 'mylist' && libraryTab === 'history'
                ? (item as WatchHistoryItem)
                : getHistoryFor(item.id, mediaType);
            return (
              <MediaCard
                key={`${mediaType}_${item.id}`}
                item={item}
                mediaTypeFallback={mediaType}
                gridMode
                isFavorite={isFavorite(item.id, mediaType)}
                isInMyList={isInMyList(item.id, mediaType)}
                historyEntry={hist}
                onPlay={onPlay}
                onOpenDetail={onOpenDetail}
                onToggleFavorite={onToggleFavorite}
                onToggleMyList={onToggleMyList}
                onRemoveHistory={
                  viewName === 'mylist' && libraryTab === 'history' ? onRemoveHistory : undefined
                }
              />
            );
          })}
        </div>
      )}

      {viewName !== 'mylist' && page < Math.min(totalPages, 20) && (
        <div className="flex justify-center pt-4">
          <button
            type="button"
            disabled={loading}
            onClick={() => setPage((p) => p + 1)}
            className="px-6 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-white/15 text-white text-sm font-semibold disabled:opacity-50"
          >
            {loading ? 'Cargando...' : 'Cargar más resultados'}
          </button>
        </div>
      )}
    </section>
  );
}
