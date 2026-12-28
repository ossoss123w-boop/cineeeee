import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import Hls from 'hls.js';
import Peer, { type DataConnection, type MediaConnection } from 'peerjs';
import {
  ArrowLeft,
  Bookmark,
  Captions,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crown,
  Film,
  Heart,
  Keyboard,
  Link2,
  Loader2,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Send,
  Settings,
  Sparkles,
  Tv,
  Upload,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  TV_PLAYER_ACTION_EVENT,
  isSmartTvUserAgent,
  useTvNavigation,
  type TvPlayerActionDetail,
} from '../context/TvNavigationContext';
import {
  HTML5_PRESETS,
  PROVEEDORES,
  buildMovieResolveCacheKey,
  findProviderByGroupAndIdx,
  getHtml5PresetByIdx,
  getProviderById,
  getProviderLocation,
  readMovieResolveSwrCache,
  resolveMovieBundle,
  resolveProviderUrl,
  resolveWorkerHtml5Source,
  resolveWorkerSpanishMirrors,
} from '../config/providers';
import {
  getDisplayTypeLabel,
  getPosterUrl,
  getRating,
  getTitle,
  getYear,
  resolveImdbId,
  tmdbFetch,
} from '../config/tmdb';
import {
  MAX_WATCH_ROOM_PARTICIPANTS,
  leaveWatchParticipant,
  sendWatchRoomMessage,
  subscribeWatchParticipants,
  subscribeWatchRoom,
  subscribeWatchRoomMessages,
  updateWatchRoomState,
  upsertWatchParticipant,
} from '../services/firestoreService';
import type {
  AudioDubGroup,
  EpisodeSummary,
  Html5MirrorOption,
  Html5SubtitleOption,
  MediaItem,
  MediaType,
  MovieResolveResponse,
  PlayerTarget,
  ServerGroup,
  SpanishMirrorOption,
  UserProfile,
  WatchRoomDoc,
  WatchRoomMessage,
  WatchRoomParticipant,
} from '../types/app';
import { formatClock, sanitizeHttpUrl, translateFirebaseError } from '../utils/security';
import { buildMediaSlugUrl } from '../utils/slug';
import {
  filterPlayableHlsLevels,
  getActiveSubtitleCues,
  isRtlSubtitleText,
  parseWebVttCuesClient,
  type SubtitleCue,
} from '../utils/subtitles';
import { AvatarImage } from './DefaultAvatar';

function formatVideoQualityFromDims(width: number, height: number): string {
  if (width >= 3800 || height >= 2160) return '4K UHD';
  if (width >= 1900 || height >= 1080) return '1080p HD';
  if (width >= 1260 || height >= 720) return '720p HD';
  if (height > 0) return `${height}p HD`;
  return 'Máx. calidad';
}

interface SidebarMediaDetail extends MediaItem {
  genres?: { id: number; name: string }[];
  runtime?: number;
  episode_run_time?: number[];
  number_of_seasons?: number;
  seasons?: { season_number: number; name: string; episode_count: number }[];
  recommendations?: { results?: MediaItem[] };
  similar?: { results?: MediaItem[] };
}

interface PlayerModalProps {
  target: PlayerTarget | null;
  roomId: string | null;
  user: User | null;
  profile: UserProfile | null;
  canPlay: boolean;
  vipLoading?: boolean;
  onOpenPremium: () => void;
  apiKey: string;
  language: string;
  defaultProvider: string;
  isFavorite?: boolean;
  isInMyList?: boolean;
  onToggleFavorite?: (item: MediaItem, mediaType: MediaType) => void;
  onToggleMyList?: (item: MediaItem, mediaType: MediaType) => void;
  onSelectRelatedMedia?: (item: MediaItem, mediaType: MediaType) => void;
  onClose: () => void;
  onEpisodeUrlChange?: (season: number, episode: number) => void;
  onSaveHistory: (entry: {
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
  }) => void;
  onConvertToWatchRoom: (opts: {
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
  }) => Promise<void>;
  onNotify: (msg: string, tone?: 'default' | 'warning' | 'success') => void;
}

interface PeerSyncPayload {
  kind: 'sync';
  isPlaying: boolean;
  positionSeconds: number;
  durationSeconds: number;
  playbackUpdatedAtMs: number;
  syncSeq: number;
  serverGroup: ServerGroup;
  serverIdx: number;
  serverLabel: string;
  serverUrl: string;
  subtitleUrl: string;
  season: number;
  episode: number;
  actorName?: string;
}

interface Html5QualityOption {
  levelIndex: number;
  label: string;
  height: number;
}

function convertSrtToVtt(srtText: string): string {
  const clean = srtText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const withDots = clean.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return `WEBVTT\n\n${withDots}`;
}

function isHlsStream(url: string): boolean {
  return /\.m3u8(\?|$)/i.test(url) || url.toLowerCase().includes('m3u8');
}

function isDubPreset(mode: string): boolean {
  return mode.startsWith('dub-es');
}

function isArabicPresetMode(mode: string): boolean {
  return mode === 'sub-ar' || mode === 'sub-ar-pro';
}

function getDefaultFallbackProviderId(mode: string, hasImdb: boolean): string {
  if (mode === 'dub-es') return hasImdb ? 'embed69-es' : 'vimeus-es';
  if (mode === 'dub-es-alt' || mode === 'dub-es-multi') return 'vimeus-es';
  return 'vidsrc-sh';
}

