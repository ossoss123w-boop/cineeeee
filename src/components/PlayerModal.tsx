import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import Peer, { type DataConnection, type MediaConnection } from 'peerjs';
import {
  ArrowLeft,
  Copy,
  Link2,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Send,
  Tv,
  Users,
} from 'lucide-react';
import {
  PROVEEDORES,
  findProviderByGroupAndIdx,
  getProviderById,
  getProviderLocation,
  resolveProviderUrl,
} from '../config/providers';
import { resolveImdbId, tmdbFetch } from '../config/tmdb';
import {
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
  MediaType,
  PlayerTarget,
  ServerGroup,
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
  apiKey: string;
  language: string;
  defaultProvider: string;
  onClose: () => void;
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
  serverGroup: ServerGroup;
  serverIdx: number;
  serverLabel: string;
  serverUrl: string;
  season: number;
  episode: number;
}

export function PlayerModal({
  target,
  roomId,
  user,
  profile,
  apiKey,
  language,
  defaultProvider,
  onClose,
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
    target?.directVideoUrl ? 'direct' : getProviderLocation(target?.preferredServerId || defaultProvider).serverGroup
  );
  const [serverIdx, setServerIdx] = useState<number>(() =>
    target?.directVideoUrl ? 0 : getProviderLocation(target?.preferredServerId || defaultProvider).serverIdx
  );
  const [directUrlInput, setDirectUrlInput] = useState<string>(target?.directVideoUrl || '');
  const [activeDirectUrl, setActiveDirectUrl] = useState<string>(target?.directVideoUrl || '');

  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [positionSeconds, setPositionSeconds] = useState<number>(target?.resumeSeconds || 0);
  const [durationSeconds, setDurationSeconds] = useState<number>(0);
  const [playbackUpdatedAtMs, setPlaybackUpdatedAtMs] = useState<number>(() => Date.now());
  const [displayClockSec, setDisplayClockSec] = useState<number>(target?.resumeSeconds || 0);

  // Watch2Together room state
  const [roomDoc, setRoomDoc] = useState<WatchRoomDoc | null>(null);
  const [roomNotFound, setRoomNotFound] = useState(false);
  const [participants, setParticipants] = useState<WatchRoomParticipant[]>([]);
  const [roomMessages, setRoomMessages] = useState<WatchRoomMessage[]>([]);
  const [roomChatText, setRoomChatText] = useState('');
  const [micActive, setMicActive] = useState(false);
  const [peerId, setPeerId] = useState('');

  // Refs for <video> and loop prevention
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const roomChatEndRef = useRef<HTMLDivElement | null>(null);
  const isApplyingRemoteSyncRef = useRef<boolean>(false);
  const remoteSyncTimerRef = useRef<number | null>(null);
  const lastLocalBroadcastMsRef = useRef<number>(0);
  const lastHistorySaveRef = useRef<number>(0);
  const resumeAppliedRef = useRef<boolean>(false);
  const peerRef = useRef<Peer | null>(null);
  const peerConnsRef = useRef<Map<string, DataConnection>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const audioCallsRef = useRef<Map<string, MediaConnection>>(new Map());
  const remoteAudioRefs = useRef<Map<string, HTMLAudioElement>>(new Map());

  // Sync local state when opening a new solo target
  useEffect(() => {
    if (!target || isWatchRoom) return;
    setTipo(target.tipo);
    setTmdbId(target.id);
    setTitulo(target.titulo);
    setImdbId(target.imdbId || '');
    setTemporada(target.temporada || 1);
    setEpisodio(target.episodio || 1);
    setEpisodes(target.episodes || []);
    const initialLoc = getProviderLocation(target.preferredServerId || defaultProvider);
    setServerGroup(target.directVideoUrl ? 'direct' : initialLoc.serverGroup);
    setServerIdx(target.directVideoUrl ? 0 : initialLoc.serverIdx);
    setActiveDirectUrl(sanitizeHttpUrl(target.directVideoUrl || ''));
    setDirectUrlInput(target.directVideoUrl || '');
    const startSec = Math.max(0, target.resumeSeconds || 0);
    setPositionSeconds(startSec);
    setDisplayClockSec(startSec);
    setPlaybackUpdatedAtMs(Date.now());
    setIsPlaying(Boolean(target.directVideoUrl));
    resumeAppliedRef.current = false;
  }, [target, isWatchRoom, defaultProvider]);

  // Resolve IMDb ID for Embed69
  useEffect(() => {
    if (!isOpen || !tmdbId || imdbId) return;
    let active = true;
    setImdbLoading(true);
    resolveImdbId(tipo, tmdbId, apiKey, language)
      .then((resolved) => {
        if (active && resolved) setImdbId(resolved);
      })
      .finally(() => {
        if (active) setImdbLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, tmdbId, tipo, imdbId, apiKey, language]);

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

  // Helper: mark remote sync flag (~450ms timeout) to avoid play/pause/seeked feedback loops
  const runWithRemoteSyncGuard = (fn: () => void) => {
    isApplyingRemoteSyncRef.current = true;
    if (remoteSyncTimerRef.current) window.clearTimeout(remoteSyncTimerRef.current);
    try {
      fn();
    } finally {
      remoteSyncTimerRef.current = window.setTimeout(() => {
        isApplyingRemoteSyncRef.current = false;
      }, 450);
    }
  };

  // Compute current active provider & URL
  const activeProvider = useMemo(() => {
    if (serverGroup === 'direct') return null;
    const prov = findProviderByGroupAndIdx(serverGroup, serverIdx);
    if (prov.requiresImdb && !imdbId && !imdbLoading) {
      return getProviderById('vidnest-es');
    }
    return prov;
  }, [serverGroup, serverIdx, imdbId, imdbLoading]);

  const activeIframeUrl = useMemo(() => {
    if (serverGroup === 'direct' || !activeProvider || !tmdbId) return '';
    if (activeProvider.requiresImdb && !imdbId) return '';
    return resolveProviderUrl(activeProvider, tipo, tmdbId, temporada, episodio, imdbId);
  }, [serverGroup, activeProvider, tmdbId, tipo, temporada, episodio, imdbId]);

  const activeServerLabel =
    serverGroup === 'direct'
      ? 'Stream Directo (<video>)'
      : activeProvider?.nombre || 'VidLink · Multi-Audio';

  // Apply remote Watch2Together state onto local state + <video>
  const applyRemoteRoomState = (remote: {
    isPlaying: boolean;
    positionSeconds: number;
    durationSeconds: number;
    playbackUpdatedAtMs: number;
    serverGroup: ServerGroup;
    serverIdx: number;
    serverUrl: string;
    season: number;
    episode: number;
  }) => {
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

    setServerGroup(remote.serverGroup);
    setServerIdx(remote.serverIdx);
    if (remote.serverGroup === 'direct' && remote.serverUrl) {
      setActiveDirectUrl(sanitizeHttpUrl(remote.serverUrl));
    }
    setTemporada(remote.season);
    setEpisodio(remote.episode);
    setIsPlaying(remote.isPlaying);
    setPositionSeconds(remote.positionSeconds);
    setDurationSeconds(remote.durationSeconds);
    setPlaybackUpdatedAtMs(remote.playbackUpdatedAtMs);
    setDisplayClockSec(targetSec);

    const videoEl = videoRef.current;
    if (videoEl && remote.serverGroup === 'direct') {
      runWithRemoteSyncGuard(() => {
        if (Math.abs(videoEl.currentTime - targetSec) > 1.2) {
          videoEl.currentTime = targetSec;
        }
        if (remote.isPlaying && videoEl.paused) {
          videoEl.play().catch(() => {});
        } else if (!remote.isPlaying && !videoEl.paused) {
          videoEl.pause();
        }
      });
    }
  };

  // Subscribe to Firestore Watch2Together room, participants & chat
  useEffect(() => {
    if (!roomId || !user || !user.emailVerified) return;
    setRoomNotFound(false);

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

      // Skip stale self-echoes when a newer local control update already ran
      if (
        room.lastUpdatedByUid === user.uid &&
        room.playbackUpdatedAtMs < lastLocalBroadcastMsRef.current
      ) {
        return;
      }

      applyRemoteRoomState({
        isPlaying: room.isPlaying,
        positionSeconds: room.positionSeconds,
        durationSeconds: room.durationSeconds,
        playbackUpdatedAtMs: room.playbackUpdatedAtMs,
        serverGroup: room.serverGroup,
        serverIdx: room.serverIdx,
        serverUrl: room.serverUrl,
        season: room.season,
        episode: room.episode,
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
      if (remoteSyncTimerRef.current) window.clearTimeout(remoteSyncTimerRef.current);
    };
  }, [roomId, user]);

  // Auto-scroll Watch2Together chat
  useEffect(() => {
    roomChatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [roomMessages.length]);

  // PeerJS initialization for Watch2Together backup sync + optional WebRTC voice
  useEffect(() => {
    if (!roomId || !user || !user.emailVerified) return;

    const safePeerId = `bymonta_${roomId}_${user.uid}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    const peer = new Peer(safePeerId);
    peerRef.current = peer;

    peer.on('open', (id) => {
      setPeerId(id);
      upsertWatchParticipant(roomId, {
        uid: user.uid,
        username: profile?.username || 'usuario',
        displayName: profile?.displayName || user.displayName || 'Usuario',
        photoUrl: profile?.photoUrl || user.photoURL || '',
        peerId: id,
        micActive: false,
      }).catch(() => {});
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

    return () => {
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

  // Connect PeerJS data channels to room participants
  useEffect(() => {
    const peer = peerRef.current;
    if (!peer || !peerId) return;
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
  }, [participants, peerId]);

  // Live synced clock tick every 1s
  useEffect(() => {
    if (!isOpen) return;
    const interval = window.setInterval(() => {
      if (serverGroup === 'direct' && videoRef.current) {
        setDisplayClockSec(videoRef.current.currentTime || 0);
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
  }, [isOpen, isPlaying, positionSeconds, playbackUpdatedAtMs, durationSeconds, serverGroup]);

  // Listen to postMessage events from compatible embed players (e.g. VidLink)
  useEffect(() => {
    if (!isOpen) return;
    const onMessage = (event: MessageEvent) => {
      if (!event.data || typeof event.data !== 'object') return;
      const payload = event.data as { type?: string; data?: { currentTime?: number; duration?: number; event?: string } };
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
      serverId: activeProvider?.id || 'direct',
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
    season?: number;
    episode?: number;
  }) => {
    const nowMs = Date.now();
    lastLocalBroadcastMsRef.current = nowMs;
    const nextGroup = patch.serverGroup ?? serverGroup;
    const nextIdx = patch.serverIdx ?? serverIdx;
    const nextSeason = patch.season ?? temporada;
    const nextEp = patch.episode ?? episodio;
    const nextUrl =
      patch.serverUrl ?? (nextGroup === 'direct' ? activeDirectUrl : activeIframeUrl);
    const nextLabel = patch.serverLabel ?? activeServerLabel;

    setIsPlaying(patch.isPlaying);
    setPositionSeconds(patch.positionSeconds);
    setDurationSeconds(patch.durationSeconds);
    setPlaybackUpdatedAtMs(nowMs);
    setDisplayClockSec(patch.positionSeconds);

    if (roomId && user && user.emailVerified) {
      // PeerJS instant broadcast
      const peerMsg: PeerSyncPayload = {
        kind: 'sync',
        isPlaying: patch.isPlaying,
        positionSeconds: patch.positionSeconds,
        durationSeconds: patch.durationSeconds,
        playbackUpdatedAtMs: nowMs,
        serverGroup: nextGroup,
        serverIdx: nextIdx,
        serverLabel: nextLabel,
        serverUrl: nextUrl,
        season: nextSeason,
        episode: nextEp,
      };
      peerConnsRef.current.forEach((conn) => {
        if (conn.open) conn.send(peerMsg);
      });

      // Authoritative Firestore update
      try {
        await updateWatchRoomState(
          roomId,
          user.uid,
          profile?.displayName || user.displayName || 'Usuario',
          {
            isPlaying: patch.isPlaying,
            positionSeconds: patch.positionSeconds,
            durationSeconds: patch.durationSeconds,
            playbackUpdatedAtMs: nowMs,
            serverGroup: nextGroup,
            serverIdx: nextIdx,
            serverLabel: nextLabel,
            serverUrl: nextUrl,
            season: nextSeason,
            episode: nextEp,
          }
        );
      } catch (err) {
        onNotify(translateFirebaseError(err), 'warning');
      }
    }
  };

  const handleTogglePlayPause = () => {
    const nextPlaying = !isPlaying;
    const cur =
      serverGroup === 'direct' && videoRef.current
        ? videoRef.current.currentTime
        : displayClockSec;
    const dur =
      serverGroup === 'direct' && videoRef.current
        ? videoRef.current.duration || durationSeconds
        : durationSeconds;

    if (serverGroup === 'direct' && videoRef.current) {
      runWithRemoteSyncGuard(() => {
        if (nextPlaying) videoRef.current?.play().catch(() => {});
        else videoRef.current?.pause();
      });
    }
    broadcastRoomUpdate({
      isPlaying: nextPlaying,
      positionSeconds: cur,
      durationSeconds: Number.isFinite(dur) ? dur : 0,
    });
    lastHistorySaveRef.current = 0;
    persistHistory(cur, Number.isFinite(dur) ? dur : 0);
  };

  const handleSeekAbsolute = (targetSec: number) => {
    const dur =
      serverGroup === 'direct' && videoRef.current
        ? videoRef.current.duration || durationSeconds
        : durationSeconds;
    const clamped = Math.max(0, dur > 0 ? Math.min(dur, targetSec) : targetSec);
    if (serverGroup === 'direct' && videoRef.current) {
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
  };

  const handleSeekDelta = (deltaSec: number) => {
    const base =
      serverGroup === 'direct' && videoRef.current
        ? videoRef.current.currentTime
        : displayClockSec;
    handleSeekAbsolute(base + deltaSec);
  };

  const handleSelectEmbedServer = (provId: string) => {
    const loc = getProviderLocation(provId);
    const nextUrl = resolveProviderUrl(loc.provider, tipo, tmdbId, temporada, episodio, imdbId);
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
    });
  };

  const handleLoadDirectVideo = (e: FormEvent) => {
    e.preventDefault();
    const safe = sanitizeHttpUrl(directUrlInput);
    if (!safe) {
      onNotify('Introduce una URL http:// o https:// válida de vídeo (.mp4 / .webm).', 'warning');
      return;
    }
    setServerGroup('direct');
    setServerIdx(0);
    setActiveDirectUrl(safe);
    resumeAppliedRef.current = false;
    broadcastRoomUpdate({
      isPlaying: false,
      positionSeconds: 0,
      durationSeconds: 0,
      serverGroup: 'direct',
      serverIdx: 0,
      serverLabel: 'Stream Directo (<video>)',
      serverUrl: safe,
    });
  };

  const handleCopyRoomLink = async () => {
    if (!roomId) return;
    const link = `${window.location.origin}${window.location.pathname}#watch/${roomId}`;
    try {
      await navigator.clipboard.writeText(link);
      onNotify('Enlace de sala Watch2Together copiado.', 'success');
    } catch {
      onNotify(`Comparte este código de sala: #watch/${roomId}`, 'default');
    }
  };

  const handleToggleMic = async () => {
    if (!roomId || !user) return;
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
    if (!roomId || !user || !roomChatText.trim()) return;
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
  const effectiveMaxDur = durationSeconds > 0 ? durationSeconds : Math.max(3600, displayClockSec + 60);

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
              {roomId ? ` · Sala ${roomId}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!roomId ? (
            <button
              type="button"
              onClick={() =>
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
                  positionSeconds: displayClockSec,
                  durationSeconds,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#e50914] hover:bg-red-600 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Tv className="w-3.5 h-3.5" />
              <span>Ver juntos</span>
            </button>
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
          {/* Player Stage */}
          <div className="relative w-full bg-black h-[46vh] min-h-[260px] sm:h-[58vh] lg:h-[62vh]">
            {roomNotFound ? (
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
              <video
                ref={videoRef}
                src={activeDirectUrl}
                controls
                playsInline
                onLoadedMetadata={(e) => {
                  const vid = e.currentTarget;
                  if (vid.duration && Number.isFinite(vid.duration)) {
                    setDurationSeconds(vid.duration);
                  }
                  const liveRoomTarget = roomDoc
                    ? roomDoc.positionSeconds +
                      (roomDoc.isPlaying
                        ? Math.max(0, (Date.now() - (roomDoc.playbackUpdatedAtMs || Date.now())) / 1000)
                        : 0)
                    : target?.resumeSeconds || 0;
                  if (!resumeAppliedRef.current) {
                    resumeAppliedRef.current = true;
                    runWithRemoteSyncGuard(() => {
                      if (liveRoomTarget > 0) {
                        vid.currentTime = liveRoomTarget;
                        setDisplayClockSec(liveRoomTarget);
                      }
                      if (roomDoc?.isPlaying && vid.paused) {
                        vid.play().catch(() => {});
                      }
                    });
                  }
                }}
                onPlay={(e) => {
                  if (isApplyingRemoteSyncRef.current) return;
                  const vid = e.currentTarget;
                  broadcastRoomUpdate({
                    isPlaying: true,
                    positionSeconds: vid.currentTime || 0,
                    durationSeconds: Number.isFinite(vid.duration) ? vid.duration : durationSeconds,
                  });
                }}
                onPause={(e) => {
                  if (isApplyingRemoteSyncRef.current) return;
                  const vid = e.currentTarget;
                  lastHistorySaveRef.current = 0;
                  persistHistory(vid.currentTime || 0, Number.isFinite(vid.duration) ? vid.duration : durationSeconds);
                  broadcastRoomUpdate({
                    isPlaying: false,
                    positionSeconds: vid.currentTime || 0,
                    durationSeconds: Number.isFinite(vid.duration) ? vid.duration : durationSeconds,
                  });
                }}
                onSeeked={(e) => {
                  if (isApplyingRemoteSyncRef.current) return;
                  const vid = e.currentTarget;
                  lastHistorySaveRef.current = 0;
                  persistHistory(vid.currentTime || 0, Number.isFinite(vid.duration) ? vid.duration : durationSeconds);
                  broadcastRoomUpdate({
                    isPlaying: !vid.paused,
                    positionSeconds: vid.currentTime || 0,
                    durationSeconds: Number.isFinite(vid.duration) ? vid.duration : durationSeconds,
                  });
                }}
                onTimeUpdate={(e) => {
                  const vid = e.currentTarget;
                  const cur = vid.currentTime || 0;
                  const dur = Number.isFinite(vid.duration) ? vid.duration : durationSeconds;
                  setDisplayClockSec(cur);
                  if (dur > 0) setDurationSeconds(dur);
                  persistHistory(cur, dur);
                }}
                className="w-full h-full bg-black object-contain"
              />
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
                  : 'Selecciona un servidor abajo o pega una URL directa <video>.'}
              </div>
            )}
          </div>

          {/* Synchronized Playback Controls Bar */}
          <div className="bg-[#11121a] border-t border-white/10 px-4 sm:px-6 py-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleTogglePlayPause}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white hover:bg-zinc-200 text-black text-xs font-bold transition-colors whitespace-nowrap"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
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
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-semibold font-mono-nums transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>-10s</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSeekDelta(10)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-semibold font-mono-nums transition-colors"
                >
                  <span>+10s</span>
                  <RotateCw className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSeekDelta(300)}
                  className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-semibold font-mono-nums transition-colors"
                >
                  +5 min
                </button>
              </div>

              <div className="flex items-center gap-3">
                <span className="font-mono-nums text-xs sm:text-sm font-semibold text-white">
                  {formatClock(displayClockSec)}
                  {durationSeconds > 0 ? ` / ${formatClock(durationSeconds)}` : ''}
                </span>
                {roomId && (
                  <button
                    type="button"
                    onClick={handleCopyRoomLink}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Copiar enlace</span>
                  </button>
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

          {/* Servers Panel (Dubbed Left / Subbed Right + Direct <video> Input) */}
          <div className="bg-[#0c0d14] border-t border-white/10 px-4 sm:px-6 py-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-xl border border-emerald-500/25 bg-[#121622]/90 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-emerald-300">Servidores Doblados (ES / LAT)</span>
                  <span className="text-[11px] text-emerald-400/80">Castellano · Latino</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {dubProviders.map((prov) => {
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

              <div className="rounded-xl border border-indigo-400/25 bg-[#121622]/90 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-indigo-300">Servidores Subtitulados (VO / SUB)</span>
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

            {/* Direct <video> Stream Bar (for MP4/WebM/Worker streams with exact second-by-second sync) */}
            <form onSubmit={handleLoadDirectVideo} className="flex flex-col sm:flex-row gap-2 pt-1">
              <input
                type="url"
                value={directUrlInput}
                onChange={(e) => setDirectUrlInput(e.target.value)}
                placeholder="URL directa HTML5 <video> (MP4/WebM/Worker) para sincronización exacta..."
                className="flex-1 px-3.5 py-2 rounded-xl bg-zinc-900 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-white/25"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-xs font-semibold text-white whitespace-nowrap"
              >
                Cargar &lt;video&gt; directo
              </button>
            </form>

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
                        broadcastRoomUpdate({
                          isPlaying,
                          positionSeconds: 0,
                          durationSeconds: 0,
                          season: temporada,
                          episode: epNum,
                        });
                      }}
                      className={`px-2.5 py-1 rounded-md text-xs font-mono-nums shrink-0 ${
                        active ? 'bg-white text-black font-bold' : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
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
                    En sala ({participants.length})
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

              <div className="space-y-1.5 max-h-36 overflow-y-auto">
                {participants.map((p) => (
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
                      <span className="text-[11px] font-semibold text-zinc-300">{msg.senderName}</span>
                      <p className="text-xs text-zinc-100 break-words">{msg.text}</p>
                    </div>
                  </div>
                ))
              )}
              <div ref={roomChatEndRef} />
            </div>

            <form onSubmit={handleSendRoomChat} className="p-3 border-t border-white/10 flex items-center gap-2">
              <input
                type="text"
                maxLength={1000}
                value={roomChatText}
                onChange={(e) => setRoomChatText(e.target.value)}
                placeholder="Chat de la sala..."
                className="flex-1 px-3 py-2 rounded-xl bg-zinc-900 border border-white/15 text-xs text-white placeholder-zinc-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!roomChatText.trim()}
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
