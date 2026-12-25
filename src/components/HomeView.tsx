import { useRef } from 'react';
import {
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Heart,
  Info,
  Play,
  Plus,
  Tv,
} from 'lucide-react';
import {
  getBackdropUrl,
  getCountryLabel,
  getDisplayTypeLabel,
  getMediaType,
  getRating,
  getTitle,
  getYear,
} from '../config/tmdb';
import type { MediaItem, MediaType, SavedMediaItem, WatchHistoryItem } from '../types/app';
import { MediaCard } from './MediaCard';

interface HomeViewProps {
  heroItems: MediaItem[];
  heroIndex: number;
  onChangeHero: (idx: number) => void;
  top10: MediaItem[];
  trending: MediaItem[];
  anime: MediaItem[];
  acclaimed: MediaItem[];
  spanish: MediaItem[];
  favorites: SavedMediaItem[];
  history: WatchHistoryItem[];
  loading: boolean;
  errorMsg: string;
  cleanMode: boolean;
  onDisableAds: () => void;
  onRetry: () => void;
  isFavorite: (id: number, mediaType: MediaType) => boolean;
  isInMyList: (id: number, mediaType: MediaType) => boolean;
  isInWatchlist: (id: number, mediaType: MediaType) => boolean;
  getHistoryFor: (id: number, mediaType: MediaType) => WatchHistoryItem | null;
  onPlay: (item: MediaItem, mediaType: MediaType, historyEntry?: WatchHistoryItem | null) => void;
  onStartWatchTogether: (item: MediaItem, mediaType: MediaType) => void;
  onOpenDetail: (item: MediaItem, mediaType: MediaType) => void;
  onToggleFavorite: (item: MediaItem, mediaType: MediaType) => void;
  onToggleMyList: (item: MediaItem, mediaType: MediaType) => void;
  onToggleWatchlist: (item: MediaItem, mediaType: MediaType) => void;
  onRemoveHistory: (mediaType: MediaType, id: number) => void;
  onOpenFavoritesTab: () => void;
  onOpenHistoryTab: () => void;
}

function CarouselRow({
  title,
  subtitle,
  items,
  ranked = false,
  historyMode = false,
  loading = false,
  actionButton,
  isFavorite,
  isInMyList,
  getHistoryFor,
  onPlay,
  onOpenDetail,
  onToggleFavorite,
  onToggleMyList,
  onRemoveHistory,
}: {
  title: string;
  subtitle?: string;
  items: (MediaItem | WatchHistoryItem)[];
  ranked?: boolean;
  historyMode?: boolean;
  loading?: boolean;
  actionButton?: { label: string; onClick: () => void };
  isFavorite: (id: number, mediaType: MediaType) => boolean;
  isInMyList: (id: number, mediaType: MediaType) => boolean;
  getHistoryFor: (id: number, mediaType: MediaType) => WatchHistoryItem | null;
  onPlay: (item: MediaItem, mediaType: MediaType, historyEntry?: WatchHistoryItem | null) => void;
  onOpenDetail: (item: MediaItem, mediaType: MediaType) => void;
  onToggleFavorite: (item: MediaItem, mediaType: MediaType) => void;
  onToggleMyList: (item: MediaItem, mediaType: MediaType) => void;
  onRemoveHistory?: (mediaType: MediaType, id: number) => void;
}) {
  const rowRef = useRef<HTMLDivElement | null>(null);

  const scrollRow = (dir: number) => {
    if (!rowRef.current) return;
    rowRef.current.scrollBy({ left: dir * 640, behavior: 'smooth' });
  };

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="text-lg sm:text-xl font-bold tracking-tight text-white truncate">
            {title}
          </h2>
          {subtitle && (
            <span className="text-xs font-semibold text-zinc-400 shrink-0">{subtitle}</span>
          )}
          {actionButton && (
            <button
              type="button"
              onClick={actionButton.onClick}
              className="text-xs font-semibold text-zinc-400 hover:text-white transition-colors shrink-0"
            >
              {actionButton.label}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => scrollRow(-1)}
            aria-label={`Desplazar ${title} a la izquierda`}
            className="w-8 h-8 rounded-full bg-zinc-900/90 border border-white/10 text-zinc-300 hover:text-white flex items-center justify-center transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => scrollRow(1)}
            aria-label={`Desplazar ${title} a la derecha`}
            className="w-8 h-8 rounded-full bg-zinc-900/90 border border-white/10 text-zinc-300 hover:text-white flex items-center justify-center transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div ref={rowRef} className="flex gap-4 overflow-x-auto no-scrollbar scroll-smooth pb-2">
        {loading
          ? Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="w-[260px] sm:w-[290px] aspect-video rounded-xl bg-zinc-900 border border-white/5 skeleton-shimmer shrink-0"
              />
            ))
          : items.map((item, idx) => {
              const mediaType = getMediaType(item);
              const hist = historyMode
                ? (item as WatchHistoryItem)
                : getHistoryFor(item.id, mediaType);
              return (
                <MediaCard
                  key={`${mediaType}_${item.id}_${idx}`}
                  item={item}
                  mediaTypeFallback={mediaType}
                  rankedIndex={ranked ? idx : undefined}
                  isFavorite={isFavorite(item.id, mediaType)}
                  isInMyList={isInMyList(item.id, mediaType)}
                  historyEntry={hist}
                  onPlay={onPlay}
                  onOpenDetail={onOpenDetail}
                  onToggleFavorite={onToggleFavorite}
                  onToggleMyList={onToggleMyList}
                  onRemoveHistory={historyMode ? onRemoveHistory : undefined}
                />
              );
            })}
      </div>
    </section>
  );
}

