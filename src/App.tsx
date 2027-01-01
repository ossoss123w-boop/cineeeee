import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { AuthModal } from './components/AuthModal';
import { CatalogView } from './components/CatalogView';
import { ControllerHudBar } from './components/ControllerHudBar';
import { DetailModal } from './components/DetailModal';
import { EmailVerificationBanner } from './components/EmailVerificationBanner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FriendsProfileView } from './components/FriendsProfileView';
import { HomeView } from './components/HomeView';
import { IntroOverlay } from './components/IntroOverlay';
import { Navbar } from './components/Navbar';
import { PlayerModal } from './components/PlayerModal';
import { PremiumModal } from './components/PremiumModal';
import { SearchModal } from './components/SearchModal';
import { VirtualKeyboardModal } from './components/VirtualKeyboardModal';
import { WatchLobbyModal } from './components/WatchLobbyModal';
import {
  TV_PLAYER_ACTION_EVENT,
  useTvNavigation,
  type TvPlayerActionDetail,
} from './context/TvNavigationContext';
import {
  HTML5_PRESETS,
  PROVEEDOR_DEFECTO,
  getProviderById,
} from './config/providers';
import { getDefaultTmdbKey, getMediaType, getTitle, resolveImdbId, tmdbFetch } from './config/tmdb';
import {
  auth,
  refreshVerifiedToken,
  testFirestoreConnection,
} from './firebase/firebaseClient';
import {
  createWatchRoom,
  deleteWatchHistoryItem,
  ensureUserProfile,
  setSavedMediaItem,
  subscribeFriendRequests,
  subscribeSavedCollection,
  subscribeWatchHistory,
  upsertWatchHistory,
} from './services/firestoreService';
import {
  isMembershipActive,
  isOwnerAccount,
  subscribeVipMembership,
} from './services/vipService';
import type {
  EpisodeSummary,
  FriendRequestDoc,
  LibraryTab,
  MediaItem,
  MediaType,
  PlayerTarget,
  SavedMediaItem,
  ServerGroup,
  UserProfile,
  ViewName,
  VipMembershipDoc,
  WatchHistoryItem,
} from './types/app';
import { generateRoomCode, translateFirebaseError } from './utils/security';
import { buildMediaSlugUrl, parseMediaSlugQuery } from './utils/slug';

const LOCAL_STORAGE_KEYS = {
  API_KEY: '7movies_tmdb_key_v1',
  TMDB_LANG: '7movies_tmdb_lang_v1',
  PROVIDER: '7movies_provider_v3',
  FAVORITES: 'bymonta_favorites_v1',
  MY_LIST: '7movies_mylist_v1',
  WATCHLIST: 'bymonta_watchlist_v1',
  HISTORY: 'bymonta_history_v1',
};

function readLocalArray<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

interface ParsedAppRoute {
  view: ViewName;
  roomId: string | null;
  mediaType?: MediaType;
  tmdbId?: number;
  slugQuery?: string;
  season?: number;
  episode?: number;
}

function clampPositiveInt(raw: string | undefined, max: number, fallback = 1): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(max, Math.floor(n));
}

