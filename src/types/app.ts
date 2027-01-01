export type MediaType = 'movie' | 'tv';
export type ServerGroup = 'dub' | 'sub' | 'direct';
export type ViewName = 'home' | 'movies' | 'tv' | 'anime' | 'discover' | 'mylist' | 'amigos' | 'watch';
export type LibraryTab = 'mylist' | 'favorites' | 'watchlist' | 'history';

export interface MediaItem {
  id: number;
  media_type?: MediaType;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  vote_average?: number;
  vote_count?: number;
  popularity?: number;
  release_date?: string;
  first_air_date?: string;
  original_language?: string;
  origin_country?: string[];
  genre_ids?: number[];
  imdb_id?: string;
  external_ids?: {
    imdb_id?: string | null;
  };
}

export interface SavedMediaItem {
  uid?: string;
  id: number;
  media_type: MediaType;
  title: string;
  poster_path: string;
  backdrop_path: string;
  vote_average: number;
  release_date: string;
  overview: string;
  original_language: string;
  addedAt?: unknown;
}

export interface WatchHistoryItem {
  uid?: string;
  id: number;
  media_type: MediaType;
  title: string;
  poster_path: string;
  backdrop_path: string;
  vote_average: number;
  release_date: string;
  lastSeason: number;
  lastEpisode: number;
  positionSeconds: number;
  durationSeconds: number;
  progressPercent: number;
  serverId: string;
  updatedAtMs?: number;
  updatedAt?: unknown;
}