export function HomeView({
  heroItems,
  heroIndex,
  onChangeHero,
  top10,
  trending,
  anime,
  acclaimed,
  spanish,
  favorites,
  history,
  loading,
  errorMsg,
  cleanMode,
  onDisableAds,
  onRetry,
  isFavorite,
  isInMyList,
  isInWatchlist,
  getHistoryFor,
  onPlay,
  onStartWatchTogether,
  onOpenDetail,
  onToggleFavorite,
  onToggleMyList,
  onToggleWatchlist,
  onRemoveHistory,
  onOpenFavoritesTab,
  onOpenHistoryTab,
}: HomeViewProps) {
  const activeHero = heroItems[heroIndex] || heroItems[0] || null;
  const heroMediaType = activeHero ? getMediaType(activeHero) : 'movie';
  const heroBackdrop = activeHero ? getBackdropUrl(activeHero, 'original') : '';
  const heroHist = activeHero ? getHistoryFor(activeHero.id, heroMediaType) : null;

  return (
    <div className="space-y-10 sm:space-y-14">
      {/* Hero Spotlight */}
      <section className="relative min-h-[76vh] sm:min-h-[82vh] flex items-end pt-24 pb-12 sm:pb-16 overflow-hidden">
        {heroBackdrop && (
          <img
            src={heroBackdrop}
            alt={activeHero ? getTitle(activeHero) : 'Destacado'}
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover object-center transition-opacity duration-500"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0b0b0d] via-[#0b0b0d]/55 to-[#0b0b0d]/35" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0b0b0d]/95 via-[#0b0b0d]/50 to-transparent" />

        <div className="relative z-10 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 flex flex-col lg:flex-row lg:items-end justify-between gap-8">
          <div className="max-w-2xl space-y-4">
            {activeHero ? (
              <>
                <div className="flex flex-wrap items-center gap-2.5 text-xs sm:text-sm text-zinc-300 font-mono-nums">
                  <span>{getDisplayTypeLabel(activeHero, heroMediaType)}</span>
                  <span>·</span>
                  <span>{getYear(activeHero)}</span>
                  <span>·</span>
                  <span className="text-amber-300">★ {getRating(activeHero)}</span>
                  <span>·</span>
                  <span>{getCountryLabel(activeHero)}</span>
                </div>

                <h1 className="text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-white text-balance">
                  {getTitle(activeHero)}
                </h1>

                <p className="text-sm sm:text-base text-zinc-200/90 line-clamp-3 leading-relaxed">
                  {activeHero.overview || 'Sinopsis no disponible en español para este título.'}
                </p>

                <div className="flex flex-wrap items-center gap-2.5 pt-2">
                  <button
                    type="button"
                    data-tv-default="true"
                    onClick={() => onPlay(activeHero, heroMediaType, heroHist)}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-white hover:bg-zinc-200 text-black font-semibold text-sm sm:text-base transition-colors whitespace-nowrap"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>{heroHist && heroHist.positionSeconds > 0 ? 'Reanudar' : 'Reproducir'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onStartWatchTogether(activeHero, heroMediaType)}
                    className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-[#e50914] hover:bg-red-600 text-white font-semibold text-sm transition-colors whitespace-nowrap"
                  >
                    <Tv className="w-4 h-4" />
                    <span>Watch2Together</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenDetail(activeHero, heroMediaType)}
                    className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-zinc-800/80 hover:bg-zinc-700/80 backdrop-blur-xl border border-white/15 text-white font-semibold text-sm transition-colors whitespace-nowrap"
                  >
                    <Info className="w-4 h-4" />
                    <span>Más info</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleFavorite(activeHero, heroMediaType)}
                    aria-label="Me gusta / Favorito"
                    title="Me gusta / Favorito"
                    className={`px-4 py-3 rounded-xl backdrop-blur-xl border font-semibold text-sm inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      isFavorite(activeHero.id, heroMediaType)
                        ? 'bg-rose-500/25 border-rose-500/45 text-rose-200'
                        : 'bg-zinc-800/80 hover:bg-zinc-700/80 border-white/15 text-white'
                    }`}
                  >
                    <Heart
                      className={`w-4 h-4 ${
                        isFavorite(activeHero.id, heroMediaType) ? 'fill-current' : ''
                      }`}
                    />
                    <span>{isFavorite(activeHero.id, heroMediaType) ? 'Te gusta' : 'Me gusta'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleMyList(activeHero, heroMediaType)}
                    aria-label="Añadir a Mi Lista"
                    title="Añadir a Mi Lista"
                    className="w-11 h-11 rounded-xl bg-zinc-800/80 hover:bg-zinc-700/80 backdrop-blur-xl border border-white/15 text-white flex items-center justify-center transition-colors shrink-0"
                  >
                    {isInMyList(activeHero.id, heroMediaType) ? (
                      <Check className="w-4 h-4" />
                    ) : (
                      <Plus className="w-4 h-4" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleWatchlist(activeHero, heroMediaType)}
                    aria-label="Añadir a Por ver"
                    title="Por ver"
                    className={`w-11 h-11 rounded-xl backdrop-blur-xl border flex items-center justify-center transition-colors shrink-0 ${
                      isInWatchlist(activeHero.id, heroMediaType)
                        ? 'bg-indigo-500/25 border-indigo-400/45 text-indigo-200'
                        : 'bg-zinc-800/80 hover:bg-zinc-700/80 border-white/15 text-white'
                    }`}
                  >
                    <Bookmark
                      className={`w-4 h-4 ${
                        isInWatchlist(activeHero.id, heroMediaType) ? 'fill-current' : ''
                      }`}
                    />
                  </button>
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <h1 className="text-4xl font-extrabold text-white">BY_MONTA</h1>
                <p className="text-sm text-zinc-300">
                  Cargando estrenos, series y anime destacados...
                </p>
              </div>
            )}
          </div>

          {/* Hero Carousel Dots */}
          {heroItems.length > 1 && (
            <div className="flex items-center gap-2.5 self-start lg:self-end">
              <button
                type="button"
                onClick={() => onChangeHero((heroIndex - 1 + heroItems.length) % heroItems.length)}
                aria-label="Destacado anterior"
                className="w-9 h-9 rounded-full bg-zinc-900/75 border border-white/10 text-zinc-300 hover:text-white flex items-center justify-center"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="flex items-center gap-1.5">
                {heroItems.map((h, i) => (
                  <button
                    key={h.id}
                    type="button"
                    aria-label={`Ver destacado ${i + 1}`}
                    onClick={() => onChangeHero(i)}
                    className={`h-1.5 rounded-full transition-all ${
                      i === heroIndex ? 'w-6 bg-white' : 'w-2 bg-white/30 hover:bg-white/60'
                    }`}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => onChangeHero((heroIndex + 1) % heroItems.length)}
                aria-label="Siguiente destacado"
                className="w-9 h-9 rounded-full bg-zinc-900/75 border border-white/10 text-zinc-300 hover:text-white flex items-center justify-center"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Main Carousels */}
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 pb-16 space-y-12">
        {!cleanMode && (
          <aside className="rounded-xl bg-gradient-to-r from-zinc-900 via-[#1b1114] to-zinc-900 border border-white/10 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-semibold text-amber-400">Modo Ads activo</p>
              <p className="text-sm text-zinc-300">
                Activa el modo Clean en la barra superior para ocultar avisos promocionales.
              </p>
            </div>
            <button
              type="button"
              onClick={onDisableAds}
              className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              Activar modo Clean
            </button>
          </aside>
        )}

        {errorMsg && (
          <div className="rounded-xl bg-red-950/40 border border-red-500/30 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-semibold text-red-200">No se pudo cargar el catálogo</h3>
              <p className="text-xs text-red-300/90 mt-1">{errorMsg}</p>
            </div>
            <button
              type="button"
              onClick={onRetry}
              className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold shrink-0"
            >
              Reintentar
            </button>
          </div>
        )}

        {/* Continuar viendo (Exact positionSeconds + progress bar) */}
        {history.length > 0 && (
          <CarouselRow
            title="Continuar viendo"
            subtitle="Reanuda en el segundo exacto"
            items={history}
            historyMode
            actionButton={{ label: 'Ver todo →', onClick: onOpenHistoryTab }}
            isFavorite={isFavorite}
            isInMyList={isInMyList}
            getHistoryFor={getHistoryFor}
            onPlay={onPlay}
            onOpenDetail={onOpenDetail}
            onToggleFavorite={onToggleFavorite}
            onToggleMyList={onToggleMyList}
            onRemoveHistory={onRemoveHistory}
          />
        )}

        {/* Mis favoritos (Me gusta) */}
        {favorites.length > 0 && (
          <CarouselRow
            title="Mis favoritos (Me gusta)"
            subtitle={`${favorites.length} guardados`}
            items={favorites}
            actionButton={{ label: 'Ver favoritos →', onClick: onOpenFavoritesTab }}
            isFavorite={isFavorite}
            isInMyList={isInMyList}
            getHistoryFor={getHistoryFor}
            onPlay={onPlay}
            onOpenDetail={onOpenDetail}
            onToggleFavorite={onToggleFavorite}
            onToggleMyList={onToggleMyList}
          />
        )}

        <CarouselRow
          title="Top 10 hoy"
          items={top10}
          ranked
          loading={loading}
          isFavorite={isFavorite}
          isInMyList={isInMyList}
          getHistoryFor={getHistoryFor}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
          onToggleFavorite={onToggleFavorite}
          onToggleMyList={onToggleMyList}
        />

        <CarouselRow
          title="Tendencias ahora"
          items={trending}
          loading={loading}
          isFavorite={isFavorite}
          isInMyList={isInMyList}
          getHistoryFor={getHistoryFor}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
          onToggleFavorite={onToggleFavorite}
          onToggleMyList={onToggleMyList}
        />

        <CarouselRow
          title="Anime popular"
          subtitle="SUB / DUB"
          items={anime}
          loading={loading}
          isFavorite={isFavorite}
          isInMyList={isInMyList}
          getHistoryFor={getHistoryFor}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
          onToggleFavorite={onToggleFavorite}
          onToggleMyList={onToggleMyList}
        />

        <CarouselRow
          title="Aclamadas por la crítica"
          items={acclaimed}
          loading={loading}
          isFavorite={isFavorite}
          isInMyList={isInMyList}
          getHistoryFor={getHistoryFor}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
          onToggleFavorite={onToggleFavorite}
          onToggleMyList={onToggleMyList}
        />

        <CarouselRow
          title="En Español (Castellano y Latino)"
          subtitle="ES / LAT"
          items={spanish}
          loading={loading}
          isFavorite={isFavorite}
          isInMyList={isInMyList}
          getHistoryFor={getHistoryFor}
          onPlay={onPlay}
          onOpenDetail={onOpenDetail}
          onToggleFavorite={onToggleFavorite}
          onToggleMyList={onToggleMyList}
        />
      </div>
    </div>
  );
}