function parseAppRoute(): ParsedAppRoute {
  if (typeof window === 'undefined') return { view: 'home', roomId: null };

  const slugParsed = parseMediaSlugQuery(window.location.search);
  if (slugParsed) {
    if (slugParsed.tmdbId) {
      return {
        view: 'home',
        roomId: null,
        mediaType: slugParsed.mediaTypeHint || 'movie',
        tmdbId: slugParsed.tmdbId,
        season: slugParsed.season,
        episode: slugParsed.episode,
      };
    }
    if (slugParsed.queryTitle) {
      return {
        view: 'home',
        roomId: null,
        mediaType: slugParsed.mediaTypeHint || undefined,
        slugQuery: slugParsed.queryTitle,
        season: slugParsed.season,
        episode: slugParsed.episode,
      };
    }
  }

  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const movieMatch = path.match(/^\/movie\/(\d+)$/i);
  if (movieMatch) {
    const id = Number(movieMatch[1]);
    if (Number.isFinite(id) && id > 0 && id <= 999_999_999) {
      return { view: 'home', roomId: null, mediaType: 'movie', tmdbId: id };
    }
  }
  const tvMatch = path.match(/^\/tv\/(\d+)(?:\/(\d+)(?:\/(\d+))?)?$/i);
  if (tvMatch) {
    const id = Number(tvMatch[1]);
    if (Number.isFinite(id) && id > 0 && id <= 999_999_999) {
      return {
        view: 'home',
        roomId: null,
        mediaType: 'tv',
        tmdbId: id,
        season: clampPositiveInt(tvMatch[2], 200, 1),
        episode: clampPositiveInt(tvMatch[3], 5000, 1),
      };
    }
  }
  const watchPathMatch = path.match(/^\/watch\/([a-zA-Z0-9_-]{3,40})$/);
  if (watchPathMatch) {
    return { view: 'watch', roomId: watchPathMatch[1] };
  }

  const lowerPath = path.toLowerCase();
  if (lowerPath === '/amigos' || lowerPath === '/perfil') return { view: 'amigos', roomId: null };
  if (lowerPath === '/movies' || lowerPath === '/peliculas') return { view: 'movies', roomId: null };
  if (lowerPath === '/tv' || lowerPath === '/series') return { view: 'tv', roomId: null };
  if (lowerPath === '/anime') return { view: 'anime', roomId: null };
  if (lowerPath === '/discover' || lowerPath === '/explorar') return { view: 'discover', roomId: null };
  if (lowerPath === '/mylist' || lowerPath === '/milista') return { view: 'mylist', roomId: null };

  // Legacy hash route compatibility (#watch/{roomId}, #movies, etc.)
  const hash = window.location.hash.replace(/^#/, '').trim().toLowerCase();
  if (hash === 'amigos' || hash === 'perfil') return { view: 'amigos', roomId: null };
  if (hash === 'movies' || hash === 'peliculas') return { view: 'movies', roomId: null };
  if (hash === 'tv' || hash === 'series') return { view: 'tv', roomId: null };
  if (hash === 'anime') return { view: 'anime', roomId: null };
  if (hash === 'discover' || hash === 'explorar') return { view: 'discover', roomId: null };
  if (hash === 'mylist' || hash === 'milista') return { view: 'mylist', roomId: null };
  const watchHashMatch = window.location.hash.match(/^#watch\/([a-zA-Z0-9_-]{3,40})/);
  if (watchHashMatch) return { view: 'watch', roomId: watchHashMatch[1] };
  return { view: 'home', roomId: null };
}

function buildViewPath(view: ViewName): string {
  return view === 'home' || view === 'watch' ? '/' : `/${view}`;
}

function buildMediaPath(
  mediaType: MediaType,
  tmdbId: number,
  title = '',
  season = 1,
  episode = 1
): string {
  return buildMediaSlugUrl(mediaType, tmdbId, title, season, episode);
}

function pushAppUrl(path: string, replace = false): void {
  if (typeof window === 'undefined') return;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (current === path) return;
  if (replace) {
    window.history.replaceState({}, '', path);
  } else {
    window.history.pushState({}, '', path);
  }
}

export default function App() {
  const initialRoute = useMemo(() => parseAppRoute(), []);

  // Navigation & Modals
  const [activeView, setActiveView] = useState<ViewName>(
    initialRoute.view === 'watch' ? 'home' : initialRoute.view
  );
  const [routeMediaLoading, setRouteMediaLoading] = useState<boolean>(
    Boolean((initialRoute.mediaType && initialRoute.tmdbId) || initialRoute.slugQuery)
  );
  const [libraryTab, setLibraryTab] = useState<LibraryTab>('mylist');
  const [searchOpen, setSearchOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [premiumOpen, setPremiumOpen] = useState(false);
  const [watchLobbyOpen, setWatchLobbyOpen] = useState(false);

  // Silent defaults (no visible settings UI)
  const [apiKey] = useState<string>(
    () => localStorage.getItem(LOCAL_STORAGE_KEYS.API_KEY) || getDefaultTmdbKey()
  );
  const [tmdbLang, setTmdbLang] = useState<'es-ES' | 'en-US'>(() => {
    const saved = localStorage.getItem(LOCAL_STORAGE_KEYS.TMDB_LANG);
    return saved === 'en-US' ? 'en-US' : 'es-ES';
  });
  const [defaultProvider] = useState<string>(() => {
    const stored = localStorage.getItem(LOCAL_STORAGE_KEYS.PROVIDER) || PROVEEDOR_DEFECTO;
    return getProviderById(stored).category === 'dub' ? getProviderById(stored).id : PROVEEDOR_DEFECTO;
  });

  // Auth, Profile & VIP Access
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [vipMembership, setVipMembership] = useState<VipMembershipDoc | null>(null);
  const [vipLoading, setVipLoading] = useState<boolean>(false);
  const [ownerFreePreview, setOwnerFreePreview] = useState<boolean>(false);
  const [friendRequests, setFriendRequests] = useState<FriendRequestDoc[]>([]);
  const pendingUsernameRef = useRef<string | undefined>(undefined);

  // Home TMDB data
  const [heroItems, setHeroItems] = useState<MediaItem[]>([]);
  const [heroIndex, setHeroIndex] = useState(0);
  const [top10, setTop10] = useState<MediaItem[]>([]);
  const [trending, setTrending] = useState<MediaItem[]>([]);
  const [anime, setAnime] = useState<MediaItem[]>([]);
  const [acclaimed, setAcclaimed] = useState<MediaItem[]>([]);
  const [spanish, setSpanish] = useState<MediaItem[]>([]);
  const [homeLoading, setHomeLoading] = useState(true);
  const [homeError, setHomeError] = useState('');

  // Collections & Exact History
  const [favorites, setFavorites] = useState<SavedMediaItem[]>(() =>
    readLocalArray<SavedMediaItem>(LOCAL_STORAGE_KEYS.FAVORITES)
  );
  const [mylist, setMylist] = useState<SavedMediaItem[]>(() =>
    readLocalArray<SavedMediaItem>(LOCAL_STORAGE_KEYS.MY_LIST)
  );
  const [watchlist, setWatchlist] = useState<SavedMediaItem[]>(() =>
    readLocalArray<SavedMediaItem>(LOCAL_STORAGE_KEYS.WATCHLIST)
  );
  const [history, setHistory] = useState<WatchHistoryItem[]>(() =>
    readLocalArray<WatchHistoryItem>(LOCAL_STORAGE_KEYS.HISTORY)
  );

  // Detail & Player & Watch2Together
  const [detailTarget, setDetailTarget] = useState<{ item: MediaItem; mediaType: MediaType } | null>(null);
  const [playerTarget, setPlayerTarget] = useState<PlayerTarget | null>(null);
  const [activeWatchRoomId, setActiveWatchRoomId] = useState<string | null>(initialRoute.roomId);

  // Toast Notification
  const [toast, setToast] = useState<{ message: string; tone: 'default' | 'warning' | 'success' } | null>(
    null
  );
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback(
    (message: string, tone: 'default' | 'warning' | 'success' = 'default') => {
      setToast({ message, tone });
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => setToast(null), 3600);
    },
    []
  );

  const handleChangeTmdbLang = useCallback(
    (nextLang: 'es-ES' | 'en-US') => {
      setTmdbLang(nextLang);
      localStorage.setItem(LOCAL_STORAGE_KEYS.TMDB_LANG, nextLang);
      notify(
        nextLang === 'en-US'
          ? 'Modo ING activo: títulos y portadas en inglés'
          : 'Modo ES activo: títulos y portadas en español',
        'success'
      );
    },
    [notify]
  );

  // Test Firestore connectivity on mount
  useEffect(() => {
    testFirestoreConnection();
  }, []);

  // Open exact ?slug=...&ep=... or legacy /movie/:id or /tv/:id/:season/:episode directly
  const openMediaFromRoute = useCallback(
    async (
      mediaTypeArg: MediaType | undefined,
      tmdbIdArg: number | undefined,
      season = 1,
      episode = 1,
      slugQuery = ''
    ) => {
      setRouteMediaLoading(true);
      try {
        let mediaType: MediaType = mediaTypeArg || 'movie';
        let tmdbId = tmdbIdArg || 0;

        if (!tmdbId && slugQuery) {
          const searchEndpoint = mediaTypeArg === 'tv' ? '/search/tv' : '/search/multi';
          const searchData = await tmdbFetch<{ results?: MediaItem[] }>(
            searchEndpoint,
            { query: slugQuery },
            apiKey,
            tmdbLang
          );
          const firstHit = (searchData.results || []).find(
            (r) => r.id && (r.media_type as string | undefined) !== 'person'
          );
          if (!firstHit) throw new Error('Slug not found');
          tmdbId = firstHit.id;
          mediaType =
            firstHit.media_type === 'tv' || mediaTypeArg === 'tv' ? 'tv' : 'movie';
        }

        if (!tmdbId) throw new Error('Missing TMDB ID');

        const endpoint = mediaType === 'tv' ? `/tv/${tmdbId}` : `/movie/${tmdbId}`;
        const [detail, resolvedImdb, seasonData] = await Promise.all([
          tmdbFetch<MediaItem>(endpoint, {}, apiKey, tmdbLang),
          resolveImdbId(mediaType, tmdbId, apiKey, tmdbLang),
          mediaType === 'tv'
            ? tmdbFetch<{ episodes?: EpisodeSummary[] }>(
                `/tv/${tmdbId}/season/${season}`,
                {},
                apiKey,
                tmdbLang
              ).catch(() => ({ episodes: [] }))
            : Promise.resolve({ episodes: [] as EpisodeSummary[] }),
        ]);

        const resolvedTitle =
          getTitle(detail) || (mediaType === 'tv' ? `Serie #${tmdbId}` : `Película #${tmdbId}`);

        setDetailTarget(null);
        setActiveWatchRoomId(null);
        setPlayerTarget({
          tipo: mediaType,
          id: tmdbId,
          titulo: resolvedTitle,
          temporada: season,
          episodio: episode,
          imdbId: resolvedImdb || detail.external_ids?.imdb_id || '',
          episodes: Array.isArray(seasonData.episodes) ? seasonData.episodes : [],
          itemMeta: { ...detail, media_type: mediaType },
          resumeSeconds: 0,
          preferredServerId: 'html5-orig',
        });
        pushAppUrl(buildMediaPath(mediaType, tmdbId, resolvedTitle, season, episode), true);
      } catch {
        notify('No se pudo encontrar esa película o serie en el catálogo.', 'warning');
        pushAppUrl('/', true);
      } finally {
        setRouteMediaLoading(false);
      }
    },
    [apiKey, tmdbLang, notify]
  );

  // Restore exact movie/episode on page reload or shared link open
  const initialDeepLinkHandledRef = useRef(false);
  useEffect(() => {
    if (initialDeepLinkHandledRef.current) return;
    initialDeepLinkHandledRef.current = true;
    if ((initialRoute.mediaType && initialRoute.tmdbId) || initialRoute.slugQuery) {
      void openMediaFromRoute(
        initialRoute.mediaType,
        initialRoute.tmdbId,
        initialRoute.season || 1,
        initialRoute.episode || 1,
        initialRoute.slugQuery || ''
      );
    }
  }, [initialRoute, openMediaFromRoute]);

  // Browser back/forward + legacy hashchange navigation listener
  useEffect(() => {
    const syncFromLocation = () => {
      const parsed = parseAppRoute();
      if (parsed.roomId) {
        setPlayerTarget(null);
        setActiveWatchRoomId(parsed.roomId);
      } else if ((parsed.mediaType && parsed.tmdbId) || parsed.slugQuery) {
        void openMediaFromRoute(
          parsed.mediaType,
          parsed.tmdbId,
          parsed.season || 1,
          parsed.episode || 1,
          parsed.slugQuery || ''
        );
      } else {
        setPlayerTarget(null);
        setActiveWatchRoomId(null);
        if (parsed.view !== 'watch') {
          setActiveView(parsed.view);
        }
      }
    };
    window.addEventListener('popstate', syncFromLocation);
    window.addEventListener('hashchange', syncFromLocation);
    return () => {
      window.removeEventListener('popstate', syncFromLocation);
      window.removeEventListener('hashchange', syncFromLocation);
    };
  }, [openMediaFromRoute]);

  const navigateTo = useCallback((view: ViewName) => {
    setActiveView(view);
    if (view !== 'watch') {
      pushAppUrl(buildViewPath(view));
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  // Hydrate verified user profile & Firestore real-time subscriptions
  const hydrateVerifiedUser = useCallback(
    async (firebaseUser: User, preferredUsername?: string) => {
      try {
        const verified = await refreshVerifiedToken(firebaseUser);
        if (!verified) {
          setProfile(null);
          return;
        }
        const prof = await ensureUserProfile(
          firebaseUser,
          preferredUsername || pendingUsernameRef.current
        );
        pendingUsernameRef.current = undefined;
        setProfile(prof);
      } catch (err) {
        notify(translateFirebaseError(err), 'warning');
      }
    },
    [notify]
  );

  useEffect(() => {
    if (!auth) return;
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (!nextUser) {
        setProfile(null);
        setVipMembership(null);
        setVipLoading(false);
        setOwnerFreePreview(false);
        setFriendRequests([]);
        setFavorites(readLocalArray<SavedMediaItem>(LOCAL_STORAGE_KEYS.FAVORITES));
        setMylist(readLocalArray<SavedMediaItem>(LOCAL_STORAGE_KEYS.MY_LIST));
        setWatchlist(readLocalArray<SavedMediaItem>(LOCAL_STORAGE_KEYS.WATCHLIST));
        setHistory(readLocalArray<WatchHistoryItem>(LOCAL_STORAGE_KEYS.HISTORY));
        return;
      }
      if (nextUser.emailVerified) {
        await hydrateVerifiedUser(nextUser);
      }
    });
    return () => unsub();
  }, [hydrateVerifiedUser]);

  // Attach Firestore subscriptions ONLY when user is authenticated AND emailVerified
  useEffect(() => {
    if (!user || !user.emailVerified) {
      setVipMembership(null);
      setVipLoading(false);
      return;
    }

    setVipLoading(true);
    const unsubFav = subscribeSavedCollection(user.uid, 'favorites', setFavorites);
    const unsubList = subscribeSavedCollection(user.uid, 'mylist', setMylist);
    const unsubWish = subscribeSavedCollection(user.uid, 'watchlist', setWatchlist);
    const unsubHist = subscribeWatchHistory(user.uid, setHistory);
    const unsubFriends = subscribeFriendRequests(user.uid, setFriendRequests);
    const unsubVip = subscribeVipMembership(
      user.uid,
      (docData) => {
        setVipMembership(docData);
        setVipLoading(false);
      },
      () => {
        setVipLoading(false);
      }
    );

    return () => {
      unsubFav();
      unsubList();
      unsubWish();
      unsubHist();
      unsubFriends();
      unsubVip();
    };
  }, [user, user?.emailVerified]);

  const isOwner = useMemo(() => isOwnerAccount(user), [user]);
  const hasVipAccess = useMemo(
    () => (isOwner && !ownerFreePreview) || (isMembershipActive(vipMembership) && !ownerFreePreview),
    [isOwner, ownerFreePreview, vipMembership]
  );

  const handleToggleOwnerFreePreview = useCallback(
    (enabled: boolean) => {
      if (!isOwnerAccount(user)) return;
      setOwnerFreePreview(enabled);
      notify(
        enabled ? 'Vista de usuario gratuito activada' : 'Acceso Propietario Ilimitado restaurado',
        enabled ? 'warning' : 'success'
      );
    },
    [user, notify]
  );

  // Fetch Home TMDB rows
  const loadHomeData = useCallback(async () => {
    setHomeLoading(true);
    setHomeError('');
    try {
      const watchRegion = tmdbLang === 'en-US' ? 'US' : 'ES';
      const [trendRes, topMovieRes, animeRes, acclaimedRes, spanishRes] = await Promise.all([
        tmdbFetch<{ results?: MediaItem[] }>('/trending/all/day', { page: 1 }, apiKey, tmdbLang),
        tmdbFetch<{ results?: MediaItem[] }>('/trending/all/week', { page: 1 }, apiKey, tmdbLang),
        tmdbFetch<{ results?: MediaItem[] }>(
          '/discover/tv',
          { with_genres: '16', with_original_language: 'ja', sort_by: 'popularity.desc', page: 1 },
          apiKey,
          tmdbLang
        ),
        tmdbFetch<{ results?: MediaItem[] }>(
          '/movie/top_rated',
          { page: 1 },
          apiKey,
          tmdbLang
        ),
        tmdbFetch<{ results?: MediaItem[] }>(
          '/discover/movie',
          {
            watch_region: watchRegion,
            with_watch_monetization_types: 'flatrate|free|ads|rent|buy',
            sort_by: 'popularity.desc',
            page: 1,
          },
          apiKey,
          tmdbLang
        ),
      ]);

      const trendList = (trendRes.results || []).filter(
        (i) => i.media_type === 'movie' || i.media_type === 'tv'
      );
      const topList = (topMovieRes.results || [])
        .filter((i) => i.media_type === 'movie' || i.media_type === 'tv')
        .slice(0, 10);
      const animeList = (animeRes.results || []).map((i) => ({ ...i, media_type: 'tv' as MediaType }));
      const acclaimedList = (acclaimedRes.results || []).map((i) => ({
        ...i,
        media_type: 'movie' as MediaType,
      }));
      const spanishList = (spanishRes.results || []).map((i) => ({
        ...i,
        media_type: 'movie' as MediaType,
      }));

      setHeroItems(trendList.slice(0, 5));
      setTop10(topList);
      setTrending(trendList);
      setAnime(animeList);
      setAcclaimed(acclaimedList);
      setSpanish(spanishList);
    } catch (err) {
      setHomeError(err instanceof Error ? err.message : 'Error al conectar con TMDB');
    } finally {
      setHomeLoading(false);
    }
  }, [apiKey, tmdbLang]);

  useEffect(() => {
    loadHomeData();
  }, [loadHomeData]);

  // Hero autoplay
  useEffect(() => {
    if (heroItems.length <= 1) return;
    const id = window.setInterval(() => {
      setHeroIndex((prev) => (prev + 1) % heroItems.length);
    }, 8000);
    return () => window.clearInterval(id);
  }, [heroItems.length]);

  const { setBackHandler } = useTvNavigation();

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
      if (e.key === 'Escape') {
        if (premiumOpen) setPremiumOpen(false);
        else if (authOpen) setAuthOpen(false);
        else if (playerTarget || activeWatchRoomId) {
          setPlayerTarget(null);
          setActiveWatchRoomId(null);
          pushAppUrl(buildViewPath(activeView));
        } else if (detailTarget) setDetailTarget(null);
        else if (searchOpen) setSearchOpen(false);
        else if (watchLobbyOpen) setWatchLobbyOpen(false);
      } else if (!typing && (e.key === '/' || e.key.toLowerCase() === 'q')) {
        if (!playerTarget && !activeWatchRoomId && !premiumOpen) {
          e.preventDefault();
          setSearchOpen(true);
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [playerTarget, activeWatchRoomId, activeView, authOpen, premiumOpen, detailTarget, searchOpen, watchLobbyOpen]);

  // Register unified PS4 Circle / Smart TV Back handler across the entire app
  useEffect(() => {
    setBackHandler(() => {
      const intro = document.getElementById('intro-overlay');
      if (intro) {
        intro.click();
        return true;
      }
      if (authOpen) {
        setAuthOpen(false);
        return true;
      }
      if (premiumOpen) {
        setPremiumOpen(false);
        return true;
      }
      if (detailTarget) {
        setDetailTarget(null);
        return true;
      }
      if (watchLobbyOpen) {
        setWatchLobbyOpen(false);
        return true;
      }
      if (searchOpen) {
        setSearchOpen(false);
        return true;
      }
      if (playerTarget || activeWatchRoomId) {
        setPlayerTarget(null);
        setActiveWatchRoomId(null);
        pushAppUrl(buildViewPath(activeView));
        return true;
      }
      if (activeView !== 'home') {
        navigateTo('home');
        return true;
      }
      return false;
    });
    return () => setBackHandler(null);
  }, [
    setBackHandler,
    authOpen,
    premiumOpen,
    detailTarget,
    watchLobbyOpen,
    searchOpen,
    playerTarget,
    activeWatchRoomId,
    activeView,
    navigateTo,
  ]);

  // Handle PS4 Square button outside player -> open Search Modal
  useEffect(() => {
    const onTvAction = (evt: Event) => {
      const detail = (evt as CustomEvent<TvPlayerActionDetail>).detail;
      if (detail?.action === 'openSearch' && !playerTarget && !activeWatchRoomId && !authOpen) {
        setSearchOpen(true);
      }
    };
    window.addEventListener(TV_PLAYER_ACTION_EVENT, onTvAction);
    return () => window.removeEventListener(TV_PLAYER_ACTION_EVENT, onTvAction);
  }, [playerTarget, activeWatchRoomId, authOpen]);

  // Collection helpers
  const isFavorite = useCallback(
    (id: number, mediaType: MediaType) =>
      favorites.some((f) => Number(f.id) === Number(id) && f.media_type === mediaType),
    [favorites]
  );

  const isInMyList = useCallback(
    (id: number, mediaType: MediaType) =>
      mylist.some((f) => Number(f.id) === Number(id) && f.media_type === mediaType),
    [mylist]
  );

  const isInWatchlist = useCallback(
    (id: number, mediaType: MediaType) =>
      watchlist.some((f) => Number(f.id) === Number(id) && f.media_type === mediaType),
    [watchlist]
  );

  const getHistoryFor = useCallback(
    (id: number, mediaType: MediaType) =>
      history.find((h) => Number(h.id) === Number(id) && h.media_type === mediaType) || null,
    [history]
  );

  const toggleCollection = async (
    colName: 'favorites' | 'mylist' | 'watchlist',
    item: MediaItem,
    mediaType: MediaType
  ) => {
    const currentlyExists =
      colName === 'favorites'
        ? isFavorite(item.id, mediaType)
        : colName === 'mylist'
          ? isInMyList(item.id, mediaType)
          : isInWatchlist(item.id, mediaType);

    if (user && user.emailVerified) {
      try {
        await setSavedMediaItem(user.uid, colName, item, mediaType, !currentlyExists);
        const label =
          colName === 'favorites'
            ? !currentlyExists
              ? 'Guardado en Mis favoritos.'
              : 'Quitado de Mis favoritos.'
            : colName === 'mylist'
              ? !currentlyExists
                ? 'Añadido a Mi Lista.'
                : 'Quitado de Mi Lista.'
              : !currentlyExists
                ? 'Añadido a Por ver.'
                : 'Quitado de Por ver.';
        notify(label, !currentlyExists ? 'success' : 'default');
      } catch (err) {
        notify(translateFirebaseError(err), 'warning');
      }
      return;
    }

    if (user && !user.emailVerified) {
      notify('Verifica tu correo electrónico para guardar en la nube.', 'warning');
      return;
    }

    // Local guest fallback
    const entry: SavedMediaItem = {
      id: Number(item.id),
      media_type: mediaType,
      title: getTitle(item),
      poster_path: item.poster_path || '',
      backdrop_path: item.backdrop_path || '',
      vote_average: Number(item.vote_average || 0),
      release_date: item.release_date || item.first_air_date || '',
      overview: item.overview || '',
      original_language: item.original_language || '',
    };

    const updateState = (
      setter: React.Dispatch<React.SetStateAction<SavedMediaItem[]>>,
      storageKey: string
    ) => {
      setter((prev) => {
        const next = currentlyExists
          ? prev.filter((x) => !(Number(x.id) === Number(item.id) && x.media_type === mediaType))
          : [entry, ...prev];
        localStorage.setItem(storageKey, JSON.stringify(next));
        return next;
      });
    };

    if (colName === 'favorites') updateState(setFavorites, LOCAL_STORAGE_KEYS.FAVORITES);
    else if (colName === 'mylist') updateState(setMylist, LOCAL_STORAGE_KEYS.MY_LIST);
    else updateState(setWatchlist, LOCAL_STORAGE_KEYS.WATCHLIST);

    notify(
      currentlyExists ? 'Eliminado de tu colección local.' : `Guardado: ${entry.title}`,
      currentlyExists ? 'default' : 'success'
    );
  };

  const handleSaveHistory = useCallback(
    async (entry: {
      id: number;
      media_type: MediaType;
      title: string;
      poster_path?: string | null;
      backdrop_path?: string | null;
      vote_average?: number;
      release_date?: string;
      lastSeason: number;
      lastEpisode: number;
      positionSeconds: number;
      durationSeconds: number;
      serverId: string;
    }) => {
      if (user && user.emailVerified) {
        try {
          await upsertWatchHistory(user.uid, entry);
        } catch {
          // Silent background persistence error
        }
        return;
      }

      const pos = Math.max(0, Math.floor(entry.positionSeconds || 0));
      const dur = Math.max(0, Math.floor(entry.durationSeconds || 0));
      const pct = dur > 0 ? Math.min(100, Math.round((pos / dur) * 100)) : 0;
      const localItem: WatchHistoryItem = {
        id: entry.id,
        media_type: entry.media_type,
        title: entry.title,
        poster_path: entry.poster_path || '',
        backdrop_path: entry.backdrop_path || '',
        vote_average: entry.vote_average || 0,
        release_date: entry.release_date || '',
        lastSeason: entry.lastSeason,
        lastEpisode: entry.lastEpisode,
        positionSeconds: pos,
        durationSeconds: dur,
        progressPercent: pct,
        serverId: entry.serverId,
        updatedAtMs: Date.now(),
      };
      setHistory((prev) => {
        const filtered = prev.filter(
          (h) => !(Number(h.id) === Number(entry.id) && h.media_type === entry.media_type)
        );
        const next = [localItem, ...filtered].slice(0, 40);
        localStorage.setItem(LOCAL_STORAGE_KEYS.HISTORY, JSON.stringify(next));
        return next;
      });
    },
    [user]
  );

  const handleRemoveHistory = async (mediaType: MediaType, id: number) => {
    if (user && user.emailVerified) {
      try {
        await deleteWatchHistoryItem(user.uid, mediaType, id);
        notify('Quitado de Continuar viendo.');
      } catch (err) {
        notify(translateFirebaseError(err), 'warning');
      }
      return;
    }
    setHistory((prev) => {
      const next = prev.filter((h) => !(Number(h.id) === Number(id) && h.media_type === mediaType));
      localStorage.setItem(LOCAL_STORAGE_KEYS.HISTORY, JSON.stringify(next));
      return next;
    });
    notify('Quitado de Continuar viendo.');
  };

  // Play media (resuming exact second if in history)
  const handlePlayMedia = (
    item: MediaItem,
    mediaType: MediaType,
    opts?: {
      season?: number;
      episode?: number;
      episodes?: EpisodeSummary[];
      imdbId?: string;
      resumeSeconds?: number;
    } | WatchHistoryItem | null
  ) => {
    const isHist = opts && 'positionSeconds' in opts;
    const hist = isHist ? (opts as WatchHistoryItem) : getHistoryFor(item.id, mediaType);
    const resumeSec =
      !isHist && opts && 'resumeSeconds' in opts && typeof opts.resumeSeconds === 'number'
        ? opts.resumeSeconds
        : hist?.positionSeconds || 0;

    const season =
      (!isHist && opts && 'season' in opts ? opts.season : undefined) ||
      hist?.lastSeason ||
      1;
    const episode =
      (!isHist && opts && 'episode' in opts ? opts.episode : undefined) ||
      hist?.lastEpisode ||
      1;

    setDetailTarget(null);
    setActiveWatchRoomId(null);
    const chosenProvId =
      hist?.serverId && hist.serverId.startsWith('html5-')
        ? hist.serverId
        : 'html5-orig';
    const mediaTitle = getTitle(item);
    setPlayerTarget({
      tipo: mediaType,
      id: item.id,
      titulo: mediaTitle,
      temporada: season,
      episodio: episode,
      imdbId: (!isHist && opts && 'imdbId' in opts ? opts.imdbId : undefined) || item.imdb_id || '',
      episodes: !isHist && opts && 'episodes' in opts ? opts.episodes : [],
      itemMeta: item,
      resumeSeconds: resumeSec,
      preferredServerId: chosenProvId,
    });
    pushAppUrl(buildMediaPath(mediaType, item.id, mediaTitle, season, episode));
  };

  // Start a Watch2Together room from a movie/series or active player
  const handleStartWatchRoomFromMedia = async (
    item?: MediaItem,
    mediaTypeArg?: MediaType,
    opts?: {
      season?: number;
      episode?: number;
      episodes?: EpisodeSummary[];
      imdbId?: string;
    }
  ) => {
    if (!user) {
      setAuthOpen(true);
      notify('Inicia sesión para crear una sala Watch2Together.', 'warning');
      return null;
    }
    if (!user.emailVerified) {
      notify('Verifica tu correo electrónico antes de usar Watch2Together.', 'warning');
      return null;
    }

    const chosen = item || heroItems[0] || trending[0];
    if (!chosen) {
      notify('Espera a que cargue el catálogo para crear una sala.', 'warning');
      return null;
    }
    const mediaType = mediaTypeArg || getMediaType(chosen);
    const season = opts?.season || 1;
    const episode = opts?.episode || 1;
    const imdbId = opts?.imdbId || (await resolveImdbId(mediaType, chosen.id, apiKey, tmdbLang));
    const defaultHtml5 = HTML5_PRESETS[0];
    const roomId = generateRoomCode();
    const title = getTitle(chosen);

    try {
      await createWatchRoom({
        roomId,
        hostUid: user.uid,
        hostName: profile?.displayName || user.displayName || 'Anfitrión',
        title,
        mediaType,
        tmdbId: chosen.id,
        imdbId,
        posterPath: chosen.poster_path || '',
        season,
        episode,
        serverGroup: 'direct',
        serverIdx: defaultHtml5.serverIdx,
        serverLabel: defaultHtml5.nombre,
        serverUrl: '',
        subtitleUrl: '',
        positionSeconds: 0,
        durationSeconds: 0,
      });
      setDetailTarget(null);
      setPlayerTarget(null);
      setActiveWatchRoomId(roomId);
      pushAppUrl(`/watch/${roomId}`);
      notify(`Sala Watch2Together creada: ${roomId}`, 'success');
      return {
        roomId,
        title,
        mediaType,
        tmdbId: chosen.id,
        posterPath: chosen.poster_path || '',
      };
    } catch (err) {
      notify(translateFirebaseError(err), 'warning');
      return null;
    }
  };

  const handleConvertSoloToWatchRoom = async (opts: {
    tipo: MediaType;
    id: number;
    titulo: string;
    imdbId: string;
    posterPath: string;
    season: number;
    episode: number;
    serverGroup: ServerGroup;
    serverIdx: number;
    serverLabel: string;
    serverUrl: string;
    subtitleUrl?: string;
    positionSeconds: number;
    durationSeconds: number;
  }) => {
    if (!user) {
      setAuthOpen(true);
      notify('Inicia sesión para invitar a Watch2Together.', 'warning');
      return;
    }
    if (!user.emailVerified) {
      notify('Verifica tu correo antes de abrir una sala compartida.', 'warning');
      return;
    }
    const roomId = generateRoomCode();
    try {
      await createWatchRoom({
        roomId,
        hostUid: user.uid,
        hostName: profile?.displayName || user.displayName || 'Anfitrión',
        title: opts.titulo,
        mediaType: opts.tipo,
        tmdbId: opts.id,
        imdbId: opts.imdbId,
        posterPath: opts.posterPath,
        season: opts.season,
        episode: opts.episode,
        serverGroup: opts.serverGroup,
        serverIdx: opts.serverIdx,
        serverLabel: opts.serverLabel,
        serverUrl: opts.serverUrl,
        subtitleUrl: opts.subtitleUrl || '',
        positionSeconds: opts.positionSeconds,
        durationSeconds: opts.durationSeconds,
      });
      setPlayerTarget(null);
      setActiveWatchRoomId(roomId);
      pushAppUrl(`/watch/${roomId}`);
      notify(`Sala sincronizada lista (${roomId}). ¡Copia y comparte el enlace!`, 'success');
    } catch (err) {
      notify(translateFirebaseError(err), 'warning');
    }
  };

  const handleJoinWatchRoom = (roomId: string) => {
    if (!user) {
      setActiveWatchRoomId(roomId);
      pushAppUrl(`/watch/${roomId}`);
      setAuthOpen(true);
      notify('Inicia sesión para unirte a la sala Watch2Together.', 'warning');
      return;
    }
    if (!user.emailVerified) {
      notify('Verifica tu correo electrónico para entrar a la sala.', 'warning');
      return;
    }
    setPlayerTarget(null);
    setActiveWatchRoomId(roomId);
    pushAppUrl(`/watch/${roomId}`);
  };

  const pendingIncomingCount = useMemo(
    () =>
      friendRequests.filter(
        (r) => user && r.status === 'pending' && r.toUid === user.uid
      ).length,
    [friendRequests, user]
  );

  const handleSignOut = async () => {
    if (!auth) return;
    await signOut(auth);
    notify('Sesión cerrada.');
  };

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-[#0b0b0d] text-[#f4f4f6]">
        <IntroOverlay />

        <Navbar
          activeView={activeView}
          onNavigate={navigateTo}
          onOpenSearch={() => setSearchOpen(true)}
          onOpenAuth={() => setAuthOpen(true)}
          onSignOut={handleSignOut}
          onOpenWatchLobby={() => setWatchLobbyOpen(true)}
          language={tmdbLang}
          onChangeLanguage={handleChangeTmdbLang}
          myListCount={mylist.length}
          pendingFriendsCount={pendingIncomingCount}
          user={user}
          profile={profile}
          hasVipAccess={hasVipAccess}
          isOwner={isOwner}
          onOpenPremium={() => setPremiumOpen(true)}
        />

        {user && !user.emailVerified && (
          <div className="pt-16">
            <EmailVerificationBanner
              user={user}
              onVerified={() => hydrateVerifiedUser(user)}
              onNotify={notify}
            />
          </div>
        )}

        <main className="min-h-screen">
          {activeView === 'home' && (
            <HomeView
              heroItems={heroItems}
              heroIndex={heroIndex}
              onChangeHero={setHeroIndex}
              top10={top10}
              trending={trending}
              anime={anime}
              acclaimed={acclaimed}
              spanish={spanish}
              favorites={favorites}
              history={history}
              loading={homeLoading}
              errorMsg={homeError}
              onRetry={loadHomeData}
              isFavorite={isFavorite}
              isInMyList={isInMyList}
              isInWatchlist={isInWatchlist}
              getHistoryFor={getHistoryFor}
              onPlay={handlePlayMedia}
              onStartWatchTogether={(item, type) => handleStartWatchRoomFromMedia(item, type)}
              onOpenDetail={(item, mediaType) => setDetailTarget({ item, mediaType })}
              onToggleFavorite={(item, mediaType) => toggleCollection('favorites', item, mediaType)}
              onToggleMyList={(item, mediaType) => toggleCollection('mylist', item, mediaType)}
              onToggleWatchlist={(item, mediaType) => toggleCollection('watchlist', item, mediaType)}
              onRemoveHistory={handleRemoveHistory}
              onOpenFavoritesTab={() => {
                setLibraryTab('favorites');
                navigateTo('mylist');
              }}
              onOpenHistoryTab={() => {
                setLibraryTab('history');
                navigateTo('mylist');
              }}
            />
          )}

          {(activeView === 'movies' ||
            activeView === 'tv' ||
            activeView === 'anime' ||
            activeView === 'discover' ||
            activeView === 'mylist') && (
            <CatalogView
              viewName={activeView}
              libraryTab={libraryTab}
              onChangeLibraryTab={setLibraryTab}
              apiKey={apiKey}
              language={tmdbLang}
              mylist={mylist}
              favorites={favorites}
              watchlist={watchlist}
              history={history}
              isFavorite={isFavorite}
              isInMyList={isInMyList}
              getHistoryFor={getHistoryFor}
              onPlay={handlePlayMedia}
              onOpenDetail={(item, mediaType) => setDetailTarget({ item, mediaType })}
              onToggleFavorite={(item, mediaType) => toggleCollection('favorites', item, mediaType)}
              onToggleMyList={(item, mediaType) => toggleCollection('mylist', item, mediaType)}
              onRemoveHistory={handleRemoveHistory}
              onBackHome={() => navigateTo('home')}
            />
          )}

          {activeView === 'amigos' && (
            <FriendsProfileView
              user={user}
              profile={profile}
              friendRequests={friendRequests}
              activeWatchRoomId={activeWatchRoomId}
              activeWatchTitle={playerTarget?.titulo}
              recentMediaPool={[...trending, ...top10]}
              onProfileUpdated={setProfile}
              onOpenAuth={() => setAuthOpen(true)}
              onJoinWatchRoom={handleJoinWatchRoom}
              onCreateInviteRoom={(movie) => handleStartWatchRoomFromMedia(movie)}
              onNotify={notify}
            />
          )}
        </main>

        {/* Modals */}
        <SearchModal
          isOpen={searchOpen}
          apiKey={apiKey}
          language={tmdbLang}
          onChangeLanguage={handleChangeTmdbLang}
          onClose={() => setSearchOpen(false)}
          onSelectMedia={(item, mediaType) => setDetailTarget({ item, mediaType })}
        />

        <AuthModal
          isOpen={authOpen}
          onClose={() => setAuthOpen(false)}
          onAuthSuccess={async (preferredUsername) => {
            pendingUsernameRef.current = preferredUsername;
            if (auth?.currentUser) {
              await hydrateVerifiedUser(auth.currentUser, preferredUsername);
            }
          }}
          onNotify={notify}
        />

        <WatchLobbyModal
          isOpen={watchLobbyOpen}
          quickMovies={trending.length > 0 ? trending : heroItems}
          onClose={() => setWatchLobbyOpen(false)}
          onJoinRoom={handleJoinWatchRoom}
          onCreateRoom={async (movie) => {
            await handleStartWatchRoomFromMedia(movie);
          }}
        />

        <DetailModal
          item={detailTarget?.item || null}
          mediaType={detailTarget?.mediaType || 'movie'}
          apiKey={apiKey}
          language={tmdbLang}
          isFavorite={
            detailTarget ? isFavorite(detailTarget.item.id, detailTarget.mediaType) : false
          }
          isInMyList={
            detailTarget ? isInMyList(detailTarget.item.id, detailTarget.mediaType) : false
          }
          isInWatchlist={
            detailTarget ? isInWatchlist(detailTarget.item.id, detailTarget.mediaType) : false
          }
          historyEntry={
            detailTarget ? getHistoryFor(detailTarget.item.id, detailTarget.mediaType) : null
          }
          onClose={() => setDetailTarget(null)}
          onPlay={(item, type, opts) => handlePlayMedia(item, type, opts)}
          onStartWatchTogether={(item, type, opts) =>
            handleStartWatchRoomFromMedia(item, type, opts)
          }
          onToggleFavorite={(item, type) => toggleCollection('favorites', item, type)}
          onToggleMyList={(item, type) => toggleCollection('mylist', item, type)}
          onToggleWatchlist={(item, type) => toggleCollection('watchlist', item, type)}
        />

        {routeMediaLoading && (
          <div className="fixed inset-0 z-[70] bg-[#090a0f]/95 backdrop-blur-md flex flex-col items-center justify-center gap-3 text-center px-6">
            <div className="w-9 h-9 rounded-full border-2 border-[#e50914] border-t-transparent animate-spin" />
            <p className="text-sm font-semibold text-white">
              Abriendo título directamente en español...
            </p>
          </div>
        )}

        <PremiumModal
          isOpen={premiumOpen}
          user={user}
          membership={vipMembership}
          ownerFreePreview={ownerFreePreview}
          onToggleOwnerFreePreview={handleToggleOwnerFreePreview}
          onClose={() => setPremiumOpen(false)}
          onOpenAuth={() => setAuthOpen(true)}
          onNotify={notify}
        />

        {(playerTarget || (activeWatchRoomId && user?.emailVerified)) && (
          <PlayerModal
            target={playerTarget}
            roomId={activeWatchRoomId}
            user={user}
            profile={profile}
            canPlay={hasVipAccess}
            vipLoading={vipLoading}
            onOpenPremium={() => setPremiumOpen(true)}
            apiKey={apiKey}
            language={tmdbLang}
            defaultProvider={defaultProvider}
            isFavorite={
              playerTarget ? isFavorite(playerTarget.id, playerTarget.tipo) : false
            }
            isInMyList={
              playerTarget ? isInMyList(playerTarget.id, playerTarget.tipo) : false
            }
            onToggleFavorite={(item, mediaType) => toggleCollection('favorites', item, mediaType)}
            onToggleMyList={(item, mediaType) => toggleCollection('mylist', item, mediaType)}
            onSelectRelatedMedia={(item, mediaType) => handlePlayMedia(item, mediaType)}
            onClose={() => {
              setPlayerTarget(null);
              setActiveWatchRoomId(null);
              pushAppUrl(buildViewPath(activeView));
            }}
            onEpisodeUrlChange={(season, episode) => {
              if (playerTarget?.tipo === 'tv' && !activeWatchRoomId) {
                pushAppUrl(
                  buildMediaPath('tv', playerTarget.id, playerTarget.titulo, season, episode),
                  true
                );
              }
            }}
            onSaveHistory={handleSaveHistory}
            onConvertToWatchRoom={handleConvertSoloToWatchRoom}
            onNotify={notify}
          />
        )}

        <VirtualKeyboardModal />
        <ControllerHudBar />

        {/* Toast */}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-[110] px-4 py-2.5 rounded-xl backdrop-blur-xl border text-xs sm:text-sm font-medium shadow-2xl ${
              toast.tone === 'warning'
                ? 'bg-amber-950/95 border-amber-400/40 text-amber-100'
                : toast.tone === 'success'
                  ? 'bg-emerald-950/95 border-emerald-400/40 text-emerald-100'
                  : 'bg-zinc-900/95 border-white/15 text-white'
            }`}
          >
            {toast.message}
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}
