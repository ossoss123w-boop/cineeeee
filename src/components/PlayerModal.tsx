import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import Hls from 'hls.js';
import Peer, { type DataConnection, type MediaConnection } from 'peerjs';
import {
  ArrowLeft,
  Captions,
  Check,
  ChevronDown,
  Copy,
  Crown,
  Film,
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
  RefreshCw,
  RotateCcw,
  RotateCw,
  Send,
  Sparkles,
  Tv,
  Users,
  Volume2,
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
  findProviderByGroupAndIdx,
  getHtml5PresetByIdx,
  getProviderById,
  getProviderLocation,
  resolveProviderUrl,
  resolveWorkerHtml5Source,
  resolveWorkerSpanishMirrors,
} from '../config/providers';
import { resolveImdbId, tmdbFetch } from '../config/tmdb';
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
  EpisodeSummary,
  Html5MirrorOption,
  Html5SubtitleOption,
  MediaType,
  PlayerTarget,
  ServerGroup,
  SpanishMirrorOption,
  UserProfile,
  WatchRoomDoc,
  WatchRoomMessage,
  WatchRoomParticipant,
} from '../types/app';
import { formatClock, sanitizeHttpUrl, translateFirebaseError } from '../utils/security';
import { AvatarImage } from './DefaultAvatar';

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

  const [serverGroup, setServerGroup] = useState<ServerGroup>(() =>
    target?.directVideoUrl
      ? 'direct'
      : getProviderLocation(target?.preferredServerId || defaultProvider).serverGroup
  );
  const [serverIdx, setServerIdx] = useState<number>(() =>
    target?.directVideoUrl
      ? 0
      : getProviderLocation(target?.preferredServerId || defaultProvider).serverIdx
  );

  // Direct HTML5 stream + subtitles per preset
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
  const [availableMirrors, setAvailableMirrors] = useState<Html5MirrorOption[]>([]);
  const [activeMirrorId, setActiveMirrorId] = useState<string>('');
  const [availableSubtitles, setAvailableSubtitles] = useState<Html5SubtitleOption[]>([]);
  const [activeSubtitleId, setActiveSubtitleId] = useState<string>('');
  const [activeSubtitleLang, setActiveSubtitleLang] = useState<'ar' | 'es'>('ar');
  const [spanishMirrors, setSpanishMirrors] = useState<SpanishMirrorOption[]>([]);
  const [spanishLangFilter, setSpanishLangFilter] = useState<'ALL' | 'LAT' | 'ESP'>('ALL');
  const [loadingSpanishMirrors, setLoadingSpanishMirrors] = useState<boolean>(false);
  const [activeSpanishMirrorUrl, setActiveSpanishMirrorUrl] = useState<string>('');
  const [activeSpanishMirrorLabel, setActiveSpanishMirrorLabel] = useState<string>('');
  const [resolvedTrackSrc, setResolvedTrackSrc] = useState<string>('');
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
  const streamHealthyRef = useRef<boolean>(false);
  const startupWatchdogTimerRef = useRef<number | null>(null);
  const stallWatchdogTimerRef = useRef<number | null>(null);
  const rotateToNextMirrorRef = useRef<(failedUrl: string, reason: 'hls' | 'video' | 'slow') => void>(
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

  // Sync local state when opening a new solo target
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
    const initialLoc = getProviderLocation(target.preferredServerId || defaultProvider);
    setServerGroup(isDirect ? 'direct' : initialLoc.serverGroup);
    setServerIdx(isDirect ? 0 : initialLoc.serverIdx);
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
    setActiveSubtitleLang('ar');
    setHlsAudioTracks([]);
    setSelectedAudioTrack(-1);
    setSpanishMirrors([]);
    setActiveSpanishMirrorUrl('');
    setActiveSpanishMirrorLabel('');
    failedMirrorUrlsRef.current.clear();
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

  // Resolve IMDb ID + original_language for Embed69 & strict original-audio extraction
  useEffect(() => {
    if (!isOpen || !tmdbId) return;
    let active = true;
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
    if (!originalLanguage && apiKey) {
      tmdbFetch<{ original_language?: string }>(`/${tipo}/${tmdbId}`, {}, apiKey, language)
        .then((detail) => {
          if (active && detail?.original_language) {
            setOriginalLanguage(detail.original_language);
          }
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [isOpen, tmdbId, tipo, imdbId, originalLanguage, apiKey, language]);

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

  const filteredSpanishMirrors = useMemo(() => {
    if (spanishLangFilter === 'ALL') return spanishMirrors;
    return spanishMirrors.filter((m) => m.lang === spanishLangFilter);
  }, [spanishMirrors, spanishLangFilter]);

  // Convert external .srt or pass through .vtt to browser-ready subtitle track
  useEffect(() => {
    if (trackBlobUrlRef.current) {
      URL.revokeObjectURL(trackBlobUrlRef.current);
      trackBlobUrlRef.current = null;
    }
    const cleanSub = sanitizeHttpUrl(activeSubtitleUrl);
    if (serverGroup !== 'direct' || !activeHtml5Preset.subtitleEnabled || !cleanSub) {
      setResolvedTrackSrc('');
      return;
    }

    let cancelled = false;
    if (/\.srt(\?|$)/i.test(cleanSub)) {
      fetch(cleanSub)
        .then((res) => (res.ok ? res.text() : Promise.reject(new Error('srt-fetch-failed'))))
        .then((text) => {
          if (cancelled) return;
          const vtt = convertSrtToVtt(text);
          const blobUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt;charset=utf-8' }));
          trackBlobUrlRef.current = blobUrl;
          setResolvedTrackSrc(blobUrl);
        })
        .catch(() => {
          if (!cancelled) setResolvedTrackSrc(cleanSub);
        });
    } else {
      setResolvedTrackSrc(cleanSub);
    }

    return () => {
      cancelled = true;
      if (trackBlobUrlRef.current) {
        URL.revokeObjectURL(trackBlobUrlRef.current);
        trackBlobUrlRef.current = null;
      }
    };
  }, [serverGroup, activeSubtitleUrl, activeHtml5Preset.subtitleEnabled, activeHtml5Preset.serverIdx]);

  // Enforce active <track> mode matching selected HTML5 preset
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || serverGroup !== 'direct') return;
    const syncTracks = () => {
      const tracks = vid.textTracks;
      for (let i = 0; i < tracks.length; i += 1) {
        tracks[i].mode = activeHtml5Preset.subtitleEnabled && resolvedTrackSrc ? 'showing' : 'disabled';
      }
    };
    syncTracks();
    const t = window.setTimeout(syncTracks, 250);
    return () => window.clearTimeout(t);
  }, [serverGroup, resolvedTrackSrc, activeHtml5Preset.subtitleEnabled, activeHtml5Preset.serverIdx]);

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

      if (isDubPreset(activeHtml5Preset.modeKey)) {
        const esTrack = mapped.find((t) => /\b(es|spa|lat|esp|spanish|castellano)\b/i.test(`${t.lang} ${t.label}`));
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
        manifestLoadingTimeOut: 6000,
        fragLoadingTimeOut: 8000,
      });
      hlsRef.current = hls;
      hls.loadSource(streamUrl);
      hls.attachMedia(vid);

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        syncOriginalHlsAudio(hls);
        const levels = data.levels || [];
        if (levels.length > 0) {
          let bestIdx = 0;
          let maxHeight = 0;
          const uniqueHeights = new Map<number, number>();
          levels.forEach((lvl, idx) => {
            const h = lvl.height || 0;
            if (h > maxHeight) {
              maxHeight = h;
              bestIdx = idx;
            }
            if (h > 0 && !uniqueHeights.has(h)) {
              uniqueHeights.set(h, idx);
            }
          });
          // Force highest quality level by default
          hls.currentLevel = bestIdx;
          hls.nextLevel = bestIdx;
          setSelectedHlsLevel(bestIdx);
          if (maxHeight >= 2160) setDetectedQualityLabel('4K UHD');
          else if (maxHeight > 0) setDetectedQualityLabel(`${maxHeight}p HD`);

          const opts: Html5QualityOption[] = Array.from(uniqueHeights.entries())
            .sort((a, b) => b[0] - a[0])
            .map(([height, levelIndex]) => ({
              levelIndex,
              height,
              label: height >= 2160 ? `4K (${height}p)` : `${height}p HD`,
            }));
          setHlsQualities(opts);
        }
      });

      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
        syncOriginalHlsAudio(hls);
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_evt, data) => {
        const lvl = hls.levels[data.level];
        if (lvl?.height) {
          setDetectedQualityLabel(lvl.height >= 2160 ? '4K UHD' : `${lvl.height}p HD`);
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
        // Unrecoverable HLS stream error -> try next verified mirror, then Embed fallback (except sub-ar-pro)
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

  // Extract stream + ES/AR subtitle via Cloudflare Worker /api/html5 with seamless Embed fallback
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

        // Ignore stale response if user already switched server tabs
        if (extractReqSeqRef.current !== reqId) return;

        const subOptions = preset.subtitleEnabled ? workerRes?.subtitleMirrors || [] : [];
        const resolvedSubLang: 'ar' | 'es' =
          workerRes?.subtitleLang || (isArabicPresetMode(preset.modeKey) ? 'ar' : 'es');
        const nextSubUrl = preset.subtitleEnabled
          ? subOptions[0]?.url || workerRes?.subtitleUrl || ''
          : '';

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

          setServerGroup('direct');
          setServerIdx(preset.serverIdx);
          setEmbedSubLangOverride('');
          setAvailableMirrors(finalMirrors);
          setActiveMirrorId(primaryMirror.id);
          setAvailableSubtitles(subOptions);
          setActiveSubtitleId(subOptions[0]?.id || '');
          setActiveSubtitleLang(resolvedSubLang);
          setActiveDirectUrl(cleanExtractedVideo);
          setActiveSubtitleUrl(nextSubUrl);
          setDirectUrlInput(cleanExtractedVideo);
          setSubtitleUrlInput(nextSubUrl);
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
            subtitleUrl: nextSubUrl,
            season: targetSeason,
            episode: targetEp,
          });
          return;
        }

        setAvailableMirrors([]);
        setActiveMirrorId('');
        setAvailableSubtitles(subOptions);
        setActiveSubtitleId(subOptions[0]?.id || '');
        setActiveSubtitleLang(resolvedSubLang);
        if (nextSubUrl) {
          setActiveSubtitleUrl(nextSubUrl);
          setSubtitleUrlInput(nextSubUrl);
        }

        if (opts.allowFallback && preset.modeKey !== 'sub-ar-pro') {
          const requestedId =
            workerRes?.fallbackProviderId ||
            getDefaultFallbackProviderId(preset.modeKey, Boolean(imdbId));
          const requestedLoc = getProviderLocation(requestedId);
          const resolvedProv =
            requestedLoc.provider.requiresImdb && !imdbId
              ? getProviderById('vimeus-es')
              : requestedLoc.provider;
          const loc = getProviderLocation(resolvedProv.id);

          let fallbackUrl = resolveProviderUrl(
            loc.provider,
            tipo,
            tmdbId,
            targetSeason,
            targetEp,
            imdbId
          );
          if (isArabicPresetMode(preset.modeKey) && loc.provider.id === 'vidsrc-sh') {
            setEmbedSubLangOverride('ar');
            fallbackUrl = fallbackUrl.replace('ds_lang=es', 'ds_lang=ar');
          } else {
            setEmbedSubLangOverride('');
          }

          setActiveDirectUrl('');
          setDirectUrlInput('');
          setServerGroup(loc.serverGroup);
          setServerIdx(loc.serverIdx);
          setAutoFallbackNotice(
            `Sin enlace HTML5 directo disponible ahora para este título; reproduciendo respaldo ${loc.provider.nombre} automáticamente.`
          );

          broadcastRoomUpdate({
            isPlaying: true,
            positionSeconds: displayClockSec,
            durationSeconds,
            serverGroup: loc.serverGroup,
            serverIdx: loc.serverIdx,
            serverLabel: loc.provider.nombre,
            serverUrl: fallbackUrl,
            subtitleUrl: nextSubUrl,
            season: targetSeason,
            episode: targetEp,
          });
        } else if (preset.modeKey === 'sub-ar-pro') {
          setActiveDirectUrl('');
          setDirectUrlInput('');
          setServerGroup('direct');
          setServerIdx(preset.serverIdx);
          setAutoFallbackNotice(
            'No se pudo extraer un stream HTML5 directo sin anuncios en este intento. Pulsa Reintentar HTML5 (no se abrirán embeds con anuncios).'
          );
        }
      } finally {
        if (extractReqSeqRef.current === reqId) {
          setResolvingWorkerPreset(false);
        }
      }
    },
    [tmdbId, tipo, temporada, episodio, imdbId, displayClockSec, durationSeconds, titulo, originalLanguage, canPlay]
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

  rotateToNextMirrorRef.current = (failedUrl: string, reason: 'hls' | 'video' | 'slow') => {
    clearStreamWatchdogs();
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
      const nextSub = activeHtml5Preset.subtitleEnabled
        ? sanitizeHttpUrl(nextMirror.subtitleUrl || activeSubtitleUrlRef.current)
        : '';
      desiredResumeSecRef.current = displayClockSecRef.current;
      setActiveMirrorId(nextMirror.id);
      setActiveDirectUrl(nextUrl);
      setDirectUrlInput(nextUrl);
      if (nextSub) {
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
        positionSeconds: displayClockSecRef.current,
        durationSeconds: latestSyncStateRef.current.durationSeconds,
        serverGroup: 'direct',
        serverIdx: activeHtml5Preset.serverIdx,
        serverLabel: activeHtml5Preset.nombre,
        serverUrl: nextUrl,
        subtitleUrl: nextSub,
      });
      return;
    }

    if (activeHtml5Preset.modeKey === 'sub-ar-pro') {
      setActiveDirectUrl('');
      setDirectUrlInput('');
      setServerGroup('direct');
      setServerIdx(activeHtml5Preset.serverIdx);
      setAutoFallbackNotice(
        'Los espejos HTML5 sin anuncios fallaron al cargar este título. Pulsa Reintentar extracción o prueba otro espejo.'
      );
      return;
    }

    const fallbackId = getDefaultFallbackProviderId(
      activeHtml5Preset.modeKey,
      Boolean(imdbId)
    );
    const loc = getProviderLocation(fallbackId);
    setActiveDirectUrl('');
    setDirectUrlInput('');
    setServerGroup(loc.serverGroup);
    setServerIdx(loc.serverIdx);
    setAutoFallbackNotice(
      reason === 'hls'
        ? `El stream HTML5 no respondió; reproduciendo respaldo ${loc.provider.nombre} automáticamente.`
        : `El enlace directo HTML5 falló; reproduciendo respaldo ${loc.provider.nombre} automáticamente.`
    );
  };

  // Automatically extract stream when opening or entering an HTML5 room without stream URL
  useEffect(() => {
    if (!isOpen || !tmdbId || roomFull || roomNotFound || !canPlay) return;
    if (serverGroup !== 'direct' || activeDirectUrl) return;
    if (isWatchRoom && !roomDoc) return;
    // Wait briefly for IMDb ID resolution so OpenSubtitles & Embed69 extract accurately
    if (!imdbId && imdbLoading) return;

    const reqKey = `${tmdbId}_${tipo}_${temporada}_${episodio}_${serverIdx}_${imdbId}_${roomId || 'solo'}`;
    if (autoExtractKeyRef.current === reqKey) return;
    autoExtractKeyRef.current = reqKey;

    void extractHtml5Preset(serverIdx, { allowFallback: true });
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
    extractHtml5Preset,
  ]);

  // Select one of the 6 HTML5 Watch2Together servers (Sub ES / Sub AR / 3x Dub ES / Árabe Pro)
  const handleSelectHtml5Preset = async (presetIdx: number) => {
    if (!canPlay) {
      onOpenPremium();
      return;
    }
    const preset = getHtml5PresetByIdx(presetIdx);
    setServerGroup('direct');
    setServerIdx(preset.serverIdx);
    setAutoFallbackNotice('');
    setEmbedSubLangOverride(isArabicPresetMode(preset.modeKey) ? 'ar' : '');
    failedMirrorUrlsRef.current.clear();
    resumeAppliedRef.current = false;

    const cached = presetStreams[preset.serverIdx];
    const cleanCached = sanitizeDirectStreamUrl(cached?.videoUrl || '');
    if (cleanCached) {
      const nextSub = preset.subtitleEnabled ? cached.subtitleUrl : '';
      const cachedMirrors = cached.mirrors || [];
      const cachedSubs = preset.subtitleEnabled ? cached.subtitleMirrors || [] : [];
      setAvailableMirrors(cachedMirrors);
      setAvailableSubtitles(cachedSubs);
      setActiveSubtitleId(cachedSubs[0]?.id || '');
      setActiveSubtitleLang(cached.subtitleLang || (isArabicPresetMode(preset.modeKey) ? 'ar' : 'es'));
      const matched = cachedMirrors.find(
        (m) => sanitizeDirectStreamUrl(m.videoUrl) === cleanCached
      );
      setActiveMirrorId(matched?.id || cachedMirrors[0]?.id || '');
      setActiveDirectUrl(cleanCached);
      setActiveSubtitleUrl(nextSub);
      setDirectUrlInput(cleanCached);
      setSubtitleUrlInput(nextSub);
      broadcastRoomUpdate({
        isPlaying,
        positionSeconds: displayClockSec,
        durationSeconds,
        serverGroup: 'direct',
        serverIdx: preset.serverIdx,
        serverLabel: preset.nombre,
        serverUrl: cleanCached,
        subtitleUrl: nextSub,
      });
      return;
    }

    setAvailableMirrors([]);
    setActiveMirrorId('');
    setAvailableSubtitles([]);
    setActiveSubtitleId('');
    setActiveSpanishMirrorUrl('');
    setActiveSpanishMirrorLabel('');
    setActiveDirectUrl('');
    autoExtractKeyRef.current = `${tmdbId}_${tipo}_${temporada}_${episodio}_${preset.serverIdx}_${imdbId}_${roomId || 'solo'}`;
    await extractHtml5Preset(preset.serverIdx, { allowFallback: true });
  };

  const handleSelectHtml5Subtitle = (sub: Html5SubtitleOption) => {
    const cleanSub = sanitizeHttpUrl(sub.url);
    if (!cleanSub) return;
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

  const handleSelectHtml5Mirror = (mirror: Html5MirrorOption) => {
    const nextUrl = sanitizeDirectStreamUrl(mirror.videoUrl);
    if (!nextUrl) return;
    clearStreamWatchdogs();
    failedMirrorUrlsRef.current.delete(nextUrl);
    desiredResumeSecRef.current = displayClockSecRef.current;
    const preset = activeHtml5Preset;
    const nextSub = preset.subtitleEnabled
      ? sanitizeHttpUrl(mirror.subtitleUrl || activeSubtitleUrl)
      : '';
    setServerGroup('direct');
    setActiveMirrorId(mirror.id);
    setActiveSpanishMirrorUrl('');
    setActiveSpanishMirrorLabel('');
    setActiveDirectUrl(nextUrl);
    setDirectUrlInput(nextUrl);
    if (nextSub) {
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
      positionSeconds: displayClockSec,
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
    const safeSub = activeHtml5Preset.subtitleEnabled ? sanitizeHttpUrl(subtitleUrlInput) : '';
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
    setActiveSubtitleUrl(safeSub);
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
    const path = tipo === 'tv' ? `/tv/${tmdbId}/${temporada}/${episodio}` : `/movie/${tmdbId}`;
    const link = `${window.location.origin}${path}`;
    try {
      await navigator.clipboard.writeText(link);
      onNotify('Enlace exacto copiado. Quien lo abra verá este título en español.', 'success');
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

      {/* Main Content: Video Stage + Optional Watch2Together Side Panel */}
      <div className={`flex-1 grid ${isWatchRoom ? 'grid-cols-1 lg:grid-cols-12' : 'grid-cols-1'}`}>
        <div className={`${isWatchRoom ? 'lg:col-span-9' : ''} flex flex-col`}>
          {/* Player Stage (Fullscreen target for both HTML5 and Embed iframes) */}
          <div
            ref={stageRef}
            className="relative w-full bg-black h-[46vh] min-h-[270px] sm:h-[58vh] lg:h-[62vh]"
          >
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

                {/* Right: Bold Orange Premium Card (matches screenshot reference) */}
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
                  ref={videoRef}
                  controls
                  playsInline
                  crossOrigin="anonymous"
                  onLoadedMetadata={(e) => {
                    const vid = e.currentTarget;
                    if (vid.duration && Number.isFinite(vid.duration)) {
                      setDurationSeconds(vid.duration);
                    }
                    if (vid.videoHeight > 0 && hlsQualities.length === 0) {
                      setDetectedQualityLabel(
                        vid.videoHeight >= 2160 ? '4K UHD' : `${vid.videoHeight}p HD`
                      );
                    }
                    const liveRoomTarget = roomDoc
                      ? roomDoc.positionSeconds +
                        (roomDoc.isPlaying
                          ? Math.max(
                              0,
                              (Date.now() - (roomDoc.playbackUpdatedAtMs || Date.now())) / 1000
                            )
                          : 0)
                      : desiredResumeSecRef.current;
                    if (!resumeAppliedRef.current) {
                      resumeAppliedRef.current = true;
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
                >
                  {resolvedTrackSrc && activeHtml5Preset.subtitleEnabled && (
                    <track
                      key={`${activeHtml5Preset.id}_${activeSubtitleId}_${resolvedTrackSrc}`}
                      kind="subtitles"
                      src={resolvedTrackSrc}
                      srcLang={activeHtml5Preset.modeKey === 'sub-es' ? 'es' : activeSubtitleLang}
                      label={
                        activeHtml5Preset.modeKey === 'sub-es'
                          ? 'Español'
                          : activeSubtitleLang === 'ar'
                            ? 'العربية (Árabe)'
                            : 'Español (Respaldo)'
                      }
                      onError={() => {
                        const nextSub = availableSubtitles.find((s) => s.id !== activeSubtitleId);
                        if (nextSub) handleSelectHtml5Subtitle(nextSub);
                      }}
                      default
                    />
                  )}
                </video>

                {needsUnmuteTap && (
                  <button
                    type="button"
                    onClick={() => {
                      if (videoRef.current) {
                        videoRef.current.muted = false;
                        setNeedsUnmuteTap(false);
                      }
                    }}
                    className="absolute bottom-14 right-4 z-10 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#e50914] hover:bg-red-600 text-white text-xs font-bold shadow-xl"
                  >
                    <Volume2 className="w-4 h-4" />
                    <span>Activar sonido (sincronizado)</span>
                  </button>
                )}
              </>
            ) : serverGroup === 'direct' && !activeDirectUrl ? (
              <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-gradient-to-b from-[#12131d] to-black space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-[#e50914]/20 border border-[#e50914]/40 flex items-center justify-center">
                  {resolvingWorkerPreset ? (
                    <Loader2 className="w-6 h-6 text-[#e50914] animate-spin" />
                  ) : (
                    <Film className="w-6 h-6 text-[#e50914]" />
                  )}
                </div>
                <div className="space-y-1.5 max-w-lg">
                  <p className="text-sm sm:text-base font-bold text-white">
                    {activeHtml5Preset.nombre}
                  </p>
                  <p className="text-xs text-zinc-400">
                    {resolvingWorkerPreset
                      ? 'Extrayendo automáticamente el stream HTML5 de máxima calidad y subtítulos...'
                      : 'No se pudo obtener el stream HTML5 directo automáticamente.'}
                  </p>
                </div>
                {!resolvingWorkerPreset && (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        autoExtractKeyRef.current = '';
                        void extractHtml5Preset(serverIdx, {
                          allowFallback: activeHtml5Preset.modeKey !== 'sub-ar-pro',
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#e50914] hover:bg-red-600 text-white text-xs font-bold transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Reintentar extracción</span>
                    </button>
                    {activeHtml5Preset.modeKey !== 'sub-ar-pro' && (
                      <button
                        type="button"
                        onClick={() =>
                          handleSelectEmbedServer(
                            getDefaultFallbackProviderId(
                              activeHtml5Preset.modeKey,
                              Boolean(imdbId)
                            )
                          )
                        }
                        className="px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 text-black text-xs font-bold transition-colors"
                      >
                        Abrir respaldo Embed
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : activeIframeUrl ? (
              <iframe
                src={activeIframeUrl}
                title={`Reproductor ${titulo}`}
                className="w-full h-full border-0"
                allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                referrerPolicy="origin"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-sm text-zinc-400">
                {imdbLoading
                  ? 'Buscando servidor doblado al español...'
                  : 'Selecciona un reproductor HTML5 o embed debajo.'}
              </div>
            )}
          </div>

          {/* Synchronized Playback Controls Bar */}
          <div className={`bg-[#11121a] border-t border-white/10 px-4 sm:px-6 py-3 space-y-2.5 ${!canPlay ? 'opacity-45 pointer-events-none select-none' : ''}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <button
                  type="button"
                  data-tv-default="true"
                  onClick={handleTogglePlayPause}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white hover:bg-zinc-200 text-black text-xs font-bold transition-colors whitespace-nowrap"
                >
                  {isPlaying ? (
                    <Pause className="w-3.5 h-3.5" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current" />
                  )}
                  <span>{isPlaying ? 'Pausar' : 'Reanudar'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSeekDelta(-300)}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-semibold font-mono-nums transition-colors"
                >
                  -5 min
                </button>
                <button
                  type="button"
                  onClick={() => handleSeekDelta(-10)}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-semibold font-mono-nums transition-colors"
                >
                  -10s
                </button>
                <button
                  type="button"
                  onClick={() => handleSeekDelta(-5)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white text-xs font-bold font-mono-nums border border-white/10 transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>-5s</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSeekDelta(5)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#e50914] hover:bg-red-600 text-white text-xs font-bold font-mono-nums transition-colors"
                >
                  <span>+5s</span>
                  <RotateCw className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSeekDelta(10)}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-semibold font-mono-nums transition-colors"
                >
                  +10s
                </button>
                <button
                  type="button"
                  onClick={() => handleSeekDelta(300)}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-semibold font-mono-nums transition-colors"
                >
                  +5 min
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {hlsAudioTracks.length > 1 && serverGroup === 'direct' && (
                  <select
                    aria-label="Idioma de audio"
                    value={selectedAudioTrack}
                    onChange={(e) => {
                      const trackId = Number(e.target.value);
                      setSelectedAudioTrack(trackId);
                      if (hlsRef.current) {
                        hlsRef.current.audioTrack = trackId;
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-white/15 text-xs text-white font-semibold focus:outline-none"
                  >
                    {hlsAudioTracks.map((tr) => (
                      <option key={tr.id} value={tr.id}>
                        Audio: {tr.label}
                      </option>
                    ))}
                  </select>
                )}

                {hlsQualities.length > 0 && serverGroup === 'direct' && (
                  <select
                    aria-label="Calidad de vídeo"
                    value={selectedHlsLevel}
                    onChange={(e) => {
                      const lvl = Number(e.target.value);
                      setSelectedHlsLevel(lvl);
                      if (hlsRef.current) {
                        hlsRef.current.currentLevel = lvl;
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-white/15 text-xs text-white font-semibold focus:outline-none"
                  >
                    <option value={-1}>Calidad Auto (Máx.)</option>
                    {hlsQualities.map((q) => (
                      <option key={q.levelIndex} value={q.levelIndex}>
                        {q.label}
                      </option>
                    ))}
                  </select>
                )}

                <span className="font-mono-nums text-xs sm:text-sm font-semibold text-white">
                  {formatClock(displayClockSec)}
                  {durationSeconds > 0 ? ` / ${formatClock(durationSeconds)}` : ''}
                </span>

                {roomId && (
                  <>
                    <button
                      type="button"
                      onClick={handleManualResync}
                      title="Resincronizar al segundo de la sala"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Resincronizar</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyRoomLink}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Copiar enlace</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Interactive Timeline Bar */}
            <input
              type="range"
              aria-label="Posición sincronizada de reproducción"
              min={0}
              max={effectiveMaxDur}
              value={Math.min(effectiveMaxDur, Math.floor(displayClockSec))}
              onChange={(e) => handleSeekAbsolute(Number(e.target.value))}
              className="w-full accent-[#e50914] cursor-pointer h-1.5"
            />
          </div>

          {/* 6 Dedicated HTML5 Synced Servers + Embed Fallback Panel */}
          <div className={`bg-[#0c0d14] border-t border-white/10 px-4 sm:px-6 py-4 space-y-4 ${!canPlay ? 'opacity-50 pointer-events-none select-none' : ''}`}>
            {/* 6 HTML5 Watch2Together Servers */}
            <div
              ref={serversSectionRef}
              className="rounded-2xl border border-[#e50914]/35 bg-gradient-to-br from-[#17121c] to-[#11131d] p-3.5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Captions className="w-4 h-4 text-[#e50914]" />
                  <h3 className="text-xs sm:text-sm font-bold text-white">
                    6 Reproductores HTML5 Sincronizados · Máxima Calidad
                  </h3>
                </div>
                <span className="text-[11px] text-emerald-300 font-medium">
                  Sin anuncios · Play / Pausa / +5s exactos hasta 10 personas
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2">
                {HTML5_PRESETS.map((preset) => {
                  const isActive =
                    serverGroup === 'direct' && serverIdx === preset.serverIdx;
                  const isArabicPro = preset.modeKey === 'sub-ar-pro';
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectHtml5Preset(preset.serverIdx)}
                      className={`text-left p-3 rounded-xl border transition-all ${
                        isActive
                          ? 'bg-[#e50914] border-red-400 text-white shadow-lg shadow-red-950/40'
                          : isArabicPro
                            ? 'bg-[#121f22] hover:bg-[#18292d] border-emerald-400/35 text-zinc-100'
                            : 'bg-[#171a26] hover:bg-[#1e2233] border-white/10 text-zinc-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold">{preset.shortLabel}</span>
                        <span
                          className={`text-[10px] font-mono-nums px-1.5 py-0.5 rounded shrink-0 ${
                            isActive
                              ? 'bg-black/30 text-white'
                              : isArabicPro
                                ? 'bg-emerald-500/20 text-emerald-200'
                                : 'bg-black/40 text-zinc-300'
                          }`}
                        >
                          {preset.langTag}
                        </span>
                      </div>
                      <p
                        className={`text-[11px] mt-1 line-clamp-2 ${
                          isActive ? 'text-white/90' : 'text-zinc-400'
                        }`}
                      >
                        {preset.description}
                      </p>
                    </button>
                  );
                })}
              </div>

              {serverGroup === 'direct' && availableMirrors.length > 0 && (
                <div className="space-y-2 rounded-xl bg-black/35 border border-white/10 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-emerald-300">
                      {isDubPreset(activeHtml5Preset.modeKey)
                        ? `Espejos verificados en Español (${availableMirrors.length})`
                        : `Espejos HTML5 verificados (${availableMirrors.length})`}
                    </span>
                    <span className="text-[11px] text-zinc-400">
                      Cambio automático si un espejo tarda o se traba
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {availableMirrors.map((mirror) => {
                      const active = activeMirrorId === mirror.id;
                      const cleanUrl = sanitizeDirectStreamUrl(mirror.videoUrl);
                      const wasSkipped = Boolean(
                        cleanUrl && failedMirrorUrlsRef.current.has(cleanUrl) && !active
                      );
                      return (
                        <button
                          key={mirror.id}
                          type="button"
                          onClick={() => handleSelectHtml5Mirror(mirror)}
                          className={`inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                            active
                              ? 'bg-emerald-500 border-emerald-300 text-black'
                              : wasSkipped
                                ? 'bg-[#171923] hover:bg-[#222637] border-red-400/25 text-zinc-400 opacity-70'
                                : 'bg-[#1b2030] hover:bg-[#252b40] border-white/10 text-zinc-100'
                          }`}
                        >
                          <span>{mirror.label}</span>
                          {typeof mirror.latencyMs === 'number' && (
                            <span
                              className={`font-mono-nums text-[10px] ${
                                active ? 'text-black/75' : 'text-zinc-400'
                              }`}
                            >
                              {mirror.latencyMs}ms
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {activeHtml5Preset.subtitleEnabled && availableSubtitles.length > 0 && (
                    <div className="pt-2 border-t border-white/10 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-semibold text-zinc-300 mr-1">
                        {activeSubtitleLang === 'ar'
                          ? 'Subtítulos Árabes:'
                          : 'Subtítulos Español (respaldo):'}
                      </span>
                      {availableSubtitles.map((sub) => {
                        const isActiveSub = activeSubtitleId === sub.id;
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => handleSelectHtml5Subtitle(sub)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                              isActiveSub
                                ? 'bg-white text-black border-white'
                                : 'bg-[#171923] hover:bg-[#222637] border-white/10 text-zinc-200'
                            }`}
                          >
                            {sub.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {autoFallbackNotice && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-400/25 text-xs text-amber-200">
                  <span>{autoFallbackNotice}</span>
                  <button
                    type="button"
                    onClick={() => handleSelectHtml5Preset(serverGroup === 'direct' ? serverIdx : 0)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 text-amber-100 font-semibold whitespace-nowrap"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Reintentar HTML5</span>
                  </button>
                </div>
              )}

              {/* Collapsible Optional Manual Stream + Subtitle URL Override */}
              <div className="pt-0.5">
                <button
                  type="button"
                  onClick={() => setShowManualDirectForm((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-400 hover:text-zinc-200 transition-colors"
                >
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      showManualDirectForm ? 'rotate-180' : ''
                    }`}
                  />
                  <span>Enlace directo o subtítulo personalizado (opcional)</span>
                </button>

                {showManualDirectForm && (
                  <form
                    onSubmit={handleLoadDirectVideo}
                    className="grid grid-cols-1 md:grid-cols-12 gap-2 pt-2.5"
                  >
                    <div
                      className={`${
                        activeHtml5Preset.subtitleEnabled ? 'md:col-span-6' : 'md:col-span-9'
                      } flex items-center gap-1.5`}
                    >
                      <input
                        ref={directUrlInputRef}
                        type="url"
                        aria-label="URL del vídeo HTML5"
                        value={directUrlInput}
                        onChange={(e) => setDirectUrlInput(e.target.value)}
                        placeholder="URL del vídeo HTML5 (.mp4, .m3u8 HLS o .webm)..."
                        className="flex-1 min-w-0 px-3.5 py-2 rounded-xl bg-zinc-900 border border-white/15 text-xs text-white placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-white/30"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          directUrlInputRef.current &&
                          openVirtualKeyboardForElement(directUrlInputRef.current)
                        }
                        aria-label="Teclado en pantalla para URL del vídeo"
                        title="Teclado en pantalla"
                        className="w-9 h-9 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-200 flex items-center justify-center shrink-0"
                      >
                        <Keyboard className="w-4 h-4" />
                      </button>
                    </div>
                    {activeHtml5Preset.subtitleEnabled && (
                      <div className="md:col-span-4 flex items-center gap-1.5">
                        <input
                          ref={subtitleUrlInputRef}
                          type="url"
                          aria-label="URL subtítulos personalizados"
                          value={subtitleUrlInput}
                          onChange={(e) => setSubtitleUrlInput(e.target.value)}
                          placeholder={
                            isArabicPresetMode(activeHtml5Preset.modeKey)
                              ? 'URL subtítulos Árabe (.vtt / .srt) opcional...'
                              : 'URL subtítulos Español (.vtt / .srt) opcional...'
                          }
                          className="flex-1 min-w-0 px-3.5 py-2 rounded-xl bg-zinc-900 border border-white/15 text-xs text-white placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-white/30"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            subtitleUrlInputRef.current &&
                            openVirtualKeyboardForElement(subtitleUrlInputRef.current)
                          }
                          aria-label="Teclado en pantalla para URL de subtítulos"
                          title="Teclado en pantalla"
                          className="w-9 h-9 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-200 flex items-center justify-center shrink-0"
                        >
                          <Keyboard className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                    <button
                      type="submit"
                      className={`${
                        activeHtml5Preset.subtitleEnabled ? 'md:col-span-2' : 'md:col-span-3'
                      } px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 text-xs font-bold text-black whitespace-nowrap transition-colors`}
                    >
                      Cargar HTML5
                    </button>
                  </form>
                )}
              </div>
            </div>

            {/* Alternative Embed Servers */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-xl border border-emerald-500/30 bg-[#121622]/90 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-emerald-300">
                    Servidores Doblados al Español (Latino / Castellano)
                  </span>
                  <span className="text-[11px] text-emerald-400/90">
                    Solo español real verificado
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {dubProviders.map((prov) => {
                    const active =
                      serverGroup !== 'direct' &&
                      !activeSpanishMirrorUrl &&
                      activeProvider?.id === prov.id;
                    return (
                      <button
                        key={prov.id}
                        type="button"
                        onClick={() => handleSelectEmbedServer(prov.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-[#e50914] border border-red-400/60 text-white'
                            : 'bg-[#1b2030] hover:bg-[#252b40] border border-white/10 text-zinc-200'
                        }`}
                      >
                        <span>{prov.nombre}</span>
                        <span className="text-[10px] opacity-80">{prov.langTag}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Live verified LAT / ESP mirrors decrypted from Embed69 + Xupalace + Vimeus + PelisPlusHD */}
                <div className="pt-1 border-t border-white/10 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-medium text-zinc-300">
                      {loadingSpanishMirrors
                        ? 'Verificando espejos reales en español...'
                        : spanishMirrors.length > 0
                          ? `Espejos directos LAT / ESP (${filteredSpanishMirrors.length}/${spanishMirrors.length})`
                          : 'No se encontraron espejos extra para este título todavía.'}
                    </span>
                    <div className="flex items-center gap-1">
                      {loadingSpanishMirrors ? (
                        <Loader2 className="w-3.5 h-3.5 text-emerald-300 animate-spin" />
                      ) : spanishMirrors.length > 0 ? (
                        (['ALL', 'LAT', 'ESP'] as const).map((langOpt) => (
                          <button
                            key={langOpt}
                            type="button"
                            onClick={() => setSpanishLangFilter(langOpt)}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold transition-colors ${
                              spanishLangFilter === langOpt
                                ? 'bg-emerald-500 text-black'
                                : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300'
                            }`}
                          >
                            {langOpt === 'ALL' ? 'Todos' : langOpt === 'LAT' ? 'Latino' : 'Castellano'}
                          </button>
                        ))
                      ) : null}
                    </div>
                  </div>
                  {filteredSpanishMirrors.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {filteredSpanishMirrors.map((mirror) => {
                        const active =
                          serverGroup !== 'direct' &&
                          activeSpanishMirrorUrl === mirror.embedUrl;
                        return (
                          <button
                            key={mirror.id}
                            type="button"
                            onClick={() => handleSelectSpanishMirror(mirror)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                              active
                                ? 'bg-emerald-500 border-emerald-300 text-black'
                                : 'bg-[#161c2c] hover:bg-[#212a40] border-emerald-500/25 text-zinc-100'
                            }`}
                          >
                            <span>{mirror.label}</span>
                            <span
                              className={`text-[9px] font-mono-nums px-1 py-0.5 rounded ${
                                active
                                  ? 'bg-black/20 text-black'
                                  : mirror.lang === 'ESP'
                                    ? 'bg-amber-500/20 text-amber-200'
                                    : 'bg-emerald-500/20 text-emerald-200'
                              }`}
                            >
                              {mirror.lang}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-indigo-400/25 bg-[#121622]/90 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-indigo-300">
                    Servidores Embed Subtitulados (VO / SUB)
                  </span>
                  <span className="text-[11px] text-indigo-300/80">Sub Español · VOSE</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {subProviders.map((prov) => {
                    const active = serverGroup !== 'direct' && activeProvider?.id === prov.id;
                    return (
                      <button
                        key={prov.id}
                        type="button"
                        onClick={() => handleSelectEmbedServer(prov.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-[#e50914] border border-red-400/60 text-white'
                            : 'bg-[#1b2030] hover:bg-[#252b40] border border-white/10 text-zinc-200'
                        }`}
                      >
                        <span>{prov.nombre}</span>
                        <span className="text-[10px] opacity-80">{prov.langTag}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* TV Episode Pills */}
            {tipo === 'tv' && episodes.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1">
                {episodes.map((ep) => {
                  const epNum = ep.episode_number;
                  const active = epNum === episodio;
                  return (
                    <button
                      key={epNum}
                      type="button"
                      onClick={() => {
                        setEpisodio(epNum);
                        setSpanishMirrors([]);
                        setActiveSpanishMirrorUrl('');
                        setActiveSpanishMirrorLabel('');
                        onEpisodeUrlChange?.(temporada, epNum);
                        if (serverGroup === 'direct') {
                          setPresetStreams({});
                          setAvailableMirrors([]);
                          setActiveMirrorId('');
                          failedMirrorUrlsRef.current.clear();
                          setActiveDirectUrl('');
                          autoExtractKeyRef.current = '';
                          void extractHtml5Preset(serverIdx, {
                            allowFallback: true,
                            seasonOverride: temporada,
                            episodeOverride: epNum,
                          });
                        } else {
                          broadcastRoomUpdate({
                            isPlaying,
                            positionSeconds: 0,
                            durationSeconds: 0,
                            season: temporada,
                            episode: epNum,
                          });
                        }
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs font-mono-nums shrink-0 ${
                        active
                          ? 'bg-white text-black font-bold'
                          : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                      }`}
                    >
                      E{epNum}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Watch2Together Side Panel */}
        {isWatchRoom && (
          <aside className="lg:col-span-3 bg-[#101118] border-t lg:border-t-0 lg:border-l border-white/10 flex flex-col h-[480px] lg:h-auto">
            {/* Participants + Mic */}
            <div className="p-4 border-b border-white/10 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#e50914]" />
                  <h3 className="text-xs font-bold text-white">
                    En sala ({participants.length} / {MAX_WATCH_ROOM_PARTICIPANTS})
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={handleToggleMic}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors ${
                    micActive
                      ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200'
                      : 'bg-zinc-800 hover:bg-zinc-700 border-white/10 text-zinc-300'
                  }`}
                >
                  {micActive ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                  <span>{micActive ? 'Micro ON' : 'Micro OFF'}</span>
                </button>
              </div>

              <div className="space-y-1.5 max-h-44 overflow-y-auto">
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

            {/* Room Chat */}
            <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5 min-h-[180px]">
              {roomMessages.length === 0 ? (
                <p className="text-center text-xs text-zinc-500 py-8">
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
          </aside>
        )}
      </div>
    </div>
  );
}