function sanitizeDirectStreamUrl(rawUrl: string | null | undefined): string {
  const clean = sanitizeHttpUrl(rawUrl);
  if (!clean) return '';
  try {
    const parsed = new URL(clean);
    const lowerHash = parsed.hash.toLowerCase();
    const lowerPath = parsed.pathname.toLowerCase();
    // Reject SPA app links (#watch/, #movies, etc.) or embed HTML wrapper routes
    if (lowerHash.includes('watch/') || lowerHash.includes('movie') || lowerHash.includes('tv')) {
      return '';
    }
    if (
      typeof window !== 'undefined' &&
      parsed.origin === window.location.origin &&
      !lowerPath.startsWith('/api/proxy')
    ) {
      return '';
    }
    if (!lowerPath.startsWith('/api/proxy') && (/\/embed\//i.test(lowerPath) || /\/f\/tt\d+/i.test(lowerPath))) {
      return '';
    }
    return clean;
  } catch {
    return '';
  }
}

export function PlayerModal({
  target,
  roomId,
  user,
  profile,
  canPlay,
  vipLoading = false,
  onOpenPremium,
  apiKey,
  language,
  defaultProvider,
  isFavorite = false,
  isInMyList = false,
  onToggleFavorite,
  onToggleMyList,
  onSelectRelatedMedia,
  onClose,
  onEpisodeUrlChange,
  onSaveHistory,
  onConvertToWatchRoom,
  onNotify,
}: PlayerModalProps) {
  const isWatchRoom = Boolean(roomId);
  const isOpen = Boolean(target || roomId);

  // Playback & server state
  const [tipo, setTipo] = useState<MediaType>(target?.tipo || 'movie');
  const [tmdbId, setTmdbId] = useState<number>(target?.id || 0);
  const [titulo, setTitulo] = useState<string>(target?.titulo || 'Reproductor');
  const [imdbId, setImdbId] = useState<string>(target?.imdbId || '');
  const [imdbLoading, setImdbLoading] = useState(false);
  const [temporada, setTemporada] = useState<number>(target?.temporada || 1);
  const [episodio, setEpisodio] = useState<number>(target?.episodio || 1);
  const [episodes, setEpisodes] = useState<EpisodeSummary[]>(target?.episodes || []);

  const isExplicitUnifiedOrig = !target?.preferredServerId || target.preferredServerId === 'html5-orig';
  const [serverGroup, setServerGroup] = useState<ServerGroup>(() =>
    target?.directVideoUrl || isExplicitUnifiedOrig || target?.preferredServerId?.startsWith('html5-')
      ? 'direct'
      : getProviderLocation(target?.preferredServerId || defaultProvider).serverGroup
  );
  const [serverIdx, setServerIdx] = useState<number>(() => {
    if (target?.directVideoUrl || isExplicitUnifiedOrig) return 0;
    if (target?.preferredServerId?.startsWith('html5-')) {
      return HTML5_PRESETS.find((p) => p.id === target.preferredServerId)?.serverIdx ?? 0;
    }
    return getProviderLocation(target?.preferredServerId || defaultProvider).serverIdx;
  });

  // Direct HTML5 stream + subtitles per preset & unified multi-audio resolve state
  const [directUrlInput, setDirectUrlInput] = useState<string>(
    sanitizeDirectStreamUrl(target?.directVideoUrl || '')
  );
  const [subtitleUrlInput, setSubtitleUrlInput] = useState<string>(target?.directSubtitleUrl || '');
  const [activeDirectUrl, setActiveDirectUrl] = useState<string>(
    sanitizeDirectStreamUrl(target?.directVideoUrl || '')
  );
  const [activeSubtitleUrl, setActiveSubtitleUrl] = useState<string>(
    sanitizeHttpUrl(target?.directSubtitleUrl || '')
  );
  const [presetStreams, setPresetStreams] = useState<
    Record<
      number,
      {
        videoUrl: string;
        subtitleUrl: string;
        subtitleLang?: 'ar' | 'es';
        subtitleMirrors?: Html5SubtitleOption[];
        mirrors?: Html5MirrorOption[];
      }
    >
  >({});
  const [originalLanguage, setOriginalLanguage] = useState<string>(
    target?.itemMeta?.original_language || ''
  );
  const [activeAudioGroup, setActiveAudioGroup] = useState<AudioDubGroup>('orig');
  const activeAudioGroupRef = useRef<AudioDubGroup>('orig');
  activeAudioGroupRef.current = activeAudioGroup;
  const [resolvedBundle, setResolvedBundle] = useState<MovieResolveResponse | null>(null);
  const resolvedBundleRef = useRef<MovieResolveResponse | null>(null);
  const [availableMirrors, setAvailableMirrors] = useState<Html5MirrorOption[]>([]);
  const [activeMirrorId, setActiveMirrorId] = useState<string>('');
  const [availableSubtitles, setAvailableSubtitles] = useState<Html5SubtitleOption[]>([]);
  const [activeSubtitleId, setActiveSubtitleId] = useState<string>('');
  const [activeSubtitleLang, setActiveSubtitleLang] = useState<'ar' | 'es'>('es');
  const [subtitlesUserEnabled, setSubtitlesUserEnabled] = useState<boolean>(false);
  const [parsedSubCues, setParsedSubCues] = useState<SubtitleCue[]>([]);
  const [subFontSize, setSubFontSize] = useState<number>(20);
  const [subBgOpacity, setSubBgOpacity] = useState<number>(0.78);
  const [subOffsetSec, setSubOffsetSec] = useState<number>(0);
  const [localSubLabel, setLocalSubLabel] = useState<string>('');
  const [controlsVisible, setControlsVisible] = useState<boolean>(true);
  const [subSettingsOpen, setSubSettingsOpen] = useState<boolean>(false);
  const [audioMenuOpen, setAudioMenuOpen] = useState<boolean>(false);
  const [videoMuted, setVideoMuted] = useState<boolean>(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [sidebarDetail, setSidebarDetail] = useState<SidebarMediaDetail | null>(
    (target?.itemMeta as SidebarMediaDetail) || null
  );
  const [jumpEpisodeInput, setJumpEpisodeInput] = useState<string>('');
  const [spanishMirrors, setSpanishMirrors] = useState<SpanishMirrorOption[]>([]);
  const [loadingSpanishMirrors, setLoadingSpanishMirrors] = useState<boolean>(false);
  const [activeSpanishMirrorUrl, setActiveSpanishMirrorUrl] = useState<string>('');
  const [activeSpanishMirrorLabel, setActiveSpanishMirrorLabel] = useState<string>('');
  const [resolvingWorkerPreset, setResolvingWorkerPreset] = useState<boolean>(false);
  const [showManualDirectForm, setShowManualDirectForm] = useState<boolean>(false);
  const [autoFallbackNotice, setAutoFallbackNotice] = useState<string>('');
  const [embedSubLangOverride, setEmbedSubLangOverride] = useState<'es' | 'ar' | ''>('');
  const autoExtractKeyRef = useRef<string>('');
  const extractReqSeqRef = useRef<number>(0);
  const failedMirrorUrlsRef = useRef<Set<string>>(new Set());
  const availableMirrorsRef = useRef<Html5MirrorOption[]>([]);
  const activeSubtitleUrlRef = useRef<string>(sanitizeHttpUrl(target?.directSubtitleUrl || ''));
  const displayClockSecRef = useRef<number>(target?.resumeSeconds || 0);
  const desiredResumeSecRef = useRef<number>(target?.resumeSeconds || 0);
  const pendingResumeSecondsRef = useRef<number | null>(null);
  const cdnRefreshAttemptedRef = useRef<boolean>(false);
  const streamHealthyRef = useRef<boolean>(false);
  const startupWatchdogTimerRef = useRef<number | null>(null);
  const stallWatchdogTimerRef = useRef<number | null>(null);
  const controlsHideTimerRef = useRef<number | null>(null);
  const localSubFileInputRef = useRef<HTMLInputElement | null>(null);
  const rotateToNextMirrorRef = useRef<(failedUrl: string, reason: 'hls' | 'video' | 'slow' | 'expired') => void>(
    () => {}
  );

  // HLS quality, resolution & audio track state
  const [hlsQualities, setHlsQualities] = useState<Html5QualityOption[]>([]);
  const [selectedHlsLevel, setSelectedHlsLevel] = useState<number>(-1);
  const [hlsAudioTracks, setHlsAudioTracks] = useState<
    Array<{ id: number; label: string; lang: string }>
  >([]);
  const [selectedAudioTrack, setSelectedAudioTrack] = useState<number>(-1);
  const [detectedQualityLabel, setDetectedQualityLabel] = useState<string>('Máx. calidad');
  const [needsUnmuteTap, setNeedsUnmuteTap] = useState<boolean>(false);

  // Sync clock & status state
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [positionSeconds, setPositionSeconds] = useState<number>(target?.resumeSeconds || 0);
  const [durationSeconds, setDurationSeconds] = useState<number>(0);
  const [playbackUpdatedAtMs, setPlaybackUpdatedAtMs] = useState<number>(() => Date.now());
  const [displayClockSec, setDisplayClockSec] = useState<number>(target?.resumeSeconds || 0);
  const [lastSyncActor, setLastSyncActor] = useState<string>('');

  // Watch2Together room state
  const [roomDoc, setRoomDoc] = useState<WatchRoomDoc | null>(null);
  const [roomNotFound, setRoomNotFound] = useState(false);
  const [roomFull, setRoomFull] = useState(false);
  const [participants, setParticipants] = useState<WatchRoomParticipant[]>([]);
  const [roomMessages, setRoomMessages] = useState<WatchRoomMessage[]>([]);
  const [roomChatText, setRoomChatText] = useState('');
  const [micActive, setMicActive] = useState(false);
  const [peerId, setPeerId] = useState('');

  // Refs for <video>, HLS, stage fullscreen, virtual keyboard inputs & sync state
  const stageRef = useRef<HTMLDivElement | null>(null);
  const serversSectionRef = useRef<HTMLDivElement | null>(null);
  const directUrlInputRef = useRef<HTMLInputElement | null>(null);
  const subtitleUrlInputRef = useRef<HTMLInputElement | null>(null);
  const roomChatInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const trackBlobUrlRef = useRef<string | null>(null);
  const roomChatEndRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const { setIsPlayerOpen, openVirtualKeyboardForElement, virtualKeyboard, selectPicker } =
    useTvNavigation();

  useEffect(() => {
    setIsPlayerOpen(isOpen);
    return () => setIsPlayerOpen(false);
  }, [isOpen, setIsPlayerOpen]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleStageFullscreen = useCallback(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
      return;
    }
    if (typeof stageEl.requestFullscreen === 'function') {
      void stageEl.requestFullscreen().catch(() => {});
      return;
    }
    const vid = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (vid && typeof vid.webkitEnterFullscreen === 'function') {
      vid.webkitEnterFullscreen();
    }
  }, []);

  const ignoreLocalEventsUntilMsRef = useRef<number>(0);
  const syncSeqRef = useRef<number>(1);
  const lastAppliedSyncRef = useRef<{ seq: number; updatedAtMs: number }>({
    seq: 0,
    updatedAtMs: 0,
  });
  const latestSyncStateRef = useRef<{
    isPlaying: boolean;
    positionSeconds: number;
    durationSeconds: number;
    playbackUpdatedAtMs: number;
  }>({
    isPlaying: false,
    positionSeconds: 0,
    durationSeconds: 0,
    playbackUpdatedAtMs: Date.now(),
  });
  const lastHistorySaveRef = useRef<number>(0);
  const resumeAppliedRef = useRef<boolean>(false);

  const peerRef = useRef<Peer | null>(null);
  const peerConnsRef = useRef<Map<string, DataConnection>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const audioCallsRef = useRef<Map<string, MediaConnection>>(new Map());
  const remoteAudioRefs = useRef<Map<string, HTMLAudioElement>>(new Map());

  const activeHtml5Preset = useMemo(() => getHtml5PresetByIdx(serverIdx), [serverIdx]);

  // Sync local state when opening a new solo target (default = HTML5 Original Audio, subtitles OFF/clean)
  useEffect(() => {
    if (!target || isWatchRoom) return;
    setTipo(target.tipo);
    setTmdbId(target.id);
    setTitulo(target.titulo);
    setImdbId(target.imdbId || '');
    setOriginalLanguage(target.itemMeta?.original_language || '');
    setTemporada(target.temporada || 1);
    setEpisodio(target.episodio || 1);
    setEpisodes(target.episodes || []);

    const safeVideo = sanitizeDirectStreamUrl(target.directVideoUrl || '');
    const safeSub = sanitizeHttpUrl(target.directSubtitleUrl || '');
    const isDirect = Boolean(safeVideo);
    const pref = target.preferredServerId || 'html5-orig';
    const isUnified = pref === 'html5-orig';
    const html5PresetMatch = HTML5_PRESETS.find((p) => p.id === pref);

    if (isDirect || isUnified) {
      setServerGroup('direct');
      setServerIdx(0);
    } else if (html5PresetMatch) {
      setServerGroup('direct');
      setServerIdx(html5PresetMatch.serverIdx);
    } else {
      const initialLoc = getProviderLocation(pref || defaultProvider);
      setServerGroup(initialLoc.serverGroup);
      setServerIdx(initialLoc.serverIdx);
    }

    setActiveAudioGroup(
      html5PresetMatch?.modeKey === 'dub-es-alt'
        ? 'es-cast'
        : html5PresetMatch?.modeKey?.startsWith('dub-es')
          ? 'es-lat'
          : 'orig'
    );
    setResolvedBundle(null);
    resolvedBundleRef.current = null;
    setActiveDirectUrl(safeVideo);
    setActiveSubtitleUrl(safeSub);
    setDirectUrlInput(safeVideo);
    setSubtitleUrlInput(safeSub);
    setAutoFallbackNotice('');
    setPresetStreams({});
    setAvailableMirrors([]);
    setActiveMirrorId('');
    setAvailableSubtitles([]);
    setActiveSubtitleId('');
    setActiveSubtitleLang('es');
    // Leave screen clean on open until the user selects a subtitle track or preset with subs
    setSubtitlesUserEnabled(Boolean(safeSub) || Boolean(html5PresetMatch && html5PresetMatch.subtitleEnabled));
    setParsedSubCues([]);
    setLocalSubLabel('');
    setSubOffsetSec(0);
    setSubSettingsOpen(false);
    setAudioMenuOpen(false);
    setControlsVisible(true);
    setHlsAudioTracks([]);
    setSelectedAudioTrack(-1);
    setSpanishMirrors([]);
    setActiveSpanishMirrorUrl('');
    setActiveSpanishMirrorLabel('');
    failedMirrorUrlsRef.current.clear();
    cdnRefreshAttemptedRef.current = false;
    pendingResumeSecondsRef.current = null;
    autoExtractKeyRef.current = '';

    const startSec = Math.max(0, target.resumeSeconds || 0);
    setPositionSeconds(startSec);
    setDisplayClockSec(startSec);
    desiredResumeSecRef.current = startSec;
    setPlaybackUpdatedAtMs(Date.now());
    setIsPlaying(Boolean(safeVideo));
    latestSyncStateRef.current = {
      isPlaying: Boolean(safeVideo),
      positionSeconds: startSec,
      durationSeconds: 0,
      playbackUpdatedAtMs: Date.now(),
    };
    resumeAppliedRef.current = false;
  }, [target, isWatchRoom, defaultProvider]);

  // Resolve IMDb ID + full sidebar metadata (genres, runtime, seasons, related)
  useEffect(() => {
    if (!isOpen || !tmdbId) return;
    let active = true;
    setSidebarDetail((target?.itemMeta as SidebarMediaDetail) || null);
    if (!imdbId) {
      setImdbLoading(true);
      resolveImdbId(tipo, tmdbId, apiKey, language)
        .then((resolved) => {
          if (active && resolved) setImdbId(resolved);
        })
        .finally(() => {
          if (active) setImdbLoading(false);
        });
    }
    if (apiKey) {
      tmdbFetch<SidebarMediaDetail>(
        `/${tipo}/${tmdbId}`,
        { append_to_response: 'external_ids,recommendations,similar' },
        apiKey,
        language
      )
        .then((detail) => {
          if (!active || !detail) return;
          setSidebarDetail(detail);
          if (detail.original_language) {
            setOriginalLanguage(detail.original_language);
          }
          const resolvedExternalImdb = detail.external_ids?.imdb_id || detail.imdb_id || '';
          if (resolvedExternalImdb && !imdbId) {
            setImdbId(resolvedExternalImdb);
          }
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [isOpen, tmdbId, tipo, imdbId, apiKey, language, target?.itemMeta]);

  // Fetch season episodes if joining a TV room without cached episode pills
  useEffect(() => {
    if (!isOpen || tipo !== 'tv' || !tmdbId || episodes.length > 0) return;
    let active = true;
    tmdbFetch<{ episodes?: EpisodeSummary[] }>(
      `/tv/${tmdbId}/season/${temporada}`,
      {},
      apiKey,
      language
    )
      .then((data) => {
        if (active && Array.isArray(data.episodes)) {
          setEpisodes(data.episodes);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, tipo, tmdbId, temporada, episodes.length, apiKey, language]);

  // Time-windowed remote sync guard (~1400ms covers buffered seeked/play/pause DOM events)
  const runWithRemoteSyncGuard = useCallback((fn: () => void) => {
    ignoreLocalEventsUntilMsRef.current = Date.now() + 1400;
    try {
      fn();
    } finally {
      ignoreLocalEventsUntilMsRef.current = Math.max(
        ignoreLocalEventsUntilMsRef.current,
        Date.now() + 1200
      );
    }
  }, []);

  const isGuardActive = () => Date.now() < ignoreLocalEventsUntilMsRef.current;

  // Attempt play cleanly with autoplay muted fallback
  const safePlayVideo = useCallback((videoEl: HTMLVideoElement) => {
    videoEl.play().catch((err: unknown) => {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError') {
        videoEl.muted = true;
        setNeedsUnmuteTap(true);
        videoEl.play().catch(() => {});
      }
    });
  }, []);

  // Compute current active embed provider & URL
  const activeProvider = useMemo(() => {
    if (serverGroup === 'direct') return null;
    const prov = findProviderByGroupAndIdx(serverGroup, serverIdx);
    if (prov.requiresImdb && !imdbId && !imdbLoading) {
      return getProviderById('vimeus-es');
    }
    return prov;
  }, [serverGroup, serverIdx, imdbId, imdbLoading]);

  const activeIframeUrl = useMemo(() => {
    if (serverGroup === 'direct') return '';
    if (activeSpanishMirrorUrl) return sanitizeHttpUrl(activeSpanishMirrorUrl);
    if (!activeProvider || !tmdbId) return '';
    if (activeProvider.requiresImdb && !imdbId) return '';
    const base = resolveProviderUrl(activeProvider, tipo, tmdbId, temporada, episodio, imdbId);
    if (embedSubLangOverride === 'ar' && activeProvider.id === 'vidsrc-sh') {
      return base.replace('ds_lang=es', 'ds_lang=ar');
    }
    return base;
  }, [
    serverGroup,
    activeSpanishMirrorUrl,
    activeProvider,
    tmdbId,
    tipo,
    temporada,
    episodio,
    imdbId,
    embedSubLangOverride,
  ]);

  const activeServerLabel =
    serverGroup === 'direct'
      ? activeHtml5Preset.nombre
      : activeSpanishMirrorLabel || activeProvider?.nombre || 'Embed69 · LAT / ESP';

  // Load real verified LAT / ESP Embed mirrors for this exact title/episode (ONLY when VIP/unlocked)
  useEffect(() => {
    if (!isOpen || !tmdbId || !canPlay) {
      setLoadingSpanishMirrors(false);
      return;
    }
    let cancelled = false;
    setLoadingSpanishMirrors(true);
    resolveWorkerSpanishMirrors({
      tipo,
      tmdbId,
      season: temporada,
      episode: episodio,
      imdbId,
      title: titulo,
    })
      .then((list) => {
        if (!cancelled) setSpanishMirrors(list);
      })
      .finally(() => {
        if (!cancelled) setLoadingSpanishMirrors(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, tmdbId, tipo, temporada, episodio, imdbId, titulo, canPlay]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, activeDirectUrl]);

  const relatedItems = useMemo(() => {
    const rec = sidebarDetail?.recommendations?.results || [];
    const sim = sidebarDetail?.similar?.results || [];
    const pool = [...rec, ...sim];
    const seen = new Set<number>();
    const list: MediaItem[] = [];
    for (const item of pool) {
      if (!item?.id || item.id === tmdbId || seen.has(item.id)) continue;
      if (!item.poster_path && !item.backdrop_path) continue;
      seen.add(item.id);
      list.push(item);
      if (list.length >= 5) break;
    }
    return list;
  }, [sidebarDetail, tmdbId]);

  // Fetch & parse active VTT/SRT subtitle cues in memory for custom HTML #player-sub-overlay
  useEffect(() => {
    if (trackBlobUrlRef.current) {
      URL.revokeObjectURL(trackBlobUrlRef.current);
      trackBlobUrlRef.current = null;
    }
    if (activeSubtitleId === 'local-file') {
      return;
    }
    const cleanSub = sanitizeHttpUrl(activeSubtitleUrl);
    if (serverGroup !== 'direct' || !subtitlesUserEnabled || !cleanSub) {
      setParsedSubCues([]);
      return;
    }

    let cancelled = false;
    fetch(cleanSub)
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error('sub-fetch-failed'))))
      .then((rawText) => {
        if (cancelled) return;
        const vttText = /^WEBVTT/i.test(rawText.trim()) ? rawText : convertSrtToVtt(rawText);
        const cues = parseWebVttCuesClient(vttText);
        setParsedSubCues(cues);
      })
      .catch(() => {
        if (cancelled) return;
        setParsedSubCues([]);
      });

    return () => {
      cancelled = true;
    };
  }, [serverGroup, activeSubtitleUrl, activeSubtitleId, subtitlesUserEnabled]);

  const activeOverlayCues = useMemo(() => {
    if (!subtitlesUserEnabled || parsedSubCues.length === 0) return [];
    return getActiveSubtitleCues(parsedSubCues, displayClockSec, subOffsetSec);
  }, [subtitlesUserEnabled, parsedSubCues, displayClockSec, subOffsetSec]);

  const revealControlsTemporarily = useCallback(() => {
    setControlsVisible(true);
    if (controlsHideTimerRef.current !== null) {
      window.clearTimeout(controlsHideTimerRef.current);
    }
    controlsHideTimerRef.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setControlsVisible(false);
      }
    }, 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (controlsHideTimerRef.current !== null) {
        window.clearTimeout(controlsHideTimerRef.current);
      }
    };
  }, []);

  const clearStreamWatchdogs = useCallback(() => {
    if (startupWatchdogTimerRef.current !== null) {
      window.clearTimeout(startupWatchdogTimerRef.current);
      startupWatchdogTimerRef.current = null;
    }
    if (stallWatchdogTimerRef.current !== null) {
      window.clearTimeout(stallWatchdogTimerRef.current);
      stallWatchdogTimerRef.current = null;
    }
  }, []);

  const hasUntriedMirrorFor = useCallback((currentUrl: string): boolean => {
    const cleanCurrent = sanitizeDirectStreamUrl(currentUrl);
    return availableMirrorsRef.current.some((m) => {
      const clean = sanitizeDirectStreamUrl(m.videoUrl);
      return Boolean(clean && clean !== cleanCurrent && !failedMirrorUrlsRef.current.has(clean));
    });
  }, []);

  // Mount HLS.js or native <video> stream at highest resolution with startup & stall watchdog
  useEffect(() => {
    clearStreamWatchdogs();
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    streamHealthyRef.current = false;
    setHlsQualities([]);
    setSelectedHlsLevel(-1);
    setHlsAudioTracks([]);
    setSelectedAudioTrack(-1);
    const activeMirrorObj = availableMirrorsRef.current.find((m) => m.id === activeMirrorId);
    setDetectedQualityLabel(
      activeMirrorObj?.qualityLabel
        ? activeMirrorObj.qualityLabel === '4K'
          ? '4K UHD'
          : `${activeMirrorObj.qualityLabel} HD`
        : 'Máx. calidad'
    );
    setNeedsUnmuteTap(false);
    resumeAppliedRef.current = false;

    const vid = videoRef.current;
    const streamUrl = sanitizeHttpUrl(activeDirectUrl);
    if (!vid || serverGroup !== 'direct' || !streamUrl) return;

    // Auto-switch to a faster mirror if the current one takes >4.5s without delivering first data
    if (hasUntriedMirrorFor(streamUrl)) {
      startupWatchdogTimerRef.current = window.setTimeout(() => {
        if (!streamHealthyRef.current && videoRef.current && !videoRef.current.paused) {
          rotateToNextMirrorRef.current(streamUrl, 'slow');
        } else if (!streamHealthyRef.current && videoRef.current?.readyState === 0) {
          rotateToNextMirrorRef.current(streamUrl, 'slow');
        }
      }, 4500);
    }

    const syncOriginalHlsAudio = (hlsInstance: Hls) => {
      const tracks = hlsInstance.audioTracks || [];
      if (tracks.length === 0) {
        setHlsAudioTracks([]);
        setSelectedAudioTrack(-1);
        return;
      }
      const mapped = tracks.map((t, idx) => ({
        id: typeof t.id === 'number' ? t.id : idx,
        label: t.name || t.lang || `Audio ${idx + 1}`,
        lang: (t.lang || '').toLowerCase(),
      }));
      setHlsAudioTracks(mapped);

      const isSpanishSelection =
        activeAudioGroupRef.current === 'es-lat' ||
        activeAudioGroupRef.current === 'es-cast' ||
        isDubPreset(activeHtml5Preset.modeKey);

      if (isSpanishSelection) {
        const esTrack = mapped.find((t) =>
          /\b(es|spa|lat|esp|spanish|espa[ñn]ol|castellano)\b/i.test(`${t.lang} ${t.label}`)
        );
        if (esTrack && hlsInstance.audioTrack !== esTrack.id) {
          hlsInstance.audioTrack = esTrack.id;
          setSelectedAudioTrack(esTrack.id);
        } else {
          setSelectedAudioTrack(hlsInstance.audioTrack);
        }
        return;
      }

      const normOrig = (originalLanguage || 'en').toLowerCase().split(/[-_]/)[0] || 'en';
      const scoreTrack = (t: { label: string; lang: string }) => {
        const text = `${t.lang} ${t.label}`.toLowerCase();
        if (normOrig === 'en' && /\b(en|eng|english)\b/i.test(text)) return 120;
        if (normOrig && text.includes(normOrig)) return 120;
        if (/\b(original|ost)\b/i.test(text)) return 100;
        if (/\b(hi|hin|hindi|ta|tam|tamil|te|tel|telugu|kn|ml|bn|pa|gu|ur|es|spa|lat)\b/i.test(text) && !text.includes(normOrig)) {
          return -100;
        }
        if (/\b(en|eng|english)\b/i.test(text)) return 20;
        return 10;
      };
      const best = [...mapped].sort((a, b) => scoreTrack(b) - scoreTrack(a))[0];
      if (best && hlsInstance.audioTrack !== best.id) {
        hlsInstance.audioTrack = best.id;
      }
      setSelectedAudioTrack(best ? best.id : hlsInstance.audioTrack);
    };

    if (isHlsStream(streamUrl) && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        startLevel: -1,
        capLevelToPlayerSize: false,
        maxBufferLength: 60,
        maxMaxBufferLength: 120,
        manifestLoadingTimeOut: 4500,
        levelLoadingTimeOut: 5000,
        fragLoadingTimeOut: 7000,
      });
      hlsRef.current = hls;
      hls.loadSource(streamUrl);
      hls.attachMedia(vid);

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        syncOriginalHlsAudio(hls);
        const levels = data.levels || [];
        if (levels.length > 0) {
          // Filter out HEVC / H.265 / 10-bit levels that render black screen in browsers
          const { playable, rejectedHevcCount } = filterPlayableHlsLevels(levels);
          if (playable.length === 0 && rejectedHevcCount > 0) {
            clearStreamWatchdogs();
            hls.destroy();
            if (hlsRef.current === hls) hlsRef.current = null;
            rotateToNextMirrorRef.current(streamUrl, 'hls');
            return;
          }

          const targetList =
            playable.length > 0
              ? playable
              : levels.map((lvl, index) => ({
                  level: lvl,
                  index,
                  height: lvl.height || 0,
                  isH264: false,
                }));

          const topEntry = targetList[0];
          const bestIdx = topEntry ? topEntry.index : 0;
          const maxWidth = topEntry?.level?.width || 0;
          const maxHeight = topEntry ? topEntry.height : 0;
          const uniqueHeights = new Map<number, { index: number; width: number }>();
          targetList.forEach(({ index, height, level }) => {
            if (height > 0 && !uniqueHeights.has(height)) {
              uniqueHeights.set(height, { index, width: level.width || 0 });
            }
          });

          // Force highest playable H.264 level by default
          hls.currentLevel = bestIdx;
          hls.nextLevel = bestIdx;
          setSelectedHlsLevel(bestIdx);
          if (maxHeight > 0 || maxWidth > 0) {
            setDetectedQualityLabel(formatVideoQualityFromDims(maxWidth, maxHeight));
          }

          const opts: Html5QualityOption[] = Array.from(uniqueHeights.entries())
            .sort((a, b) => b[0] - a[0])
            .map(([height, info]) => {
              const badge = formatVideoQualityFromDims(info.width, height);
              return {
                levelIndex: info.index,
                height,
                label: badge.replace(' HD', '').replace(' UHD', ' (2160p)'),
              };
            });
          setHlsQualities(opts);
        }

        const pendingSec = pendingResumeSecondsRef.current;
        if (pendingSec !== null && pendingSec > 0 && vid) {
          runWithRemoteSyncGuard(() => {
            vid.currentTime = pendingSec;
            setDisplayClockSec(pendingSec);
          });
          pendingResumeSecondsRef.current = null;
          safePlayVideo(vid);
        }
      });

      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
        syncOriginalHlsAudio(hls);
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_evt, data) => {
        const lvl = hls.levels[data.level];
        if (lvl?.height || lvl?.width) {
          setDetectedQualityLabel(formatVideoQualityFromDims(lvl.width || 0, lvl.height || 0));
        }
      });

      let netRetries = 0;
      hls.on(Hls.Events.FRAG_LOADED, () => {
        netRetries = 0;
        streamHealthyRef.current = true;
        clearStreamWatchdogs();
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (!data.fatal) return;
        const statusCode = Number((data.response as { code?: number } | undefined)?.code || 0);
        if (statusCode === 403 || statusCode === 410) {
          clearStreamWatchdogs();
          hls.destroy();
          if (hlsRef.current === hls) hlsRef.current = null;
          rotateToNextMirrorRef.current(streamUrl, 'expired');
          return;
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && netRetries < 1) {
          netRetries += 1;
          hls.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && netRetries < 1) {
          netRetries += 1;
          hls.recoverMediaError();
          return;
        }
        clearStreamWatchdogs();
        hls.destroy();
        if (hlsRef.current === hls) hlsRef.current = null;
        rotateToNextMirrorRef.current(streamUrl, 'hls');
      });

      return () => {
        clearStreamWatchdogs();
        hls.destroy();
        if (hlsRef.current === hls) hlsRef.current = null;
      };
    }

    // Native MP4 / WebM / Safari HLS
    vid.src = streamUrl;
    vid.load();
    return () => {
      clearStreamWatchdogs();
      vid.removeAttribute('src');
    };
  }, [
    activeDirectUrl,
    activeMirrorId,
    serverGroup,
    serverIdx,
    activeHtml5Preset.modeKey,
    originalLanguage,
    clearStreamWatchdogs,
    hasUntriedMirrorFor,
    runWithRemoteSyncGuard,
    safePlayVideo,
  ]);

  // Apply remote Watch2Together state onto local state + <video>
  const applyRemoteRoomState = useCallback(
    (remote: {
      isPlaying: boolean;
      positionSeconds: number;
      durationSeconds: number;
      playbackUpdatedAtMs: number;
      syncSeq?: number;
      serverGroup: ServerGroup;
      serverIdx: number;
      serverUrl: string;
      subtitleUrl?: string;
      season: number;
      episode: number;
      actorName?: string;
    }) => {
      const incomingSeq = Number(remote.syncSeq || 0);
      const incomingTs = Number(remote.playbackUpdatedAtMs || 0);
      if (
        incomingSeq > 0 &&
        incomingSeq < lastAppliedSyncRef.current.seq &&
        incomingTs <= lastAppliedSyncRef.current.updatedAtMs
      ) {
        return;
      }
      lastAppliedSyncRef.current = {
        seq: Math.max(lastAppliedSyncRef.current.seq, incomingSeq),
        updatedAtMs: Math.max(lastAppliedSyncRef.current.updatedAtMs, incomingTs),
      };
      if (incomingSeq > syncSeqRef.current) {
        syncSeqRef.current = incomingSeq;
      }

      const elapsed = remote.isPlaying
        ? Math.max(0, (Date.now() - (remote.playbackUpdatedAtMs || Date.now())) / 1000)
        : 0;
      const targetSec = Math.max(
        0,
        Math.min(
          remote.durationSeconds > 0 ? remote.durationSeconds : 86400,
          remote.positionSeconds + elapsed
        )
      );

      latestSyncStateRef.current = {
        isPlaying: remote.isPlaying,
        positionSeconds: remote.positionSeconds,
        durationSeconds: remote.durationSeconds,
        playbackUpdatedAtMs: remote.playbackUpdatedAtMs,
      };

      setServerGroup(remote.serverGroup);
      setServerIdx(remote.serverIdx);
      if (remote.serverGroup === 'direct') {
        const cleanUrl = sanitizeDirectStreamUrl(remote.serverUrl || '');
        const cleanSub = sanitizeHttpUrl(remote.subtitleUrl || '');
        setActiveDirectUrl(cleanUrl);
        setActiveSubtitleUrl(cleanSub);
        if (cleanUrl) {
          setDirectUrlInput(cleanUrl);
          setAutoFallbackNotice('');
          const matchedMirror = availableMirrorsRef.current.find(
            (m) => sanitizeDirectStreamUrl(m.videoUrl) === cleanUrl
          );
          if (matchedMirror) setActiveMirrorId(matchedMirror.id);
        }
        setSubtitleUrlInput(cleanSub);
      } else {
        // Switching away from HTML5 direct to Embed -> ensure <video> is unmounted cleanly
        setActiveDirectUrl('');
      }
      setTemporada(remote.season);
      setEpisodio(remote.episode);
      setIsPlaying(remote.isPlaying);
      setPositionSeconds(remote.positionSeconds);
      setDurationSeconds(remote.durationSeconds);
      setPlaybackUpdatedAtMs(remote.playbackUpdatedAtMs);
      setDisplayClockSec(targetSec);
      if (remote.actorName) setLastSyncActor(remote.actorName);

      const videoEl = videoRef.current;
      const safeRemoteStream = sanitizeDirectStreamUrl(remote.serverUrl || '');
      if (videoEl && remote.serverGroup === 'direct' && safeRemoteStream) {
        runWithRemoteSyncGuard(() => {
          if (Math.abs(videoEl.currentTime - targetSec) > 0.65) {
            videoEl.currentTime = targetSec;
          }
          if (remote.isPlaying && videoEl.paused) {
            safePlayVideo(videoEl);
          } else if (!remote.isPlaying && !videoEl.paused) {
            videoEl.pause();
          }
        });
      }
    },
    [runWithRemoteSyncGuard, safePlayVideo]
  );

  // Subscribe to Firestore Watch2Together room, participants & chat
  useEffect(() => {
    if (!roomId || !user || !user.emailVerified) return;
    setRoomNotFound(false);
    setRoomFull(false);

    const unsubRoom = subscribeWatchRoom(roomId, (room) => {
      if (!room) {
        setRoomNotFound(true);
        return;
      }
      setRoomNotFound(false);
      setRoomDoc(room);
      setTipo(room.mediaType);
      setTmdbId(room.tmdbId);
      setTitulo(room.title);
      if (room.imdbId) setImdbId(room.imdbId);

      // Ignore stale self-echo while a newer local broadcast is in flight
      if (
        room.lastUpdatedByUid === user.uid &&
        (room.syncSeq || 0) < syncSeqRef.current
      ) {
        return;
      }

      applyRemoteRoomState({
        isPlaying: room.isPlaying,
        positionSeconds: room.positionSeconds,
        durationSeconds: room.durationSeconds,
        playbackUpdatedAtMs: room.playbackUpdatedAtMs,
        syncSeq: room.syncSeq,
        serverGroup: room.serverGroup,
        serverIdx: room.serverIdx,
        serverUrl: room.serverUrl,
        subtitleUrl: room.subtitleUrl || '',
        season: room.season,
        episode: room.episode,
        actorName: room.lastUpdatedByName,
      });
    });

    const unsubPart = subscribeWatchParticipants(roomId, (list) => {
      setParticipants(list);
    });

    const unsubMsgs = subscribeWatchRoomMessages(roomId, (msgs) => {
      setRoomMessages(msgs);
    });

    return () => {
      unsubRoom();
      unsubPart();
      unsubMsgs();
    };
  }, [roomId, user, applyRemoteRoomState]);

  // Auto-scroll Watch2Together chat
  useEffect(() => {
    roomChatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [roomMessages.length]);

  // PeerJS initialization + 10-participant cap + presence heartbeat
  useEffect(() => {
    if (!roomId || !user || !user.emailVerified) return;

    const safePeerId = `bymonta_${roomId}_${user.uid}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    const peer = new Peer(safePeerId);
    peerRef.current = peer;
    let active = true;

    const registerPresence = (pid: string, mic: boolean) =>
      upsertWatchParticipant(roomId, {
        uid: user.uid,
        username: profile?.username || 'usuario',
        displayName: profile?.displayName || user.displayName || 'Usuario',
        photoUrl: profile?.photoUrl || user.photoURL || '',
        peerId: pid,
        micActive: mic,
      });

    // Register presence immediately on join
    registerPresence(safePeerId, false).catch((err) => {
      if (active && err instanceof Error && err.message === 'room-full') {
        setRoomFull(true);
        onNotify('Esta sala Watch2Together ya alcanzó el máximo de 10 personas.', 'warning');
      }
    });

    peer.on('open', (id) => {
      if (!active) return;
      setPeerId(id);
      registerPresence(id, false).catch((err) => {
        if (active && err instanceof Error && err.message === 'room-full') {
          setRoomFull(true);
        }
      });
    });

    peer.on('connection', (conn) => {
      peerConnsRef.current.set(conn.peer, conn);
      conn.on('data', (raw) => {
        const data = raw as PeerSyncPayload;
        if (data && data.kind === 'sync') {
          applyRemoteRoomState(data);
        }
      });
      conn.on('close', () => {
        peerConnsRef.current.delete(conn.peer);
      });
    });

    peer.on('call', (call) => {
      call.answer(localStreamRef.current || undefined);
      call.on('stream', (remoteStream) => {
        let audioEl = remoteAudioRefs.current.get(call.peer);
        if (!audioEl) {
          audioEl = document.createElement('audio');
          audioEl.autoplay = true;
          remoteAudioRefs.current.set(call.peer, audioEl);
        }
        audioEl.srcObject = remoteStream;
      });
      audioCallsRef.current.set(call.peer, call);
    });

    // Heartbeat every 20s so stale slots free up for up to 10 active participants
    const heartbeat = window.setInterval(() => {
      registerPresence(peer.id || safePeerId, Boolean(localStreamRef.current)).catch(() => {});
    }, 20000);

    const onBeforeUnload = () => {
      leaveWatchParticipant(roomId, user.uid);
    };
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      active = false;
      window.clearInterval(heartbeat);
      window.removeEventListener('beforeunload', onBeforeUnload);
      leaveWatchParticipant(roomId, user.uid);
      peerConnsRef.current.forEach((c) => c.close());
      peerConnsRef.current.clear();
      audioCallsRef.current.forEach((c) => c.close());
      audioCallsRef.current.clear();
      remoteAudioRefs.current.forEach((a) => {
        a.srcObject = null;
      });
      remoteAudioRefs.current.clear();
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
      }
      peer.destroy();
      peerRef.current = null;
    };
  }, [roomId, user?.uid]);

  // Connect PeerJS data channels to up to 10 room participants
  useEffect(() => {
    const peer = peerRef.current;
    if (!peer || !peerId || roomFull) return;
    for (const p of participants) {
      if (!p.peerId || p.peerId === peerId || peerConnsRef.current.has(p.peerId)) continue;
      const conn = peer.connect(p.peerId);
      conn.on('open', () => {
        peerConnsRef.current.set(p.peerId, conn);
      });
      conn.on('data', (raw) => {
        const data = raw as PeerSyncPayload;
        if (data && data.kind === 'sync') {
          applyRemoteRoomState(data);
        }
      });
      conn.on('close', () => {
        peerConnsRef.current.delete(p.peerId);
      });
    }
  }, [participants, peerId, roomFull, applyRemoteRoomState]);

  // Live synced clock + periodic HTML5 drift correction every 2s
  useEffect(() => {
    if (!isOpen) return;
    const interval = window.setInterval(() => {
      const vid = videoRef.current;
      if (serverGroup === 'direct' && vid && activeDirectUrl) {
        setDisplayClockSec(vid.currentTime || 0);

        if (isWatchRoom && !isGuardActive()) {
          const refState = latestSyncStateRef.current;
          const expected = Math.max(
            0,
            refState.positionSeconds +
              (refState.isPlaying
                ? Math.max(0, (Date.now() - (refState.playbackUpdatedAtMs || Date.now())) / 1000)
                : 0)
          );
          const drift = Math.abs((vid.currentTime || 0) - expected);
          const maxAllowedDrift = refState.isPlaying ? 0.65 : 0.35;
          if (drift > maxAllowedDrift && vid.readyState >= 1) {
            runWithRemoteSyncGuard(() => {
              vid.currentTime = expected;
            });
          }
          if (refState.isPlaying && vid.paused && vid.readyState >= 2) {
            runWithRemoteSyncGuard(() => safePlayVideo(vid));
          } else if (!refState.isPlaying && !vid.paused) {
            runWithRemoteSyncGuard(() => vid.pause());
          }
        }
        return;
      }

      if (isPlaying) {
        const elapsed = (Date.now() - playbackUpdatedAtMs) / 1000;
        const next = Math.max(0, positionSeconds + elapsed);
        setDisplayClockSec(durationSeconds > 0 ? Math.min(durationSeconds, next) : next);
      } else {
        setDisplayClockSec(positionSeconds);
      }
    }, 500);

    return () => window.clearInterval(interval);
  }, [
    isOpen,
    isPlaying,
    positionSeconds,
    playbackUpdatedAtMs,
    durationSeconds,
    serverGroup,
    activeDirectUrl,
    isWatchRoom,
    runWithRemoteSyncGuard,
    safePlayVideo,
  ]);

  // Listen to postMessage events from compatible embed players (e.g. VidLink)
  useEffect(() => {
    if (!isOpen) return;
    const onMessage = (event: MessageEvent) => {
      if (!event.data || typeof event.data !== 'object') return;
      const payload = event.data as {
        type?: string;
        data?: { currentTime?: number; duration?: number };
      };
      if (payload.type === 'PLAYER_EVENT' && payload.data) {
        const cur = Number(payload.data.currentTime || 0);
        const dur = Number(payload.data.duration || 0);
        if (dur > 0) setDurationSeconds(dur);
        if (cur >= 0) {
          setPositionSeconds(cur);
          setDisplayClockSec(cur);
          setPlaybackUpdatedAtMs(Date.now());
          persistHistory(cur, dur);
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [isOpen, tmdbId, tipo, temporada, episodio]);

  const persistHistory = (posSec: number, durSec: number) => {
    if (!tmdbId) return;
    const now = Date.now();
    if (now - lastHistorySaveRef.current < 3000) return;
    lastHistorySaveRef.current = now;
    onSaveHistory({
      id: tmdbId,
      media_type: tipo,
      title: titulo,
      poster_path: target?.itemMeta?.poster_path || roomDoc?.posterPath || '',
      backdrop_path: target?.itemMeta?.backdrop_path || '',
      vote_average: target?.itemMeta?.vote_average || 0,
      release_date: target?.itemMeta?.release_date || target?.itemMeta?.first_air_date || '',
      lastSeason: temporada,
      lastEpisode: episodio,
      positionSeconds: posSec,
      durationSeconds: durSec,
      serverId: serverGroup === 'direct' ? activeHtml5Preset.id : activeProvider?.id || 'direct',
    });
  };

  // Broadcast playback change to Watch2Together Firestore + PeerJS backup
  const broadcastRoomUpdate = async (patch: {
    isPlaying: boolean;
    positionSeconds: number;
    durationSeconds: number;
    serverGroup?: ServerGroup;
    serverIdx?: number;
    serverLabel?: string;
    serverUrl?: string;
    subtitleUrl?: string;
    season?: number;
    episode?: number;
  }) => {
    const nowMs = Date.now();
    syncSeqRef.current += 1;
    const nextSeq = syncSeqRef.current;

    const nextGroup = patch.serverGroup ?? serverGroup;
    const nextIdx = patch.serverIdx ?? serverIdx;
    const nextSeason = patch.season ?? temporada;
    const nextEp = patch.episode ?? episodio;
    const nextUrl =
      patch.serverUrl !== undefined
        ? patch.serverUrl
        : nextGroup === 'direct'
          ? activeDirectUrl
          : activeIframeUrl;
    const nextSub =
      patch.subtitleUrl !== undefined
        ? patch.subtitleUrl
        : nextGroup === 'direct'
          ? activeSubtitleUrl
          : '';
    const nextLabel = patch.serverLabel ?? activeServerLabel;
    const actorName = profile?.displayName || user?.displayName || 'Tú';

    lastAppliedSyncRef.current = { seq: nextSeq, updatedAtMs: nowMs };
    latestSyncStateRef.current = {
      isPlaying: patch.isPlaying,
      positionSeconds: patch.positionSeconds,
      durationSeconds: patch.durationSeconds,
      playbackUpdatedAtMs: nowMs,
    };

    setIsPlaying(patch.isPlaying);
    setPositionSeconds(patch.positionSeconds);
    setDurationSeconds(patch.durationSeconds);
    setPlaybackUpdatedAtMs(nowMs);
    setDisplayClockSec(patch.positionSeconds);
    setLastSyncActor(actorName);

    if (roomId && user && user.emailVerified && !roomFull) {
      const peerMsg: PeerSyncPayload = {
        kind: 'sync',
        isPlaying: patch.isPlaying,
        positionSeconds: patch.positionSeconds,
        durationSeconds: patch.durationSeconds,
        playbackUpdatedAtMs: nowMs,
        syncSeq: nextSeq,
        serverGroup: nextGroup,
        serverIdx: nextIdx,
        serverLabel: nextLabel,
        serverUrl: nextUrl,
        subtitleUrl: nextSub,
        season: nextSeason,
        episode: nextEp,
        actorName,
      };
      peerConnsRef.current.forEach((conn) => {
        if (conn.open) conn.send(peerMsg);
      });

      try {
        await updateWatchRoomState(roomId, user.uid, actorName, {
          isPlaying: patch.isPlaying,
          positionSeconds: patch.positionSeconds,
          durationSeconds: patch.durationSeconds,
          playbackUpdatedAtMs: nowMs,
          syncSeq: nextSeq,
          serverGroup: nextGroup,
          serverIdx: nextIdx,
          serverLabel: nextLabel,
          serverUrl: nextUrl,
          subtitleUrl: nextSub,
          season: nextSeason,
          episode: nextEp,
        });
      } catch (err) {
        onNotify(translateFirebaseError(err), 'warning');
      }
    }
  };

  const handleTogglePlayPause = useCallback(() => {
    const nextPlaying = !isPlaying;
    const cur =
      serverGroup === 'direct' && videoRef.current && activeDirectUrl
        ? videoRef.current.currentTime
        : displayClockSec;
    const dur =
      serverGroup === 'direct' && videoRef.current && activeDirectUrl
        ? videoRef.current.duration || durationSeconds
        : durationSeconds;

    if (serverGroup === 'direct' && videoRef.current && activeDirectUrl) {
      runWithRemoteSyncGuard(() => {
        if (!videoRef.current) return;
        if (nextPlaying) safePlayVideo(videoRef.current);
        else videoRef.current.pause();
      });
    }
    broadcastRoomUpdate({
      isPlaying: nextPlaying,
      positionSeconds: cur,
      durationSeconds: Number.isFinite(dur) ? dur : 0,
    });
    lastHistorySaveRef.current = 0;
    persistHistory(cur, Number.isFinite(dur) ? dur : 0);
  }, [isPlaying, serverGroup, activeDirectUrl, displayClockSec, durationSeconds, runWithRemoteSyncGuard, safePlayVideo]);

  const handleSeekAbsolute = useCallback(
    (targetSec: number) => {
      const dur =
        serverGroup === 'direct' && videoRef.current && activeDirectUrl
          ? videoRef.current.duration || durationSeconds
          : durationSeconds;
      const clamped = Math.max(0, dur > 0 ? Math.min(dur, targetSec) : targetSec);
      if (serverGroup === 'direct' && videoRef.current && activeDirectUrl) {
        runWithRemoteSyncGuard(() => {
          if (videoRef.current) videoRef.current.currentTime = clamped;
        });
      }
      broadcastRoomUpdate({
        isPlaying,
        positionSeconds: clamped,
        durationSeconds: Number.isFinite(dur) ? dur : 0,
      });
      lastHistorySaveRef.current = 0;
      persistHistory(clamped, Number.isFinite(dur) ? dur : 0);
    },
    [serverGroup, activeDirectUrl, durationSeconds, isPlaying, runWithRemoteSyncGuard]
  );

  const handleSeekDelta = useCallback(
    (deltaSec: number) => {
      const base =
        serverGroup === 'direct' && videoRef.current && activeDirectUrl
          ? videoRef.current.currentTime
          : displayClockSec;
      handleSeekAbsolute(base + deltaSec);
    },
    [serverGroup, activeDirectUrl, displayClockSec, handleSeekAbsolute]
  );

  // Hotkeys & PS4/TV Controller Player Actions
  useEffect(() => {
    if (!isOpen) return;
    const isSmartTv = isSmartTvUserAgent();
    const onKey = (e: KeyboardEvent) => {
      if (virtualKeyboard || selectPicker) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;

      const active = document.activeElement as HTMLElement | null;
      const tag = (active?.tagName || '').toLowerCase();
      const inputType = active instanceof HTMLInputElement ? active.type.toLowerCase() : '';
      if (tag === 'input' && inputType !== 'range') return;
      if (tag === 'textarea' || tag === 'select') return;

      const canArrowSeek =
        !isSmartTv || tag === 'video' || (tag === 'input' && inputType === 'range');

      // Spacebar toggles play/pause only when not activating a focused button/link
      if (e.key === ' ' && tag !== 'button' && tag !== 'a') {
        e.preventDefault();
        handleTogglePlayPause();
      } else if (canArrowSeek && e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSeekDelta(-5);
      } else if (canArrowSeek && e.key === 'ArrowRight') {
        e.preventDefault();
        handleSeekDelta(5);
      }
    };
    window.addEventListener('keydown', onKey);

    const onTvPlayerAction = (evt: Event) => {
      const detail = (evt as CustomEvent<TvPlayerActionDetail>).detail;
      if (!detail) return;
      if (detail.action === 'togglePlay') {
        handleTogglePlayPause();
      } else if (detail.action === 'seekDelta') {
        handleSeekDelta(detail.delta);
      } else if (detail.action === 'toggleFullscreen') {
        toggleStageFullscreen();
      } else if (detail.action === 'focusServers') {
        const container = serversSectionRef.current;
        if (container) {
          container.scrollIntoView({ behavior: 'smooth', block: 'center' });
          const firstBtn = container.querySelector<HTMLButtonElement>('button:not([disabled])');
          firstBtn?.focus({ preventScroll: true });
        }
      }
    };
    window.addEventListener(TV_PLAYER_ACTION_EVENT, onTvPlayerAction);

    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(TV_PLAYER_ACTION_EVENT, onTvPlayerAction);
    };
  }, [
    isOpen,
    virtualKeyboard,
    selectPicker,
    handleTogglePlayPause,
    handleSeekDelta,
    toggleStageFullscreen,
  ]);

  const applyBundleAudioSelection = useCallback(
    (
      bundle: MovieResolveResponse,
      desiredGroup: AudioDubGroup,
      opts?: {
        preserveClock?: boolean;
        syncToRoom?: boolean;
        enableSubsOverride?: boolean;
        preferredPresetIdx?: number;
      }
    ) => {
      resolvedBundleRef.current = bundle;
      setResolvedBundle(bundle);
      if (bundle.imdbId && !imdbId) setImdbId(bundle.imdbId);
      if (Array.isArray(bundle.spanishMirrors) && bundle.spanishMirrors.length > 0) {
        setSpanishMirrors((prev) => {
          const seen = new Set(bundle.spanishMirrors!.map((m) => m.embedUrl));
          const merged = [...bundle.spanishMirrors!];
          prev.forEach((m) => {
            if (!seen.has(m.embedUrl)) merged.push(m);
          });
          return merged.slice(0, 20);
        });
      }

      const mappedSubs: Html5SubtitleOption[] = (bundle.subtitles || []).map((s) => ({
        id: s.id,
        label: s.label,
        lang: s.lang,
        url: s.url,
        sourceName: s.sourceName,
        autoTranslated: s.autoTranslated,
      }));
      setAvailableSubtitles(mappedSubs);

      const allSpanishMirrors =
        Array.isArray(bundle.spanishMirrors) && bundle.spanishMirrors.length > 0
          ? bundle.spanishMirrors
          : spanishMirrors;

      let effectiveGroup: AudioDubGroup = desiredGroup;
      let matchingTracks = bundle.tracks.filter((t) => t.audio === effectiveGroup);
      let dialectNotice = '';

      // NEVER bounce Spanish (es-lat / es-cast) back to English Original!
      if (matchingTracks.length === 0 && (desiredGroup === 'es-lat' || desiredGroup === 'es-cast')) {
        const targetLangCode: 'LAT' | 'ESP' = desiredGroup === 'es-cast' ? 'ESP' : 'LAT';
        const exactMirror = allSpanishMirrors.find((m) => m.lang === targetLangCode);
        if (exactMirror) {
          const cleanMirrorUrl = sanitizeHttpUrl(exactMirror.embedUrl);
          if (cleanMirrorUrl) {
            setActiveAudioGroup(desiredGroup);
            setSubtitlesUserEnabled(false);
            setActiveDirectUrl('');
            setDirectUrlInput('');
            setAvailableMirrors([]);
            setActiveMirrorId('');
            setServerGroup('dub');
            setServerIdx(0);
            setActiveSpanishMirrorUrl(cleanMirrorUrl);
            setActiveSpanishMirrorLabel(exactMirror.label);
            const msg = `Sin stream HTML5 directo en ${desiredGroup === 'es-cast' ? 'Español Castellano' : 'Español Latino'} para este título; cargando servidor doblado (${exactMirror.label}).`;
            setAutoFallbackNotice(msg);
            onNotify(msg, 'success');
            if (opts?.syncToRoom !== false) {
              void broadcastRoomUpdate({
                isPlaying: true,
                positionSeconds: displayClockSecRef.current,
                durationSeconds,
                serverGroup: 'dub',
                serverIdx: 0,
                serverLabel: exactMirror.label,
                serverUrl: cleanMirrorUrl,
                subtitleUrl: '',
                season: temporada,
                episode: episodio,
              });
            }
            return true;
          }
        }

        // If Castellano requested and no ESP source exists anywhere, fall back to Español Latino HTML5 or LAT mirror (still Spanish, never English)
        if (desiredGroup === 'es-cast') {
          const latTracks = bundle.tracks.filter((t) => t.audio === 'es-lat');
          if (latTracks.length > 0) {
            effectiveGroup = 'es-lat';
            matchingTracks = latTracks;
            dialectNotice =
              'No hay doblaje Castellano disponible para este título; reproduciendo en Español Latino (HTML5).';
          } else {
            const anyLatMirror = allSpanishMirrors[0];
            const cleanLatUrl = anyLatMirror ? sanitizeHttpUrl(anyLatMirror.embedUrl) : '';
            if (anyLatMirror && cleanLatUrl) {
              setActiveAudioGroup('es-lat');
              setSubtitlesUserEnabled(false);
              setActiveDirectUrl('');
              setDirectUrlInput('');
              setAvailableMirrors([]);
              setActiveMirrorId('');
              setServerGroup('dub');
              setServerIdx(0);
              setActiveSpanishMirrorUrl(cleanLatUrl);
              setActiveSpanishMirrorLabel(anyLatMirror.label);
              const msg = `No hay Castellano disponible; cargando ${anyLatMirror.label}.`;
              setAutoFallbackNotice(msg);
              onNotify(msg, 'success');
              return true;
            }
          }
        }

        if (matchingTracks.length === 0) {
          setActiveAudioGroup(desiredGroup);
          setSubtitlesUserEnabled(false);
          setAvailableMirrors([]);
          setActiveMirrorId('');
          setActiveDirectUrl('');
          setDirectUrlInput('');
          setServerGroup('direct');
          setServerIdx(desiredGroup === 'es-cast' ? 3 : 2);
          setAutoFallbackNotice(
            `No se encontró doblaje directo en ${desiredGroup === 'es-cast' ? 'Castellano' : 'Español Latino'} para este título. Puedes probar "Abrir respaldo Embed".`
          );
          return false;
        }
      }

      if (matchingTracks.length === 0 && bundle.tracks.length > 0 && desiredGroup === 'orig') {
        effectiveGroup = bundle.tracks[0].audio;
        matchingTracks = bundle.tracks.filter((t) => t.audio === effectiveGroup);
      }

      const mappedMirrors: Html5MirrorOption[] = matchingTracks
        .map((t) => ({
          id: t.id,
          label: `${t.sourceName}${t.quality ? ` · ${t.quality}` : ''}`,
          videoUrl: sanitizeDirectStreamUrl(t.streamUrl),
          subtitleUrl: sanitizeHttpUrl(t.subtitleUrl || ''),
          sourceName: t.sourceName,
          lang: t.audio === 'orig' ? 'ORIG' : t.audio === 'es-cast' ? 'ESP' : 'LAT',
          qualityLabel: t.quality,
          latencyMs: t.latencyMs,
          directAccess: t.directAccess,
          cleanRaw: t.cleanRaw,
          audioGroup: t.audio,
          kind: t.kind,
        }))
        .filter((m) => Boolean(m.videoUrl));

      if (mappedMirrors.length === 0) {
        setAvailableMirrors([]);
        setActiveMirrorId('');
        setActiveDirectUrl('');
        setDirectUrlInput('');
        setServerGroup('direct');
        return false;
      }

      const primary = mappedMirrors[0];
      if (opts?.preserveClock) {
        const curSec =
          videoRef.current && Number.isFinite(videoRef.current.currentTime)
            ? videoRef.current.currentTime
            : displayClockSecRef.current;
        pendingResumeSecondsRef.current = Math.max(0, Math.floor(curSec));
        desiredResumeSecRef.current = Math.max(0, Math.floor(curSec));
      }

      const targetPresetIdx =
        typeof opts?.preferredPresetIdx === 'number'
          ? opts.preferredPresetIdx
          : effectiveGroup === 'es-cast'
            ? 3
            : effectiveGroup === 'es-lat'
              ? 2
              : 0;
      const preset = getHtml5PresetByIdx(targetPresetIdx);

      // Anti-double-subtitle rule: switching to Spanish dub disables external subs unless re-enabled manually.
      // Opening in Original audio stays clean until the user enables subtitles or opens a sub preset.
      let nextSubEnabled = subtitlesUserEnabled;
      if (typeof opts?.enableSubsOverride === 'boolean') {
        nextSubEnabled = opts.enableSubsOverride;
      } else if (effectiveGroup === 'es-lat' || effectiveGroup === 'es-cast') {
        nextSubEnabled = false;
      }
      setSubtitlesUserEnabled(nextSubEnabled);

      const defaultSub =
        mappedSubs.find((s) =>
          isArabicPresetMode(preset.modeKey) ? s.lang === 'ar' : s.lang === 'es'
        ) || mappedSubs[0];
      if (activeSubtitleId !== 'local-file') {
        setActiveSubtitleId(defaultSub?.id || '');
        setActiveSubtitleLang(defaultSub?.lang || 'es');
        const subUrl = defaultSub?.url || primary.subtitleUrl || '';
        setActiveSubtitleUrl(subUrl);
        setSubtitleUrlInput(subUrl);
      }

      setActiveAudioGroup(effectiveGroup);
      setServerGroup('direct');
      setServerIdx(preset.serverIdx);
      setEmbedSubLangOverride('');
      setActiveSpanishMirrorUrl('');
      setActiveSpanishMirrorLabel('');
      setAvailableMirrors(mappedMirrors);
      setActiveMirrorId(primary.id);
      setActiveDirectUrl(primary.videoUrl);
      setDirectUrlInput(primary.videoUrl);
      setAutoFallbackNotice(dialectNotice);
      if (dialectNotice) {
        onNotify(dialectNotice, 'default');
      }
      setPresetStreams((prev) => ({
        ...prev,
        [preset.serverIdx]: {
          videoUrl: primary.videoUrl,
          subtitleUrl: defaultSub?.url || '',
          subtitleLang: defaultSub?.lang || 'es',
          subtitleMirrors: mappedSubs,
          mirrors: mappedMirrors,
        },
      }));
      resumeAppliedRef.current = false;

      if (opts?.syncToRoom !== false) {
        const audioTag =
          effectiveGroup === 'es-cast'
            ? 'Español Castellano'
            : effectiveGroup === 'es-lat'
              ? 'Español Latino'
              : 'Audio Original';
        void broadcastRoomUpdate({
          isPlaying: true,
          positionSeconds: opts?.preserveClock
            ? Math.max(0, Math.floor(displayClockSecRef.current))
            : displayClockSec,
          durationSeconds,
          serverGroup: 'direct',
          serverIdx: preset.serverIdx,
          serverLabel: `BY_MONTA · ${audioTag}`,
          serverUrl: primary.videoUrl,
          subtitleUrl: nextSubEnabled ? defaultSub?.url || '' : '',
          season: temporada,
          episode: episodio,
        });
      }
      return true;
    },
    [
      imdbId,
      spanishMirrors,
      subtitlesUserEnabled,
      activeSubtitleId,
      displayClockSec,
      durationSeconds,
      temporada,
      episodio,
      onNotify,
    ]
  );

  // Unified fast extraction (/api/movie/resolve) with localStorage SWR cache & HTML5-first behavior
  const extractUnifiedStreams = useCallback(
    async (opts?: {
      fresh?: boolean;
      seasonOverride?: number;
      episodeOverride?: number;
      desiredAudio?: AudioDubGroup;
      enableSubsOverride?: boolean;
      preferredPresetIdx?: number;
    }) => {
      if (!tmdbId || !canPlay) return;
      const targetSeason = opts?.seasonOverride ?? temporada;
      const targetEp = opts?.episodeOverride ?? episodio;
      const desiredAudio = opts?.desiredAudio ?? activeAudioGroup;
      const reqId = ++extractReqSeqRef.current;

      setAutoFallbackNotice('');
      failedMirrorUrlsRef.current.clear();

      const cacheKey = buildMovieResolveCacheKey({
        tipo,
        tmdbId,
        season: targetSeason,
        episode: targetEp,
        origLang: originalLanguage,
      });

      let servedFromCache = false;
      if (!opts?.fresh) {
        const swr = readMovieResolveSwrCache(cacheKey);
        if (swr) {
          const applied = applyBundleAudioSelection(swr.data, desiredAudio, {
            preserveClock: Boolean(opts?.fresh),
            enableSubsOverride: opts?.enableSubsOverride,
            preferredPresetIdx: opts?.preferredPresetIdx,
          });
          if (applied) {
            servedFromCache = true;
            setResolvingWorkerPreset(false);
            if (!swr.isStale) return;
          }
        }
      }

      if (!servedFromCache) {
        setResolvingWorkerPreset(true);
      }

      try {
        const bundle = await resolveMovieBundle({
          tipo,
          tmdbId,
          season: targetSeason,
          episode: targetEp,
          imdbId,
          title: titulo,
          origLang: originalLanguage,
          fresh: opts?.fresh,
        });

        if (extractReqSeqRef.current !== reqId) return;

        if (bundle && bundle.status === 'ready' && bundle.tracks.length > 0) {
          if (servedFromCache && streamHealthyRef.current && !opts?.fresh) {
            // Silently refresh cached bundle metadata without interrupting active playback
            resolvedBundleRef.current = bundle;
            setResolvedBundle(bundle);
            return;
          }
          applyBundleAudioSelection(bundle, desiredAudio, {
            preserveClock: Boolean(opts?.fresh),
            enableSubsOverride: opts?.enableSubsOverride,
            preferredPresetIdx: opts?.preferredPresetIdx,
          });
          return;
        }

        if (!servedFromCache) {
          setAvailableMirrors([]);
          setActiveMirrorId('');
          setActiveDirectUrl('');
          setDirectUrlInput('');
          setServerGroup('direct');
          if (bundle?.subtitles && bundle.subtitles.length > 0) {
            setAvailableSubtitles(
              bundle.subtitles.map((s) => ({
                id: s.id,
                label: s.label,
                lang: s.lang,
                url: s.url,
                sourceName: s.sourceName,
                autoTranslated: s.autoTranslated,
              }))
            );
          }
          setAutoFallbackNotice(
            'No se encontró un stream MP4/HLS directo en este momento. Puedes reintentar o usar el botón manual "Abrir respaldo Embed".'
          );
        }
      } finally {
        if (extractReqSeqRef.current === reqId) {
          setResolvingWorkerPreset(false);
        }
      }
    },
    [
      tmdbId,
      canPlay,
      temporada,
      episodio,
      activeAudioGroup,
      tipo,
      originalLanguage,
      imdbId,
      titulo,
      applyBundleAudioSelection,
    ]
  );

  // Extract explicit legacy preset (#1-#6) keeping HTML5-first behavior (manual Embed fallback only)
  const extractHtml5Preset = useCallback(
    async (
      presetIdx: number,
      opts: { allowFallback: boolean; seasonOverride?: number; episodeOverride?: number }
    ) => {
      if (!tmdbId || !canPlay) return;
      const preset = getHtml5PresetByIdx(presetIdx);
      const targetSeason = opts.seasonOverride ?? temporada;
      const targetEp = opts.episodeOverride ?? episodio;
      const reqId = ++extractReqSeqRef.current;

      setResolvingWorkerPreset(true);
      setAutoFallbackNotice('');
      failedMirrorUrlsRef.current.clear();
      try {
        const workerRes = await resolveWorkerHtml5Source({
          tipo,
          tmdbId,
          season: targetSeason,
          episode: targetEp,
          imdbId,
          title: titulo,
          origLang: originalLanguage,
          mode: preset.modeKey,
        });

        if (extractReqSeqRef.current !== reqId) return;

        const subOptions = workerRes?.subtitleMirrors || [];
        const resolvedSubLang: 'ar' | 'es' =
          workerRes?.subtitleLang || (isArabicPresetMode(preset.modeKey) ? 'ar' : 'es');
        const nextSubUrl = subOptions[0]?.url || workerRes?.subtitleUrl || '';

        const cleanExtractedVideo = sanitizeDirectStreamUrl(workerRes?.videoUrl || '');
        if (workerRes && workerRes.status === 'ready' && cleanExtractedVideo) {
          const sanitizedMirrors = (workerRes.mirrors || [])
            .map((m) => ({ ...m, videoUrl: sanitizeDirectStreamUrl(m.videoUrl) }))
            .filter((m) => Boolean(m.videoUrl));
          const finalMirrors: Html5MirrorOption[] =
            sanitizedMirrors.length > 0
              ? sanitizedMirrors
              : [
                  {
                    id: `${preset.modeKey}-primary`,
                    label: workerRes.sourceName || preset.shortLabel,
                    videoUrl: cleanExtractedVideo,
                    subtitleUrl: nextSubUrl,
                    sourceName: workerRes.sourceName || 'Extractor HTML5',
                    lang: isDubPreset(preset.modeKey) ? 'ES' : resolvedSubLang.toUpperCase(),
                  },
                ];
          const primaryMirror = finalMirrors[0];
          const nextAudioGroup: AudioDubGroup =
            preset.modeKey === 'dub-es-alt'
              ? 'es-cast'
              : isDubPreset(preset.modeKey)
                ? 'es-lat'
                : 'orig';

          setActiveAudioGroup(nextAudioGroup);
          setSubtitlesUserEnabled(preset.subtitleEnabled);
          setServerGroup('direct');
          setServerIdx(preset.serverIdx);
          setEmbedSubLangOverride('');
          setAvailableMirrors(finalMirrors);
          setActiveMirrorId(primaryMirror.id);
          setAvailableSubtitles(subOptions);
          if (activeSubtitleId !== 'local-file') {
            setActiveSubtitleId(subOptions[0]?.id || '');
            setActiveSubtitleLang(resolvedSubLang);
            setActiveSubtitleUrl(nextSubUrl);
            setSubtitleUrlInput(nextSubUrl);
          }
          setActiveDirectUrl(cleanExtractedVideo);
          setDirectUrlInput(cleanExtractedVideo);
          setPresetStreams((prev) => ({
            ...prev,
            [preset.serverIdx]: {
              videoUrl: cleanExtractedVideo,
              subtitleUrl: nextSubUrl,
              subtitleLang: resolvedSubLang,
              subtitleMirrors: subOptions,
              mirrors: finalMirrors,
            },
          }));
          if (workerRes.subtitleFallbackUsed && isArabicPresetMode(preset.modeKey)) {
            setAutoFallbackNotice(
              'No había subtítulos en árabe para este título; se cargó Español como respaldo.'
            );
          }
          resumeAppliedRef.current = false;

          broadcastRoomUpdate({
            isPlaying: true,
            positionSeconds: displayClockSec,
            durationSeconds,
            serverGroup: 'direct',
            serverIdx: preset.serverIdx,
            serverLabel: preset.nombre,
            serverUrl: cleanExtractedVideo,
            subtitleUrl: preset.subtitleEnabled ? nextSubUrl : '',
            season: targetSeason,
            episode: targetEp,
          });
          return;
        }

        setAvailableMirrors([]);
        setActiveMirrorId('');
        setAvailableSubtitles(subOptions);
        if (activeSubtitleId !== 'local-file') {
          setActiveSubtitleId(subOptions[0]?.id || '');
          setActiveSubtitleLang(resolvedSubLang);
          if (nextSubUrl) {
            setActiveSubtitleUrl(nextSubUrl);
            setSubtitleUrlInput(nextSubUrl);
          }
        }
        setActiveDirectUrl('');
        setDirectUrlInput('');
        setServerGroup('direct');
        setServerIdx(preset.serverIdx);
        setAutoFallbackNotice(
          'Sin stream HTML5 directo disponible en este momento. Pulsa Reintentar o usa "Abrir respaldo Embed".'
        );
      } finally {
        if (extractReqSeqRef.current === reqId) {
          setResolvingWorkerPreset(false);
        }
      }
    },
    [
      tmdbId,
      tipo,
      temporada,
      episodio,
      imdbId,
      displayClockSec,
      durationSeconds,
      titulo,
      originalLanguage,
      canPlay,
      activeSubtitleId,
    ]
  );

  // Seamless audio switch (Original <-> Español Latino <-> Castellano) without losing playback second
  const switchAudioTrack = useCallback(
    async (audioGroup: AudioDubGroup) => {
      if (!canPlay) {
        onOpenPremium();
        return;
      }
      setAudioMenuOpen(false);
      const curSec = Math.max(
        0,
        Math.floor(
          videoRef.current && Number.isFinite(videoRef.current.currentTime)
            ? videoRef.current.currentTime
            : displayClockSecRef.current
        )
      );
      pendingResumeSecondsRef.current = curSec;
      desiredResumeSecRef.current = curSec;
      failedMirrorUrlsRef.current.clear();

      if (audioGroup === 'es-lat' || audioGroup === 'es-cast') {
        setSubtitlesUserEnabled(false);
      }

      const bundle = resolvedBundleRef.current;
      if (bundle) {
        const hasExactHtml5 = bundle.tracks.some((t) => t.audio === audioGroup);
        const targetMirrorLang: 'LAT' | 'ESP' = audioGroup === 'es-cast' ? 'ESP' : 'LAT';
        const knownMirrors =
          Array.isArray(bundle.spanishMirrors) && bundle.spanishMirrors.length > 0
            ? bundle.spanishMirrors
            : spanishMirrors;
        const hasAnySpanishOption =
          hasExactHtml5 ||
          knownMirrors.some((m) => m.lang === targetMirrorLang) ||
          (audioGroup === 'es-cast' &&
            (bundle.tracks.some((t) => t.audio === 'es-lat') || knownMirrors.length > 0));

        if (hasExactHtml5 || hasAnySpanishOption) {
          applyBundleAudioSelection(bundle, audioGroup, {
            preserveClock: true,
            syncToRoom: true,
          });
          return;
        }
      }

      await extractUnifiedStreams({
        desiredAudio: audioGroup,
        fresh: Boolean(bundle && bundle.tracks.length > 0),
      });
    },
    [canPlay, onOpenPremium, spanishMirrors, applyBundleAudioSelection, extractUnifiedStreams]
  );

  // Keep refs synchronized for HLS / <video> error rotation without re-mounting HLS
  useEffect(() => {
    availableMirrorsRef.current = availableMirrors;
  }, [availableMirrors]);

  useEffect(() => {
    activeSubtitleUrlRef.current = activeSubtitleUrl;
  }, [activeSubtitleUrl]);

  useEffect(() => {
    displayClockSecRef.current = displayClockSec;
  }, [displayClockSec]);

  rotateToNextMirrorRef.current = (
    failedUrl: string,
    reason: 'hls' | 'video' | 'slow' | 'expired'
  ) => {
    clearStreamWatchdogs();
    const curSec = Math.max(
      0,
      Math.floor(
        videoRef.current && Number.isFinite(videoRef.current.currentTime)
          ? videoRef.current.currentTime
          : displayClockSecRef.current
      )
    );

    if (reason === 'expired' && !cdnRefreshAttemptedRef.current) {
      cdnRefreshAttemptedRef.current = true;
      pendingResumeSecondsRef.current = curSec;
      desiredResumeSecRef.current = curSec;
      void extractUnifiedStreams({ fresh: true, desiredAudio: activeAudioGroup });
      return;
    }

    const normalizedFail = sanitizeDirectStreamUrl(failedUrl);
    if (normalizedFail) {
      failedMirrorUrlsRef.current.add(normalizedFail);
    }
    const nextMirror = availableMirrorsRef.current.find((m) => {
      const clean = sanitizeDirectStreamUrl(m.videoUrl);
      return clean && !failedMirrorUrlsRef.current.has(clean);
    });
    if (nextMirror) {
      const nextUrl = sanitizeDirectStreamUrl(nextMirror.videoUrl);
      const nextSub = subtitlesUserEnabled
        ? sanitizeHttpUrl(nextMirror.subtitleUrl || activeSubtitleUrlRef.current)
        : '';
      pendingResumeSecondsRef.current = curSec;
      desiredResumeSecRef.current = curSec;
      setActiveMirrorId(nextMirror.id);
      setActiveDirectUrl(nextUrl);
      setDirectUrlInput(nextUrl);
      if (nextSub && activeSubtitleId !== 'local-file') {
        setActiveSubtitleUrl(nextSub);
        setSubtitleUrlInput(nextSub);
      }
      setAutoFallbackNotice(
        reason === 'slow'
          ? `El espejo anterior tardó demasiado en cargar; cambiando automáticamente a ${nextMirror.label}.`
          : `El espejo anterior no respondió; cambiando automáticamente a ${nextMirror.label}.`
      );
      resumeAppliedRef.current = false;
      void broadcastRoomUpdate({
        isPlaying: true,
        positionSeconds: curSec,
        durationSeconds: latestSyncStateRef.current.durationSeconds,
        serverGroup: 'direct',
        serverIdx: activeHtml5Preset.serverIdx,
        serverLabel: activeHtml5Preset.nombre,
        serverUrl: nextUrl,
        subtitleUrl: nextSub,
      });
      return;
    }

    setActiveDirectUrl('');
    setDirectUrlInput('');
    setServerGroup('direct');
    setServerIdx(activeHtml5Preset.serverIdx);
    setAutoFallbackNotice(
      reason === 'hls'
        ? 'El stream HTML5 no respondió (H.264/HLS). Pulsa Reintentar o "Abrir respaldo Embed".'
        : 'Los espejos HTML5 directos no pudieron reproducir este título. Pulsa Reintentar o "Abrir respaldo Embed".'
    );
  };

  // Automatically resolve unified streams when opening HTML5 player without an active stream URL
  useEffect(() => {
    if (!isOpen || !tmdbId || roomFull || roomNotFound || !canPlay) return;
    if (serverGroup !== 'direct' || activeDirectUrl) return;
    if (isWatchRoom && !roomDoc) return;
    if (!imdbId && imdbLoading) return;

    const pref = target?.preferredServerId || 'html5-orig';
    const isPresetMode = !isWatchRoom && pref !== 'html5-orig' && pref.startsWith('html5-');
    const reqKey = `${tmdbId}_${tipo}_${temporada}_${episodio}_${serverIdx}_${pref}_${imdbId}_${roomId || 'solo'}`;
    if (autoExtractKeyRef.current === reqKey) return;
    autoExtractKeyRef.current = reqKey;

    if (isPresetMode) {
      void extractHtml5Preset(serverIdx, { allowFallback: false });
    } else {
      void extractUnifiedStreams({ desiredAudio: activeAudioGroup });
    }
  }, [
    isOpen,
    canPlay,
    tmdbId,
    tipo,
    temporada,
    episodio,
    serverGroup,
    serverIdx,
    activeDirectUrl,
    imdbId,
    imdbLoading,
    roomFull,
    roomNotFound,
    isWatchRoom,
    roomDoc,
    roomId,
    target?.preferredServerId,
    activeAudioGroup,
    extractHtml5Preset,
    extractUnifiedStreams,
  ]);

  // Select one of the 6 HTML5 servers (Sub ES / Sub AR / 3x Dub ES / Árabe Pro)
  const handleSwitchEpisode = async (nextEpNum: number, seasonOverride?: number) => {
    const targetSeason = seasonOverride ?? temporada;
    const epCount = episodes.length || 999;
    const clampedEp = seasonOverride
      ? Math.max(1, nextEpNum)
      : Math.max(1, Math.min(epCount, nextEpNum));

    setEpisodio(clampedEp);
    setJumpEpisodeInput('');
    setSpanishMirrors([]);
    setActiveSpanishMirrorUrl('');
    setActiveSpanishMirrorLabel('');
    onEpisodeUrlChange?.(targetSeason, clampedEp);
    if (serverGroup === 'direct') {
      setPresetStreams({});
      setResolvedBundle(null);
      resolvedBundleRef.current = null;
      setAvailableMirrors([]);
      setActiveMirrorId('');
      failedMirrorUrlsRef.current.clear();
      setActiveDirectUrl('');
      autoExtractKeyRef.current = '';
      void extractUnifiedStreams({
        desiredAudio: activeAudioGroup,
        seasonOverride: targetSeason,
        episodeOverride: clampedEp,
      });
    } else {
      broadcastRoomUpdate({
        isPlaying,
        positionSeconds: 0,
        durationSeconds: 0,
        season: targetSeason,
        episode: clampedEp,
      });
    }
  };

  const handleSwitchSeason = async (nextSeason: number) => {
    setTemporada(nextSeason);
    setEpisodio(1);
    setJumpEpisodeInput('');
    if (tmdbId && apiKey) {
      tmdbFetch<{ episodes?: EpisodeSummary[] }>(
        `/tv/${tmdbId}/season/${nextSeason}`,
        {},
        apiKey,
        language
      )
        .then((data) => {
          if (Array.isArray(data.episodes)) {
            setEpisodes(data.episodes);
          }
        })
        .catch(() => {});
    }
    await handleSwitchEpisode(1, nextSeason);
  };

  const handleDisableSubtitles = () => {
    setSubtitlesUserEnabled(false);
    setParsedSubCues([]);
    setLocalSubLabel('');
    if (activeSubtitleId === 'local-file') {
      setActiveSubtitleId('');
    }
    broadcastRoomUpdate({
      isPlaying,
      positionSeconds: displayClockSecRef.current,
      durationSeconds,
      subtitleUrl: '',
    });
  };

  const handleSelectHtml5Subtitle = (sub: Html5SubtitleOption) => {
    const cleanSub = sanitizeHttpUrl(sub.url);
    if (!cleanSub) return;
    setLocalSubLabel('');
    setSubtitlesUserEnabled(true);
    setActiveSubtitleId(sub.id);
    setActiveSubtitleLang(sub.lang);
    setActiveSubtitleUrl(cleanSub);
    setSubtitleUrlInput(cleanSub);
    broadcastRoomUpdate({
      isPlaying,
      positionSeconds: displayClockSecRef.current,
      durationSeconds,
      subtitleUrl: cleanSub,
    });
  };

  const handleLocalSubtitleUpload = async (file: File | null | undefined) => {
    if (!file) return;
    try {
      const raw = await file.text();
      const vttText = /^WEBVTT/i.test(raw.trim()) ? raw : convertSrtToVtt(raw);
      const cues = parseWebVttCuesClient(vttText);
      if (cues.length === 0) {
        onNotify('El archivo de subtítulos no contiene líneas válidas (.srt o .vtt).', 'warning');
        return;
      }
      setActiveSubtitleId('local-file');
      setActiveSubtitleUrl('');
      setLocalSubLabel(file.name);
      setParsedSubCues(cues);
      setSubtitlesUserEnabled(true);
      onNotify(`Subtítulos cargados: ${file.name}`, 'success');
    } catch {
      onNotify('No se pudo leer el archivo de subtítulos.', 'warning');
    }
  };

  const handleSelectHtml5Mirror = (mirror: Html5MirrorOption) => {
    const nextUrl = sanitizeDirectStreamUrl(mirror.videoUrl);
    if (!nextUrl) return;
    clearStreamWatchdogs();
    failedMirrorUrlsRef.current.delete(nextUrl);
    const curSec = Math.max(0, Math.floor(displayClockSecRef.current));
    pendingResumeSecondsRef.current = curSec;
    desiredResumeSecRef.current = curSec;
    const preset = activeHtml5Preset;
    const nextSub = subtitlesUserEnabled
      ? sanitizeHttpUrl(mirror.subtitleUrl || activeSubtitleUrl)
      : '';
    setServerGroup('direct');
    setActiveMirrorId(mirror.id);
    setActiveSpanishMirrorUrl('');
    setActiveSpanishMirrorLabel('');
    setActiveDirectUrl(nextUrl);
    setDirectUrlInput(nextUrl);
    if (nextSub && activeSubtitleId !== 'local-file') {
      setActiveSubtitleUrl(nextSub);
      setSubtitleUrlInput(nextSub);
    }
    setAutoFallbackNotice('');
    setPresetStreams((prev) => ({
      ...prev,
      [preset.serverIdx]: {
        videoUrl: nextUrl,
        subtitleUrl: nextSub,
        mirrors: availableMirrors,
      },
    }));
    resumeAppliedRef.current = false;
    void broadcastRoomUpdate({
      isPlaying: true,
      positionSeconds: curSec,
      durationSeconds,
      serverGroup: 'direct',
      serverIdx: preset.serverIdx,
      serverLabel: preset.nombre,
      serverUrl: nextUrl,
      subtitleUrl: nextSub,
    });
  };

  const handleSelectEmbedServer = (provId: string) => {
    extractReqSeqRef.current += 1;
    setResolvingWorkerPreset(false);
    const loc = getProviderLocation(provId);
    const nextUrl = resolveProviderUrl(loc.provider, tipo, tmdbId, temporada, episodio, imdbId);
    setAutoFallbackNotice('');
    setEmbedSubLangOverride('');
    setActiveSpanishMirrorUrl('');
    setActiveSpanishMirrorLabel('');
    setActiveDirectUrl('');
    setServerGroup(loc.serverGroup);
    setServerIdx(loc.serverIdx);
    broadcastRoomUpdate({
      isPlaying,
      positionSeconds: displayClockSec,
      durationSeconds,
      serverGroup: loc.serverGroup,
      serverIdx: loc.serverIdx,
      serverLabel: loc.provider.nombre,
      serverUrl: nextUrl,
      subtitleUrl: '',
    });
  };

  const handleSelectSpanishMirror = (mirror: SpanishMirrorOption) => {
    const clean = sanitizeHttpUrl(mirror.embedUrl);
    if (!clean) return;
    extractReqSeqRef.current += 1;
    setResolvingWorkerPreset(false);
    setAutoFallbackNotice('');
    setEmbedSubLangOverride('');
    setActiveDirectUrl('');
    setServerGroup('dub');
    setServerIdx(0);
    setActiveSpanishMirrorUrl(clean);
    setActiveSpanishMirrorLabel(mirror.label);
    broadcastRoomUpdate({
      isPlaying,
      positionSeconds: displayClockSec,
      durationSeconds,
      serverGroup: 'dub',
      serverIdx: 0,
      serverLabel: mirror.label,
      serverUrl: clean,
      subtitleUrl: '',
    });
  };

  const handleLoadDirectVideo = (e: FormEvent) => {
    e.preventDefault();
    const safeVideo = sanitizeDirectStreamUrl(directUrlInput);
    const safeSub = sanitizeHttpUrl(subtitleUrlInput);
    if (!safeVideo) {
      onNotify(
        'Pega una URL directa de vídeo válida (.mp4, .m3u8 o .webm), no el enlace de la sala.',
        'warning'
      );
      return;
    }
    extractReqSeqRef.current += 1;
    const targetIdx = serverGroup === 'direct' ? serverIdx : 0;
    const preset = getHtml5PresetByIdx(targetIdx);

    setAutoFallbackNotice('');
    setResolvingWorkerPreset(false);
    setServerGroup('direct');
    setServerIdx(preset.serverIdx);
    setActiveDirectUrl(safeVideo);
    if (safeSub) {
      setLocalSubLabel('');
      setActiveSubtitleId('custom-url');
      setActiveSubtitleUrl(safeSub);
      setSubtitlesUserEnabled(true);
    }
    setPresetStreams((prev) => ({
      ...prev,
      [preset.serverIdx]: { videoUrl: safeVideo, subtitleUrl: safeSub },
    }));
    resumeAppliedRef.current = false;

    broadcastRoomUpdate({
      isPlaying: true,
      positionSeconds: displayClockSec > 0 ? displayClockSec : 0,
      durationSeconds,
      serverGroup: 'direct',
      serverIdx: preset.serverIdx,
      serverLabel: preset.nombre,
      serverUrl: safeVideo,
      subtitleUrl: safeSub,
    });
  };

  const handleManualResync = () => {
    if (roomDoc) {
      applyRemoteRoomState({
        isPlaying: roomDoc.isPlaying,
        positionSeconds: roomDoc.positionSeconds,
        durationSeconds: roomDoc.durationSeconds,
        playbackUpdatedAtMs: roomDoc.playbackUpdatedAtMs,
        syncSeq: (roomDoc.syncSeq || 0) + 1,
        serverGroup: roomDoc.serverGroup,
        serverIdx: roomDoc.serverIdx,
        serverUrl: roomDoc.serverUrl,
        subtitleUrl: roomDoc.subtitleUrl || '',
        season: roomDoc.season,
        episode: roomDoc.episode,
        actorName: roomDoc.lastUpdatedByName,
      });
      onNotify('Reproductor resincronizado al segundo exacto de la sala.', 'success');
    }
  };

  const handleCopyRoomLink = async () => {
    if (!roomId) return;
    const link = `${window.location.origin}/watch/${roomId}`;
    try {
      await navigator.clipboard.writeText(link);
      onNotify('Enlace de sala Watch2Together copiado.', 'success');
    } catch {
      onNotify(`Comparte este enlace: /watch/${roomId}`, 'default');
    }
  };

  const handleCopyMediaLink = async () => {
    if (!tmdbId) return;
    const path = buildMediaSlugUrl(tipo, tmdbId, titulo, temporada, episodio);
    const link = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(link);
      onNotify('Enlace único copiado. Quien lo abra irá directo a este título.', 'success');
    } catch {
      onNotify(`Enlace: ${path}`, 'default');
    }
  };

  const handleToggleMic = async () => {
    if (!roomId || !user || roomFull) return;
    if (micActive) {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
      }
      audioCallsRef.current.forEach((c) => c.close());
      audioCallsRef.current.clear();
      setMicActive(false);
      upsertWatchParticipant(roomId, {
        uid: user.uid,
        username: profile?.username || 'usuario',
        displayName: profile?.displayName || user.displayName || 'Usuario',
        photoUrl: profile?.photoUrl || user.photoURL || '',
        peerId,
        micActive: false,
      }).catch(() => {});
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      localStreamRef.current = stream;
      setMicActive(true);
      if (peerRef.current) {
        participants.forEach((p) => {
          if (p.peerId && p.peerId !== peerId) {
            const call = peerRef.current?.call(p.peerId, stream);
            if (call) {
              call.on('stream', (remoteStream) => {
                let audioEl = remoteAudioRefs.current.get(call.peer);
                if (!audioEl) {
                  audioEl = document.createElement('audio');
                  audioEl.autoplay = true;
                  remoteAudioRefs.current.set(call.peer, audioEl);
                }
                audioEl.srcObject = remoteStream;
              });
              audioCallsRef.current.set(p.peerId, call);
            }
          }
        });
      }
      upsertWatchParticipant(roomId, {
        uid: user.uid,
        username: profile?.username || 'usuario',
        displayName: profile?.displayName || user.displayName || 'Usuario',
        photoUrl: profile?.photoUrl || user.photoURL || '',
        peerId,
        micActive: true,
      }).catch(() => {});
    } catch {
      onNotify('No se pudo acceder al micrófono. Revisa los permisos del navegador.', 'warning');
    }
  };

  const handleSendRoomChat = async (e: FormEvent) => {
    e.preventDefault();
    if (!roomId || !user || !roomChatText.trim() || roomFull) return;
    try {
      await sendWatchRoomMessage(roomId, {
        senderUid: user.uid,
        senderName: profile?.displayName || user.displayName || 'Usuario',
        senderPhoto: profile?.photoUrl || user.photoURL || '',
        text: roomChatText.trim(),
      });
      setRoomChatText('');
    } catch (err) {
      onNotify(translateFirebaseError(err), 'warning');
    }
  };

  if (!isOpen) return null;

  const dubProviders = PROVEEDORES.filter((p) => p.category === 'dub');
  const subProviders = PROVEEDORES.filter((p) => p.category === 'sub');
  const effectiveMaxDur =
    durationSeconds > 0 ? durationSeconds : Math.max(3600, displayClockSec + 60);
  const currentEpisodeObj =
    tipo === 'tv'
      ? episodes.find((ep) => ep.episode_number === episodio) || null
      : null;
  const sidebarItem: MediaItem = (sidebarDetail as MediaItem) ||
    target?.itemMeta || {
      id: tmdbId,
      media_type: tipo,
      title: titulo,
      poster_path: roomDoc?.posterPath || '',
    };
  const posterUrl = getPosterUrl(sidebarItem);
  const displayTitle = getTitle(sidebarItem) || titulo;
  const originalTitleText =
    sidebarDetail?.original_title || sidebarDetail?.original_name || '';
  const releaseYear = getYear(sidebarItem);
  const runtimeMinutes =
    sidebarDetail?.runtime ||
    (Array.isArray(sidebarDetail?.episode_run_time)
      ? sidebarDetail.episode_run_time[0]
      : undefined) ||
    currentEpisodeObj?.runtime ||
    0;
  const genresText = (sidebarDetail?.genres || [])
    .map((g) => g.name)
    .slice(0, 5)
    .join(' · ');
  const availableSeasons = (sidebarDetail?.seasons || [])
    .filter((s) => s.season_number >= 1)
    .sort((a, b) => a.season_number - b.season_number);
  const audioStatusLabel =
    activeAudioGroup === 'es-cast'
      ? 'Español Castellano'
      : activeAudioGroup === 'es-lat'
        ? 'Español Latino'
        : 'Original';
  const subtitleStatusLabel =
    subtitlesUserEnabled && activeSubtitleId
      ? activeSubtitleLang === 'ar'
        ? 'Árabe'
        : 'Español'
      : 'Desactivados';
  const remainingSec = durationSeconds > 0 ? Math.max(0, durationSeconds - displayClockSec) : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={titulo}
      className="fixed inset-0 z-[60] bg-[#090a0f] overflow-y-auto flex flex-col"
    >
      {/* Top Bar */}
      <div className="sticky top-0 z-20 bg-[#0b0b10]/95 backdrop-blur-xl border-b border-white/10 px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white text-xs sm:text-sm font-medium transition-colors shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Volver</span>
          </button>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-white truncate">{titulo}</h2>
            <p className="text-xs text-zinc-400 truncate font-mono-nums">
              {tipo === 'tv' ? `T${temporada} · E${episodio} · ` : ''}
              {activeServerLabel}
              {serverGroup === 'direct' ? ` · ${detectedQualityLabel}` : ''}
              {roomId ? ` · Sala ${roomId}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {lastSyncActor && isWatchRoom && (
            <span className="hidden md:inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 text-[11px] font-medium">
              <Sparkles className="w-3 h-3" />
              <span>Última acción: {lastSyncActor}</span>
            </span>
          )}
          <button
            type="button"
            onClick={toggleStageFullscreen}
            title="Pantalla completa (Triángulo △ en PS4)"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-semibold transition-colors whitespace-nowrap"
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">{isFullscreen ? 'Salir' : 'Pantalla'}</span>
          </button>
          {!roomId ? (
            <>
              <button
                type="button"
                onClick={handleCopyMediaLink}
                title="Copiar enlace exacto de esta película o episodio"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-semibold transition-colors whitespace-nowrap"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Copiar enlace</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!canPlay) {
                    onOpenPremium();
                    return;
                  }
                  onConvertToWatchRoom({
                    tipo,
                    id: tmdbId,
                    titulo,
                    imdbId,
                    posterPath: target?.itemMeta?.poster_path || '',
                    season: temporada,
                    episode: episodio,
                    serverGroup,
                    serverIdx,
                    serverLabel: activeServerLabel,
                    serverUrl: serverGroup === 'direct' ? activeDirectUrl : activeIframeUrl,
                    subtitleUrl: serverGroup === 'direct' ? activeSubtitleUrl : '',
                    positionSeconds: displayClockSec,
                    durationSeconds,
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#e50914] hover:bg-red-600 text-white text-xs font-semibold transition-colors whitespace-nowrap"
              >
                <Tv className="w-3.5 h-3.5" />
                <span>Ver juntos (máx. 10)</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleCopyRoomLink}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white hover:bg-zinc-200 text-black text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copiar enlace</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Content: Clean Anime-Style Two-Column Watch Layout */}
      <div
        ref={serversSectionRef}
        className="w-full max-w-[1440px] mx-auto px-3 sm:px-6 py-4 sm:py-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
      >
        {/* Left Column: Video Stage + Episode/Movie Action Bar + Episodes Grid */}
        <div className="lg:col-span-8 xl:col-span-9 flex flex-col gap-4">
          {/* Framed #player-shell Stage */}
          <div
            id="player-shell"
            ref={stageRef}
            onMouseMove={revealControlsTemporarily}
            onTouchStart={revealControlsTemporarily}
            className="relative w-full rounded-2xl border border-white/10 bg-black aspect-video min-h-[240px] max-h-[72vh] overflow-hidden select-none shadow-2xl"
          >
            <input
              ref={localSubFileInputRef}
              type="file"
              accept=".srt,.vtt,text/vtt,application/x-subrip"
              className="hidden"
              onChange={(e) => {
                void handleLocalSubtitleUpload(e.target.files?.[0]);
                e.currentTarget.value = '';
              }}
            />

            {!canPlay ? (
              <div className="relative w-full h-full grid grid-cols-1 md:grid-cols-12 overflow-hidden bg-[#0b0d13]">
                {/* Left: Blurred Backdrop + Padlock Overlay */}
                <div className="relative md:col-span-6 flex flex-col items-center justify-center p-6 text-center overflow-hidden min-h-[190px]">
                  {(target?.itemMeta?.backdrop_path || target?.itemMeta?.poster_path || roomDoc?.posterPath) && (
                    <img
                      src={`https://image.tmdb.org/t/p/w780${target?.itemMeta?.backdrop_path || target?.itemMeta?.poster_path || roomDoc?.posterPath}`}
                      alt=""
                      aria-hidden="true"
                      referrerPolicy="no-referrer"
                      className="absolute inset-0 w-full h-full object-cover scale-110 blur-md opacity-45"
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/65 to-black/55" />
                  <div className="relative z-10 flex flex-col items-center gap-2.5 max-w-xs">
                    {vipLoading ? (
                      <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
                    ) : (
                      <div className="w-12 h-12 rounded-2xl bg-black/55 border border-amber-400/40 flex items-center justify-center shadow-xl">
                        <Lock className="w-6 h-6 text-amber-400" />
                      </div>
                    )}
                    <p className="text-base sm:text-lg font-extrabold text-white tracking-tight">
                      {vipLoading ? 'Verificando tu pase VIP...' : 'Reproducción bloqueada'}
                    </p>
                    <p className="text-xs sm:text-sm text-zinc-200/90 leading-relaxed">
                      {vipLoading
                        ? 'Comprobando tu suscripción en Firebase...'
                        : user
                          ? 'Canjea tu código VIP en tu cuenta para reproducir'
                          : 'Inicia sesión y canjea tu código VIP para reproducir'}
                    </p>
                  </div>
                </div>

                {/* Right: Bold Orange Premium Card */}
                <div className="md:col-span-6 bg-gradient-to-br from-[#f59e0b] via-[#f97316] to-[#ea580c] text-[#0b0b0d] p-6 sm:p-8 flex flex-col justify-center gap-4">
                  <div className="space-y-1.5">
                    <h3 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-tight">
                      Velo ya con Premium
                    </h3>
                    <p className="text-xs sm:text-sm font-semibold text-black/85 leading-snug max-w-md">
                      Todos los servidores (ES, AR, 1080p/4K HD y Watch2Together) están bloqueados hasta introducir un código VIP.
                    </p>
                  </div>

                  <ul className="space-y-1.5 text-xs sm:text-sm font-semibold text-black/90">
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 stroke-[2.5] shrink-0" />
                      <span>Reproductor HTML5 sin anuncios en 1080p / 4K HD</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 stroke-[2.5] shrink-0" />
                      <span>Doblaje español LAT/ESP y subtítulos AR / ES automáticos</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 stroke-[2.5] shrink-0" />
                      <span>VIP guardado en tu cuenta Firebase entre dispositivos</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <Check className="w-4 h-4 stroke-[2.5] shrink-0" />
                      <span>Salas Watch2Together y soporte Smart TV / mando PS4</span>
                    </li>
                  </ul>

                  <div className="pt-1 flex flex-col items-start gap-2.5 max-w-sm">
                    <button
                      type="button"
                      onClick={onOpenPremium}
                      className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-lg bg-[#232732] hover:bg-[#171a22] text-white text-xs sm:text-sm font-extrabold tracking-wide shadow-lg transition-colors"
                    >
                      <Crown className="w-4 h-4 text-amber-400 shrink-0" />
                      <span>CANJEAR CÓDIGO O VER PLANES</span>
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      className="text-xs font-extrabold tracking-wide text-black/80 hover:text-black underline-offset-4 hover:underline"
                    >
                      ← VOLVER AL CATÁLOGO
                    </button>
                  </div>
                </div>
              </div>
            ) : roomFull ? (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-3 bg-[#0e0f17]">
                <Users className="w-10 h-10 text-[#e50914]" />
                <p className="text-base font-bold text-white">
                  Sala completa ({MAX_WATCH_ROOM_PARTICIPANTS} / {MAX_WATCH_ROOM_PARTICIPANTS} personas)
                </p>
                <p className="text-xs text-zinc-400 max-w-md">
                  Esta sala Watch2Together alcanzó el límite máximo de 10 espectadores simultáneos.
                  Puedes crear una nueva sala con tus amigos.
                </p>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 text-black text-xs font-semibold"
                >
                  Volver al catálogo
                </button>
              </div>
            ) : roomNotFound ? (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-3">
                <p className="text-base font-bold text-white">
                  Esta sala Watch2Together no existe o fue cerrada.
                </p>
                <p className="text-xs text-zinc-400">
                  Pide un nuevo enlace de invitación o crea otra sala desde el catálogo.
                </p>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 text-black text-xs font-semibold"
                >
                  Volver al catálogo
                </button>
              </div>
            ) : serverGroup === 'direct' && activeDirectUrl ? (
              <>
                <video
                  id="native-video"
                  ref={videoRef}
                  playsInline
                  preload="auto"
                  crossOrigin="anonymous"
                  muted={videoMuted}
                  onClick={() => {
                    revealControlsTemporarily();
                    handleTogglePlayPause();
                  }}
                  onDoubleClick={() => toggleStageFullscreen()}
                  onLoadedMetadata={(e) => {
                    const vid = e.currentTarget;
                    vid.playbackRate = playbackRate;
                    if (vid.duration && Number.isFinite(vid.duration)) {
                      setDurationSeconds(vid.duration);
                    }
                    if (vid.videoHeight > 0 && hlsQualities.length === 0) {
                      setDetectedQualityLabel(
                        formatVideoQualityFromDims(vid.videoWidth || 0, vid.videoHeight)
                      );
                    }
                    const pendingSec = pendingResumeSecondsRef.current;
                    const liveRoomTarget =
                      pendingSec !== null && pendingSec > 0
                        ? pendingSec
                        : roomDoc
                          ? roomDoc.positionSeconds +
                            (roomDoc.isPlaying
                              ? Math.max(
                                  0,
                                  (Date.now() - (roomDoc.playbackUpdatedAtMs || Date.now())) / 1000
                                )
                              : 0)
                          : desiredResumeSecRef.current;
                    if (!resumeAppliedRef.current || pendingSec !== null) {
                      resumeAppliedRef.current = true;
                      pendingResumeSecondsRef.current = null;
                      runWithRemoteSyncGuard(() => {
                        if (liveRoomTarget > 0) {
                          vid.currentTime = liveRoomTarget;
                          setDisplayClockSec(liveRoomTarget);
                        }
                        if ((roomDoc ? roomDoc.isPlaying : true) && vid.paused) {
                          safePlayVideo(vid);
                        }
                      });
                    }
                  }}
                  onLoadedData={() => {
                    streamHealthyRef.current = true;
                    clearStreamWatchdogs();
                  }}
                  onCanPlay={() => {
                    streamHealthyRef.current = true;
                    clearStreamWatchdogs();
                  }}
                  onPlaying={() => {
                    streamHealthyRef.current = true;
                    clearStreamWatchdogs();
                  }}
                  onWaiting={(e) => {
                    const vid = e.currentTarget;
                    if (
                      serverGroup !== 'direct' ||
                      vid.paused ||
                      !activeDirectUrl ||
                      !hasUntriedMirrorFor(activeDirectUrl)
                    ) {
                      return;
                    }
                    if (stallWatchdogTimerRef.current !== null) {
                      window.clearTimeout(stallWatchdogTimerRef.current);
                    }
                    const stalledUrl = activeDirectUrl;
                    stallWatchdogTimerRef.current = window.setTimeout(() => {
                      if (videoRef.current && !videoRef.current.paused && videoRef.current.readyState < 3) {
                        rotateToNextMirrorRef.current(stalledUrl, 'slow');
                      }
                    }, 6500);
                  }}
                  onPlay={(e) => {
                    if (isGuardActive()) return;
                    const vid = e.currentTarget;
                    broadcastRoomUpdate({
                      isPlaying: true,
                      positionSeconds: vid.currentTime || 0,
                      durationSeconds: Number.isFinite(vid.duration)
                        ? vid.duration
                        : durationSeconds,
                    });
                  }}
                  onPause={(e) => {
                    clearStreamWatchdogs();
                    setControlsVisible(true);
                    if (isGuardActive()) return;
                    const vid = e.currentTarget;
                    lastHistorySaveRef.current = 0;
                    persistHistory(
                      vid.currentTime || 0,
                      Number.isFinite(vid.duration) ? vid.duration : durationSeconds
                    );
                    broadcastRoomUpdate({
                      isPlaying: false,
                      positionSeconds: vid.currentTime || 0,
                      durationSeconds: Number.isFinite(vid.duration)
                        ? vid.duration
                        : durationSeconds,
                    });
                  }}
                  onSeeked={(e) => {
                    if (isGuardActive()) return;
                    const vid = e.currentTarget;
                    lastHistorySaveRef.current = 0;
                    persistHistory(
                      vid.currentTime || 0,
                      Number.isFinite(vid.duration) ? vid.duration : durationSeconds
                    );
                    broadcastRoomUpdate({
                      isPlaying: !vid.paused,
                      positionSeconds: vid.currentTime || 0,
                      durationSeconds: Number.isFinite(vid.duration)
                        ? vid.duration
                        : durationSeconds,
                    });
                  }}
                  onTimeUpdate={(e) => {
                    streamHealthyRef.current = true;
                    if (stallWatchdogTimerRef.current !== null) {
                      window.clearTimeout(stallWatchdogTimerRef.current);
                      stallWatchdogTimerRef.current = null;
                    }
                    const vid = e.currentTarget;
                    const cur = vid.currentTime || 0;
                    const dur = Number.isFinite(vid.duration) ? vid.duration : durationSeconds;
                    setDisplayClockSec(cur);
                    desiredResumeSecRef.current = cur;
                    if (dur > 0) setDurationSeconds(dur);
                    persistHistory(cur, dur);
                  }}
                  onError={() => {
                    rotateToNextMirrorRef.current(activeDirectUrl, 'video');
                  }}
                  className="w-full h-full bg-black object-contain"
                />

                {/* Marca de agua fija arriba a la izquierda (siempre visible incluso en pantalla completa) */}
                <div className="player-top-badge" aria-hidden="true">
                  BY_MONTA
                </div>

                {/* Barra superior contextual */}
                <div
                  className={`player-top-bar pointer-events-none absolute top-0 inset-x-0 z-10 flex items-center justify-end gap-2 px-4 pt-3 pb-8 bg-gradient-to-b from-black/75 via-black/30 to-transparent transition-opacity duration-200 ${
                    controlsVisible || !isPlaying ? 'opacity-100' : 'opacity-0'
                  }`}
                >
                  <div className="flex items-center gap-2 max-w-[70%] truncate text-xs text-zinc-200 font-semibold drop-shadow">
                    <span className="truncate">
                      {displayTitle}
                      {tipo === 'tv' ? ` · T${temporada} E${episodio}` : ''}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-black/55 border border-white/15 text-[10px] font-mono-nums text-white shrink-0">
                      {activeAudioGroup === 'es-cast'
                        ? 'Castellano'
                        : activeAudioGroup === 'es-lat'
                          ? 'Latino'
                          : 'Original'}{' '}
                      · {detectedQualityLabel}
                    </span>
                  </div>
                </div>

                {/* Overlay HTML propio de subtítulos sincronizado con video.currentTime */}
                {subtitlesUserEnabled && activeOverlayCues.length > 0 && (
                  <div
                    id="player-sub-overlay"
                    className={controlsVisible || !isPlaying ? '' : 'controls-hidden'}
                  >
                    {activeOverlayCues.map((cue, idx) => (
                      <div
                        key={`${idx}-${cue.start}`}
                        className="player-sub-line"
                        dir={isRtlSubtitleText(cue.text) ? 'rtl' : 'ltr'}
                        style={{
                          fontSize: `${subFontSize}px`,
                          backgroundColor: `rgba(8, 8, 12, ${subBgOpacity})`,
                        }}
                      >
                        {cue.text}
                      </div>
                    ))}
                  </div>
                )}

                {/* Audio, Espejos y Respaldo Popover dentro de #player-shell */}
                {audioMenuOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute bottom-16 right-4 sm:right-24 z-30 w-80 max-w-[calc(100%-2rem)] max-h-[75%] overflow-y-auto rounded-xl bg-[#10121c]/95 backdrop-blur-xl border border-white/15 p-3.5 shadow-2xl space-y-3"
                  >
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-bold text-zinc-300 uppercase tracking-wider">
                        Audio y Doblaje
                      </p>
                      <div className="space-y-1">
                        {(
                          [
                            { id: 'orig' as AudioDubGroup, label: 'Original (VO)' },
                            { id: 'es-lat' as AudioDubGroup, label: 'Español Latino' },
                            { id: 'es-cast' as AudioDubGroup, label: 'Español Castellano' },
                          ] as const
                        ).map((opt) => {
                          const html5Count = (resolvedBundle?.tracks || []).filter(
                            (t) => t.audio === opt.id
                          ).length;
                          const knownMirrors =
                            resolvedBundle?.spanishMirrors && resolvedBundle.spanishMirrors.length > 0
                              ? resolvedBundle.spanishMirrors
                              : spanishMirrors;
                          const embedCount =
                            opt.id === 'es-lat'
                              ? knownMirrors.filter((m) => m.lang === 'LAT').length
                              : opt.id === 'es-cast'
                                ? knownMirrors.filter((m) => m.lang === 'ESP').length
                                : 0;
                          const latFallbackCount =
                            opt.id === 'es-cast'
                              ? (resolvedBundle?.tracks || []).filter((t) => t.audio === 'es-lat').length +
                                knownMirrors.filter((m) => m.lang === 'LAT').length
                              : 0;
                          const active = activeAudioGroup === opt.id;
                          const badgeText =
                            html5Count > 0
                              ? `${html5Count} HTML5`
                              : embedCount > 0
                                ? `${embedCount} doblado`
                                : latFallbackCount > 0
                                  ? 'vía Latino'
                                  : '';
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => void switchAudioTrack(opt.id)}
                              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-semibold transition-colors ${
                                active
                                  ? 'bg-[#e50914] text-white'
                                  : 'bg-white/5 hover:bg-white/10 text-zinc-200'
                              }`}
                            >
                              <span>{opt.label}</span>
                              {badgeText && (
                                <span className="text-[10px] opacity-80 font-mono-nums">
                                  {badgeText}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {availableMirrors.length > 1 && (
                      <div className="pt-2 border-t border-white/10 space-y-1.5">
                        <p className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider">
                          Fuentes HTML5 ({availableMirrors.length})
                        </p>
                        <div className="flex flex-wrap gap-1">
                          {availableMirrors.map((mirror) => {
                            const active = activeMirrorId === mirror.id;
                            return (
                              <button
                                key={mirror.id}
                                type="button"
                                onClick={() => {
                                  handleSelectHtml5Mirror(mirror);
                                  setAudioMenuOpen(false);
                                }}
                                className={`px-2 py-1 rounded-md text-[11px] font-semibold border transition-colors ${
                                  active
                                    ? 'bg-emerald-500 border-emerald-300 text-black'
                                    : 'bg-white/5 hover:bg-white/10 border-white/10 text-zinc-200'
                                }`}
                              >
                                {mirror.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {hlsAudioTracks.length > 1 && (
                      <div className="pt-2 border-t border-white/10 space-y-1">
                        <p className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider">
                          Pistas internas del stream HLS
                        </p>
                        {hlsAudioTracks.map((tr) => (
                          <button
                            key={tr.id}
                            type="button"
                            onClick={() => {
                              setSelectedAudioTrack(tr.id);
                              if (hlsRef.current) hlsRef.current.audioTrack = tr.id;
                              setAudioMenuOpen(false);
                            }}
                            className={`w-full text-left px-2.5 py-1.5 rounded-lg text-[11px] font-medium ${
                              selectedAudioTrack === tr.id
                                ? 'bg-emerald-500 text-black font-bold'
                                : 'bg-white/5 hover:bg-white/10 text-zinc-300'
                            }`}
                          >
                            {tr.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {(spanishMirrors.length > 0 || dubProviders.length > 0 || subProviders.length > 0) && (
                      <div className="pt-2 border-t border-white/10 space-y-1.5">
                        <p className="text-[10px] font-semibold text-zinc-400 uppercase tracking-wider">
                          Respaldo Embed (si un HTML5 no carga)
                        </p>
                        <div className="flex flex-wrap gap-1">
                          {spanishMirrors.slice(0, 6).map((mirror) => (
                            <button
                              key={mirror.id}
                              type="button"
                              onClick={() => {
                                handleSelectSpanishMirror(mirror);
                                setAudioMenuOpen(false);
                              }}
                              className="px-2 py-1 rounded-md bg-white/5 hover:bg-emerald-500/20 border border-white/10 text-[10px] font-semibold text-zinc-200"
                            >
                              {mirror.label}
                            </button>
                          ))}
                          {dubProviders.slice(0, 2).map((prov) => (
                            <button
                              key={prov.id}
                              type="button"
                              onClick={() => {
                                handleSelectEmbedServer(prov.id);
                                setAudioMenuOpen(false);
                              }}
                              className="px-2 py-1 rounded-md bg-white/5 hover:bg-white/15 border border-white/10 text-[10px] font-semibold text-zinc-300"
                            >
                              {prov.nombre}
                            </button>
                          ))}
                          {subProviders.slice(0, 2).map((prov) => (
                            <button
                              key={prov.id}
                              type="button"
                              onClick={() => {
                                handleSelectEmbedServer(prov.id);
                                setAudioMenuOpen(false);
                              }}
                              className="px-2 py-1 rounded-md bg-white/5 hover:bg-white/15 border border-white/10 text-[10px] font-semibold text-zinc-300"
                            >
                              {prov.nombre}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Panel de Subtítulos (OpenSubtitles v3 + Auto-traducidos + Desfase ±0.5s + .srt/.vtt local) */}
                {subSettingsOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute bottom-16 right-4 z-30 w-80 max-w-[calc(100%-2rem)] max-h-[75%] overflow-y-auto rounded-xl bg-[#10121c]/95 backdrop-blur-xl border border-white/15 p-3.5 shadow-2xl space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white">Subtítulos y Ajustes</span>
                      <button
                        type="button"
                        onClick={handleDisableSubtitles}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                          !subtitlesUserEnabled
                            ? 'bg-[#e50914] text-white'
                            : 'bg-white/10 hover:bg-white/20 text-zinc-200'
                        }`}
                      >
                        Desactivados
                      </button>
                    </div>

                    <div className="space-y-1 max-h-36 overflow-y-auto pr-0.5">
                      {availableSubtitles.length === 0 && activeSubtitleId !== 'local-file' ? (
                        <p className="text-[11px] text-zinc-400 py-1">
                          Sin pistas online detectadas todavía. Puedes subir un archivo .srt o .vtt local.
                        </p>
                      ) : (
                        availableSubtitles.map((sub) => {
                          const isActive = subtitlesUserEnabled && activeSubtitleId === sub.id;
                          return (
                            <button
                              key={sub.id}
                              type="button"
                              onClick={() => handleSelectHtml5Subtitle(sub)}
                              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-[11px] font-semibold transition-colors ${
                                isActive
                                  ? 'bg-white text-black'
                                  : 'bg-white/5 hover:bg-white/10 text-zinc-200'
                              }`}
                            >
                              <span className="truncate">{sub.label}</span>
                              <span
                                className={`text-[9px] px-1.5 py-0.5 rounded shrink-0 ${
                                  isActive
                                    ? 'bg-black/15 text-black'
                                    : sub.lang === 'ar'
                                      ? 'bg-emerald-500/20 text-emerald-200'
                                      : 'bg-indigo-500/20 text-indigo-200'
                                }`}
                              >
                                {sub.lang === 'ar' ? 'AR' : 'ES'}
                              </span>
                            </button>
                          );
                        })
                      )}
                      {activeSubtitleId === 'local-file' && localSubLabel && (
                        <div className="px-2.5 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/35 text-[11px] text-emerald-200 font-semibold truncate">
                          Archivo local: {localSubLabel}
                        </div>
                      )}
                    </div>

                    <div className="pt-2 border-t border-white/10 space-y-2 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="text-zinc-300">
                          Desfase: {subOffsetSec >= 0 ? `+${subOffsetSec.toFixed(1)}s` : `${subOffsetSec.toFixed(1)}s`}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setSubOffsetSec((v) => Math.round((v - 0.5) * 10) / 10)}
                            className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-white font-mono-nums"
                          >
                            -0.5s
                          </button>
                          <button
                            type="button"
                            onClick={() => setSubOffsetSec(0)}
                            className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300"
                          >
                            0
                          </button>
                          <button
                            type="button"
                            onClick={() => setSubOffsetSec((v) => Math.round((v + 0.5) * 10) / 10)}
                            className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-white font-mono-nums"
                          >
                            +0.5s
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3">
                        <span className="text-zinc-300 shrink-0">Tamaño ({subFontSize}px)</span>
                        <input
                          type="range"
                          min={14}
                          max={34}
                          step={2}
                          value={subFontSize}
                          onChange={(e) => setSubFontSize(Number(e.target.value))}
                          className="w-28 accent-[#e50914]"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-3">
                        <span className="text-zinc-300 shrink-0">Fondo ({Math.round(subBgOpacity * 100)}%)</span>
                        <input
                          type="range"
                          min={0}
                          max={0.95}
                          step={0.05}
                          value={subBgOpacity}
                          onChange={(e) => setSubBgOpacity(Number(e.target.value))}
                          className="w-28 accent-[#e50914]"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => localSubFileInputRef.current?.click()}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-100 font-semibold transition-colors"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Subir archivo .srt / .vtt</span>
                      </button>

                      <div className="pt-1 border-t border-white/10">
                        <button
                          type="button"
                          onClick={() => setShowManualDirectForm((v) => !v)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400 hover:text-zinc-200"
                        >
                          <ChevronDown
                            className={`w-3.5 h-3.5 transition-transform ${
                              showManualDirectForm ? 'rotate-180' : ''
                            }`}
                          />
                          <span>Enlace directo (.mp4/.m3u8/.srt)</span>
                        </button>
                        {showManualDirectForm && (
                          <form onSubmit={handleLoadDirectVideo} className="mt-2 space-y-1.5">
                            <input
                              ref={directUrlInputRef}
                              type="url"
                              aria-label="URL del vídeo HTML5"
                              value={directUrlInput}
                              onChange={(e) => setDirectUrlInput(e.target.value)}
                              placeholder="URL del vídeo (.mp4, .m3u8)..."
                              className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-white/15 text-[11px] text-white placeholder-zinc-500 focus:outline-none"
                            />
                            <input
                              ref={subtitleUrlInputRef}
                              type="url"
                              aria-label="URL subtítulos personalizados"
                              value={subtitleUrlInput}
                              onChange={(e) => setSubtitleUrlInput(e.target.value)}
                              placeholder="URL subtítulos (.vtt / .srt) opcional..."
                              className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-white/15 text-[11px] text-white placeholder-zinc-500 focus:outline-none"
                            />
                            <button
                              type="submit"
                              className="w-full py-1.5 rounded-lg bg-white hover:bg-zinc-200 text-[11px] font-bold text-black transition-colors"
                            >
                              Cargar HTML5
                            </button>
                          </form>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Controles Overlay Personalizados dentro de #player-shell (funcionan en pantalla completa) */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  className={`absolute bottom-0 inset-x-0 z-20 px-3 sm:px-4 pt-8 pb-2.5 bg-gradient-to-t from-black/95 via-black/60 to-transparent transition-opacity duration-200 ${
                    controlsVisible || !isPlaying || subSettingsOpen || audioMenuOpen
                      ? 'opacity-100'
                      : 'opacity-0 pointer-events-none'
                  }`}
                >
                  <input
                    type="range"
                    aria-label="Progreso de reproducción en reproductor"
                    min={0}
                    max={effectiveMaxDur}
                    value={Math.min(effectiveMaxDur, Math.floor(displayClockSec))}
                    onChange={(e) => handleSeekAbsolute(Number(e.target.value))}
                    className="w-full accent-[#e50914] cursor-pointer h-1.5 mb-2"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 sm:gap-2">
                      <button
                        type="button"
                        onClick={handleTogglePlayPause}
                        aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
                        className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors"
                      >
                        {isPlaying ? (
                          <Pause className="w-4 h-4" />
                        ) : (
                          <Play className="w-4 h-4 fill-current" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSeekDelta(-10)}
                        aria-label="Retroceder 10 segundos"
                        title="-10s"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold font-mono-nums"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">10s</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSeekDelta(10)}
                        aria-label="Adelantar 10 segundos"
                        title="+10s"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold font-mono-nums"
                      >
                        <RotateCw className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">10s</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setVideoMuted((m) => {
                            const next = !m;
                            if (videoRef.current) videoRef.current.muted = next;
                            if (!next) setNeedsUnmuteTap(false);
                            return next;
                          });
                        }}
                        aria-label={videoMuted ? 'Activar sonido' : 'Silenciar'}
                        className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
                      >
                        {videoMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                      </button>
                      <span className="font-mono-nums text-[11px] sm:text-xs text-zinc-200 font-semibold ml-1 whitespace-nowrap">
                        {formatClock(displayClockSec)}
                        {durationSeconds > 0 ? ` / -${formatClock(remainingSec)}` : ''}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSubSettingsOpen(false);
                          setAudioMenuOpen((v) => !v);
                        }}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors whitespace-nowrap ${
                          audioMenuOpen
                            ? 'bg-[#e50914] border-red-400 text-white'
                            : 'bg-black/60 hover:bg-black/80 border-white/15 text-zinc-100'
                        }`}
                      >
                        <span>
                          {activeAudioGroup === 'es-cast'
                            ? 'Castellano'
                            : activeAudioGroup === 'es-lat'
                              ? 'Latino'
                              : 'Original'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setAudioMenuOpen(false);
                          setSubSettingsOpen((v) => !v);
                        }}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors whitespace-nowrap ${
                          subSettingsOpen || subtitlesUserEnabled
                            ? 'bg-[#e50914] border-red-400 text-white'
                            : 'bg-black/60 hover:bg-black/80 border-white/15 text-zinc-100'
                        }`}
                      >
                        <Captions className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">
                          {subtitlesUserEnabled
                            ? activeSubtitleLang === 'ar'
                              ? 'CC AR'
                              : 'CC ES'
                            : 'CC'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const speeds = [1, 1.25, 1.5, 2, 0.75];
                          const idx = speeds.indexOf(playbackRate);
                          setPlaybackRate(speeds[(idx + 1) % speeds.length]);
                        }}
                        title="Velocidad de reproducción"
                        className="px-2 py-1 rounded-lg bg-black/60 hover:bg-black/80 border border-white/15 text-[11px] text-zinc-100 font-bold font-mono-nums whitespace-nowrap"
                      >
                        {playbackRate}x
                      </button>

                      {hlsQualities.length > 0 && (
                        <select
                          aria-label="Calidad de vídeo en reproductor"
                          value={selectedHlsLevel}
                          onChange={(e) => {
                            const lvl = Number(e.target.value);
                            setSelectedHlsLevel(lvl);
                            if (hlsRef.current) hlsRef.current.currentLevel = lvl;
                          }}
                          className="hidden sm:inline-block px-2 py-1 rounded-lg bg-black/60 hover:bg-black/80 border border-white/15 text-[11px] text-zinc-100 font-bold focus:outline-none"
                        >
                          <option value={-1}>Auto (Máx.)</option>
                          {hlsQualities.map((q) => (
                            <option key={q.levelIndex} value={q.levelIndex}>
                              {q.label}
                            </option>
                          ))}
                        </select>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setAudioMenuOpen(false);
                          setSubSettingsOpen((v) => !v);
                        }}
                        aria-label="Ajustes del reproductor"
                        className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
                      >
                        <Settings className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={toggleStageFullscreen}
                        aria-label={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
                        className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
                      >
                        {isFullscreen ? (
                          <Minimize2 className="w-4 h-4" />
                        ) : (
                          <Maximize2 className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {needsUnmuteTap && (
                  <button
                    type="button"
                    onClick={() => {
                      if (videoRef.current) {
                        videoRef.current.muted = false;
                        setVideoMuted(false);
                        setNeedsUnmuteTap(false);
                      }
                    }}
                    className="absolute bottom-20 right-4 z-25 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#e50914] hover:bg-red-600 text-white text-xs font-bold shadow-xl"
                  >
                    <Volume2 className="w-4 h-4" />
                    <span>Activar sonido (sincronizado)</span>
                  </button>
                )}
              </>
            ) : serverGroup === 'direct' && !activeDirectUrl ? (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-gradient-to-b from-[#12131d] to-black space-y-4">
                <div className="player-top-badge" aria-hidden="true">
                  BY_MONTA
                </div>
                <div className="w-12 h-12 rounded-2xl bg-[#e50914]/20 border border-[#e50914]/40 flex items-center justify-center">
                  {resolvingWorkerPreset ? (
                    <Loader2 className="w-6 h-6 text-[#e50914] animate-spin" />
                  ) : (
                    <Film className="w-6 h-6 text-[#e50914]" />
                  )}
                </div>
                <div className="space-y-1.5 max-w-lg">
                  <p className="text-sm sm:text-base font-bold text-white">
                    {displayTitle}
                  </p>
                  <p className="text-xs text-zinc-400">
                    {resolvingWorkerPreset
                      ? 'Buscando stream HTML5 directo sin anuncios (Original + Español + subtítulos)...'
                      : 'No se pudo obtener un stream MP4/HLS directo automáticamente.'}
                  </p>
                </div>
                {!resolvingWorkerPreset && (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        autoExtractKeyRef.current = '';
                        void extractUnifiedStreams({
                          fresh: true,
                          desiredAudio: activeAudioGroup,
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#e50914] hover:bg-red-600 text-white text-xs font-bold transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Reintentar extracción</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleSelectEmbedServer(
                          getDefaultFallbackProviderId(
                            activeAudioGroup === 'es-cast' || activeAudioGroup === 'es-lat'
                              ? 'dub-es'
                              : activeHtml5Preset.modeKey,
                            Boolean(imdbId)
                          )
                        )
                      }
                      className="px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 text-black text-xs font-bold transition-colors"
                    >
                      Abrir respaldo Embed
                    </button>
                  </div>
                )}
              </div>
            ) : activeIframeUrl ? (
              <div className="relative w-full h-full">
                <iframe
                  src={activeIframeUrl}
                  title={`Reproductor ${displayTitle}`}
                  className="w-full h-full border-0"
                  allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                  referrerPolicy="origin"
                />
                <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void switchAudioTrack('orig')}
                    className="px-2.5 py-1.5 rounded-lg bg-black/80 hover:bg-[#e50914] border border-white/20 text-white text-[11px] font-bold shadow-lg transition-colors"
                  >
                    Volver a Original HTML5
                  </button>
                </div>
              </div>
            ) : (
              <div className="w-full h-full flex items-center justify-center text-sm text-zinc-400">
                {imdbLoading
                  ? 'Buscando servidor doblado al español...'
                  : 'Cargando reproductor...'}
              </div>
            )}
          </div>

          {autoFallbackNotice && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-amber-500/10 border border-amber-400/25 text-xs text-amber-200">
              <span>{autoFallbackNotice}</span>
              <button
                type="button"
                onClick={() => {
                  autoExtractKeyRef.current = '';
                  void extractUnifiedStreams({ fresh: true, desiredAudio: activeAudioGroup });
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 text-amber-100 font-semibold whitespace-nowrap"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Reintentar HTML5</span>
              </button>
            </div>
          )}

          {/* Clean Info & Actions Card Directly Under Player (anime-site style) */}
          <div className="rounded-xl bg-[#111219] border border-white/10 px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#f97316] truncate">
                {displayTitle}
              </p>
              <h3 className="text-base sm:text-xl font-extrabold text-white tracking-tight text-balance truncate">
                {tipo === 'tv'
                  ? `T${temporada} E${episodio} – ${currentEpisodeObj?.name || displayTitle}`
                  : displayTitle}
              </h3>
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-400 font-mono-nums">
                <span>{audioStatusLabel}</span>
                <span aria-hidden="true">·</span>
                <span>Subtítulos: {subtitleStatusLabel}</span>
                <span aria-hidden="true">·</span>
                <span>Calidad {detectedQualityLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{serverGroup === 'direct' ? 'Sin anuncios' : activeServerLabel}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onToggleMyList && (
                <button
                  type="button"
                  onClick={() => onToggleMyList(sidebarItem, tipo)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap ${
                    isInMyList
                      ? 'bg-white text-black border-white'
                      : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border-white/10'
                  }`}
                >
                  {isInMyList ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>Mi Lista</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  if (serverGroup !== 'direct') {
                    void switchAudioTrack('orig');
                  } else {
                    setAudioMenuOpen((v) => !v);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-white/10 text-xs font-semibold transition-colors whitespace-nowrap"
              >
                <span>{serverGroup !== 'direct' ? 'Volver a HTML5' : 'Audio / Espejos'}</span>
              </button>

              {tipo === 'tv' && (
                <>
                  <button
                    type="button"
                    disabled={episodio <= 1}
                    onClick={() => void handleSwitchEpisode(episodio - 1)}
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-zinc-200 border border-white/10 text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Anterior</span>
                  </button>
                  <button
                    type="button"
                    disabled={episodes.length > 0 && episodio >= episodes.length}
                    onClick={() => void handleSwitchEpisode(episodio + 1)}
                    className="inline-flex items-center gap-1 px-4 py-2 rounded-lg bg-[#e50914] hover:bg-red-600 disabled:opacity-40 text-white text-xs font-bold transition-colors whitespace-nowrap"
                  >
                    <span>Siguiente</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Clean Seasons & Episodes Panel (TV Series) */}
          {tipo === 'tv' && (
            <div className="rounded-xl bg-[#111219] border border-white/10 p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-bold text-white">
                    Episodios ({episodes.length || 1})
                  </h4>
                  {availableSeasons.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1">
                      {availableSeasons.map((s) => (
                        <button
                          key={s.season_number}
                          type="button"
                          onClick={() => void handleSwitchSeason(s.season_number)}
                          className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                            temporada === s.season_number
                              ? 'bg-[#e50914] text-white'
                              : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-300'
                          }`}
                        >
                          T{s.season_number}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const parsed = Number(jumpEpisodeInput.trim());
                    if (Number.isFinite(parsed) && parsed >= 1) {
                      void handleSwitchEpisode(Math.floor(parsed));
                    }
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="number"
                    min={1}
                    max={episodes.length || 5000}
                    value={jumpEpisodeInput}
                    onChange={(e) => setJumpEpisodeInput(e.target.value)}
                    placeholder="Ir al ep..."
                    aria-label="Ir al episodio"
                    className="w-28 px-2.5 py-1.5 rounded-lg bg-[#0b0c12] border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-white/30 font-mono-nums"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white text-xs font-semibold transition-colors"
                  >
                    Ir
                  </button>
                </form>
              </div>

              {episodes.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {episodes.map((ep) => {
                    const epNum = ep.episode_number;
                    const active = epNum === episodio;
                    return (
                      <button
                        key={epNum}
                        type="button"
                        title={ep.name || `Episodio ${epNum}`}
                        onClick={() => void handleSwitchEpisode(epNum)}
                        className={`min-w-[2.5rem] px-3 py-1.5 rounded-lg text-xs font-bold font-mono-nums transition-colors ${
                          active
                            ? 'bg-[#e50914] text-white shadow'
                            : 'bg-[#191b26] hover:bg-[#232637] text-zinc-200 border border-white/5'
                        }`}
                      >
                        {epNum}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Sidebar: Watch2Together Room (when active) + Poster, Metadata & Related Titles */}
        <aside className="lg:col-span-4 xl:col-span-3 flex flex-col gap-4">
          {isWatchRoom && (
            <div className="rounded-xl bg-[#111219] border border-white/10 flex flex-col overflow-hidden">
              <div className="p-4 border-b border-white/10 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Users className="w-4 h-4 text-[#e50914]" />
                    <h3 className="text-xs font-bold text-white">
                      En sala ({participants.length} / {MAX_WATCH_ROOM_PARTICIPANTS})
                    </h3>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleManualResync}
                      title="Resincronizar al segundo de la sala"
                      className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleMic}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                        micActive
                          ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                          : 'bg-zinc-800 hover:bg-zinc-700 border-white/10 text-zinc-300'
                      }`}
                    >
                      {micActive ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                      <span>{micActive ? 'Micro ON' : 'Micro OFF'}</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {participants.slice(0, MAX_WATCH_ROOM_PARTICIPANTS).map((p) => (
                    <div key={p.uid} className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <AvatarImage src={p.photoUrl} name={p.displayName} sizeClass="w-6 h-6" />
                        <span className="text-zinc-200 truncate">{p.displayName}</span>
                        {roomDoc?.hostUid === p.uid && (
                          <span className="text-[10px] text-amber-300 font-semibold">Host</span>
                        )}
                      </div>
                      {p.micActive && <Mic className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                    </div>
                  ))}
                </div>
              </div>

              <div className="overflow-y-auto p-3.5 space-y-2.5 max-h-56 min-h-[140px]">
                {roomMessages.length === 0 ? (
                  <p className="text-center text-xs text-zinc-500 py-6">
                    Chat de sala vacío. Saluda a los participantes.
                  </p>
                ) : (
                  roomMessages.map((msg) => (
                    <div key={msg.id} className="flex items-start gap-2">
                      <AvatarImage src={msg.senderPhoto} name={msg.senderName} sizeClass="w-6 h-6" />
                      <div className="min-w-0 flex-1">
                        <span className="text-[11px] font-semibold text-zinc-300">
                          {msg.senderName}
                        </span>
                        <p className="text-xs text-zinc-100 break-words">{msg.text}</p>
                      </div>
                    </div>
                  ))
                )}
                <div ref={roomChatEndRef} />
              </div>

              <form
                onSubmit={handleSendRoomChat}
                className="p-3 border-t border-white/10 flex items-center gap-1.5"
              >
                <input
                  ref={roomChatInputRef}
                  type="text"
                  aria-label="Chat de la sala"
                  maxLength={1000}
                  value={roomChatText}
                  onChange={(e) => setRoomChatText(e.target.value)}
                  placeholder="Chat de la sala..."
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-zinc-900 border border-white/15 text-xs text-white placeholder-zinc-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    roomChatInputRef.current &&
                    openVirtualKeyboardForElement(roomChatInputRef.current)
                  }
                  aria-label="Teclado en pantalla para chat de sala"
                  title="Teclado en pantalla"
                  className="w-9 h-9 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-200 flex items-center justify-center shrink-0"
                >
                  <Keyboard className="w-3.5 h-3.5" />
                </button>
                <button
                  type="submit"
                  disabled={!roomChatText.trim() || roomFull}
                  aria-label="Enviar mensaje a sala"
                  className="w-9 h-9 rounded-xl bg-white hover:bg-zinc-200 text-black flex items-center justify-center disabled:opacity-40 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          )}

          {/* Media Info Sidebar Card (matching anime-site sidebar) */}
          <div className="rounded-xl bg-[#111219] border border-white/10 p-4 space-y-3.5">
            {posterUrl ? (
              <div className="w-44 lg:w-full max-w-[240px] mx-auto aspect-[2/3] rounded-xl overflow-hidden border border-white/10 shadow-2xl bg-zinc-900">
                <img
                  src={posterUrl}
                  alt={displayTitle}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            ) : (
              <div className="w-44 lg:w-full max-w-[240px] mx-auto aspect-[2/3] rounded-xl border border-white/10 bg-gradient-to-br from-zinc-900 to-black flex items-center justify-center p-4 text-center">
                <span className="text-sm font-bold text-zinc-400">{displayTitle}</span>
              </div>
            )}

            <div className="space-y-1">
              <h3 className="text-base sm:text-lg font-extrabold text-white leading-snug text-balance">
                {displayTitle}
              </h3>
              {originalTitleText && originalTitleText !== displayTitle && (
                <p className="text-xs text-zinc-400">{originalTitleText}</p>
              )}
            </div>

            {onToggleFavorite && (
              <button
                type="button"
                onClick={() => onToggleFavorite(sidebarItem, tipo)}
                className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-bold border transition-colors ${
                  isFavorite
                    ? 'bg-[#e50914] border-red-400 text-white'
                    : 'bg-[#191b26] hover:bg-[#232637] border-white/10 text-zinc-100'
                }`}
              >
                <Heart className={`w-3.5 h-3.5 ${isFavorite ? 'fill-current' : ''}`} />
                <span>{isFavorite ? 'En Favoritos' : 'Me gusta / Favorito'}</span>
              </button>
            )}

            <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-400 font-mono-nums">
              <span>{getDisplayTypeLabel(sidebarItem, tipo)}</span>
              {releaseYear !== '—' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{releaseYear}</span>
                </>
              )}
              {runtimeMinutes > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{runtimeMinutes} min</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="text-amber-300">★ {getRating(sidebarItem)}</span>
            </div>

            {genresText && (
              <p className="text-xs text-zinc-400 leading-relaxed">
                <span className="text-zinc-300 font-semibold">Géneros: </span>
                {genresText}
              </p>
            )}

            {(sidebarDetail?.overview || target?.itemMeta?.overview) && (
              <p className="text-xs sm:text-[13px] text-zinc-300 leading-relaxed line-clamp-6">
                {sidebarDetail?.overview || target?.itemMeta?.overview}
              </p>
            )}
          </div>

          {/* Relacionados Vertical Stack */}
          {relatedItems.length > 0 && (
            <div className="rounded-xl bg-[#111219] border border-white/10 p-4 space-y-3">
              <h4 className="text-xs font-bold text-zinc-200 uppercase tracking-wider flex items-center gap-1.5">
                <Bookmark className="w-3.5 h-3.5 text-[#e50914]" />
                <span>Relacionados</span>
              </h4>
              <div className="space-y-2">
                {relatedItems.map((rel) => {
                  const relType: MediaType =
                    rel.media_type === 'tv' || rel.media_type === 'movie'
                      ? rel.media_type
                      : tipo;
                  const relPoster = getPosterUrl(rel);
                  const relTitle = getTitle(rel);
                  return (
                    <button
                      key={`${relType}-${rel.id}`}
                      type="button"
                      onClick={() => onSelectRelatedMedia?.(rel, relType)}
                      className="w-full flex items-center gap-3 p-1.5 rounded-lg hover:bg-white/5 text-left transition-colors group"
                    >
                      {relPoster ? (
                        <img
                          src={relPoster}
                          alt={relTitle}
                          referrerPolicy="no-referrer"
                          className="w-11 h-16 rounded-md object-cover border border-white/10 shrink-0"
                        />
                      ) : (
                        <div className="w-11 h-16 rounded-md bg-zinc-900 border border-white/10 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-xs font-semibold text-zinc-100 group-hover:text-white line-clamp-2">
                          {relTitle}
                        </p>
                        <p className="text-[11px] text-zinc-400 font-mono-nums">
                          {getYear(rel)} · {getDisplayTypeLabel(rel, relType)}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