export interface UserProfile {
  uid: string;
  email: string;
  username: string;
  usernameLower: string;
  displayName: string;
  photoUrl: string;
  bio: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PublicProfile {
  uid: string;
  username: string;
  usernameLower: string;
  displayName: string;
  photoUrl: string;
  bio: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type FriendRequestStatus = 'pending' | 'accepted' | 'rejected';

export interface FriendRequestDoc {
  pairId: string;
  participants: [string, string];
  fromUid: string;
  toUid: string;
  fromUsername: string;
  fromDisplayName: string;
  fromPhotoUrl: string;
  toUsername: string;
  toDisplayName: string;
  toPhotoUrl: string;
  status: FriendRequestStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PrivateChatMessage {
  id: string;
  chatId: string;
  participants: [string, string];
  senderUid: string;
  senderName: string;
  type: 'text' | 'watch_invite';
  text: string;
  roomId: string;
  movieTitle: string;
  mediaType: MediaType | '';
  tmdbId: number;
  posterPath: string;
  createdAt?: unknown;
}

export interface WatchRoomDoc {
  roomId: string;
  hostUid: string;
  hostName: string;
  title: string;
  mediaType: MediaType;
  tmdbId: number;
  imdbId: string;
  posterPath: string;
  season: number;
  episode: number;
  serverGroup: ServerGroup;
  serverIdx: number;
  serverLabel: string;
  serverUrl: string;
  subtitleUrl?: string;
  isPlaying: boolean;
  positionSeconds: number;
  durationSeconds: number;
  playbackUpdatedAtMs: number;
  syncSeq?: number;
  lastUpdatedByUid: string;
  lastUpdatedByName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WatchRoomParticipant {
  roomId: string;
  uid: string;
  username: string;
  displayName: string;
  photoUrl: string;
  peerId: string;
  micActive: boolean;
  joinedAt?: unknown;
  lastSeenAt?: unknown;
}

export interface WatchRoomMessage {
  id: string;
  roomId: string;
  senderUid: string;
  senderName: string;
  senderPhoto: string;
  text: string;
  createdAt?: unknown;
}

export interface EpisodeSummary {
  id?: number;
  episode_number: number;
  name?: string;
  overview?: string;
  runtime?: number;
  still_path?: string | null;
}

export interface ProviderConfig {
  id: string;
  nombre: string;
  category: ServerGroup;
  langTag: string;
  requiresImdb?: boolean;
  isDirectVideo?: boolean;
  getUrl: (
    tipo: MediaType,
    id: number,
    temporada?: number,
    episodio?: number,
    imdbId?: string,
    directStreamUrl?: string
  ) => string;
}

export type Html5ModeKey =
  | 'sub-es'
  | 'sub-ar'
  | 'sub-ar-pro'
  | 'dub-es'
  | 'dub-es-alt'
  | 'dub-es-multi';

export interface Html5MirrorOption {
  id: string;
  label: string;
  videoUrl: string;
  subtitleUrl: string;
  sourceName: string;
  lang: string;
  audioGroup?: AudioDubGroup;
  cleanRaw?: boolean;
  kind?: 'hls' | 'mp4';
  qualityLabel?: string;
  latencyMs?: number;
  directAccess?: boolean;
}

export type AudioDubGroup = 'orig' | 'es-lat' | 'es-cast';

export interface ResolvedAudioTrack {
  id: string;
  audio: AudioDubGroup;
  label: string;
  sourceName: string;
  quality: string;
  kind: 'hls' | 'mp4';
  streamUrl: string;
  subtitleUrl?: string;
  cleanRaw: boolean;
  directAccess?: boolean;
  latencyMs?: number;
}

export interface ResolvedSubtitleTrack {
  id: string;
  lang: 'es' | 'ar';
  label: string;
  url: string;
  sourceName?: string;
  autoTranslated?: boolean;
}

export interface MovieResolveResponse {
  status: 'ready' | 'embed_fallback';
  imdbId: string;
  origLang: string;
  cachedAt: number;
  audioGroups: Array<{
    audio: AudioDubGroup;
    label: string;
    count: number;
  }>;
  tracks: ResolvedAudioTrack[];
  subtitles: ResolvedSubtitleTrack[];
  spanishMirrors?: SpanishMirrorOption[];
  fallbackProviderId: string;
  fallbackEmbedUrl?: string;
}

export interface Html5SubtitleOption {
  id: string;
  label: string;
  lang: 'ar' | 'es';
  url: string;
  sourceName?: string;
  autoTranslated?: boolean;
}

export interface SpanishMirrorOption {
  id: string;
  label: string;
  lang: 'LAT' | 'ESP';
  server: string;
  quality: string;
  embedUrl: string;
}

export interface Html5PresetConfig {
  id:
    | 'html5-sub-es'
    | 'html5-sub-ar'
    | 'html5-sub-ar-pro'
    | 'html5-dub-es'
    | 'html5-dub-es-alt'
    | 'html5-dub-es-multi';
  serverIdx: 0 | 1 | 2 | 3 | 4 | 5;
  modeKey: Html5ModeKey;
  nombre: string;
  shortLabel: string;
  langTag: string;
  trackLang: 'es' | 'ar';
  trackLabel: string;
  subtitleEnabled: boolean;
  qualityBadge: string;
  description: string;
}

export interface PlayerTarget {
  tipo: MediaType;
  id: number;
  titulo: string;
  temporada?: number;
  episodio?: number;
  imdbId?: string;
  episodes?: EpisodeSummary[];
  itemMeta?: MediaItem | null;
  resumeSeconds?: number;
  preferredServerId?: string;
  directVideoUrl?: string;
  directSubtitleUrl?: string;
  watchRoomId?: string;
}

export type VipPlan = 'fan' | 'mega';
export type VipDurationDays = 0 | 30 | 365;

export interface VipCodeDoc {
  code: string;
  plan: VipPlan;
  durationDays: VipDurationDays;
  note: string;
  maxUses: number;
  usedCount: number;
  active: boolean;
  createdByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface VipMembershipDoc {
  uid: string;
  plan: VipPlan;
  codeUsed: string;
  durationDays: VipDurationDays;
  isPermanent: boolean;
  expiresAtMs: number;
  activatedAt?: unknown;
  updatedAt?: unknown;
}

