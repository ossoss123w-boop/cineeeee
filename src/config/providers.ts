import type {
  Html5MirrorOption,
  Html5ModeKey,
  Html5PresetConfig,
  Html5SubtitleOption,
  MediaType,
  MovieResolveResponse,
  ProviderConfig,
  ResolvedAudioTrack,
  ResolvedSubtitleTrack,
  ServerGroup,
  SpanishMirrorOption,
} from '../types/app';
import { sanitizeHttpUrl } from '../utils/security';

const SALT = 73;

function decodeEndpoint(bytes: readonly number[]): string {
  const chars: string[] = [];
  for (let i = 0; i < bytes.length; i += 1) {
    chars.push(String.fromCharCode(bytes[i] ^ ((SALT + i * 7) & 0xff)));
  }
  return chars.join('');
}

const EP = {
  embed69: [33, 36, 35, 46, 22, 86, 92, 85, 228, 229, 237, 243, 249, 146, 146, 156, 214, 178, 160, 225, 179, 243],
  vimeus: [33, 36, 35, 46, 22, 86, 92, 85, 247, 225, 226, 243, 232, 215, 133, 220, 220, 180, 232, 171, 250],
  xupalace: [33, 36, 35, 46, 22, 86, 92, 85, 249, 253, 255, 247, 241, 197, 200, 215, 151, 175, 181, 169, 250, 186, 204],
  vidsrc: [33, 36, 35, 46, 22, 86, 92, 85, 247, 225, 235, 229, 239, 199, 133, 193, 209, 239, 162, 163, 183, 185, 135, 197],
  vidprime: [33, 36, 35, 46, 22, 86, 92, 85, 247, 225, 235, 230, 239, 205, 198, 215, 151, 180, 168, 190, 250],
  viduki: [33, 36, 35, 46, 22, 86, 92, 85, 246, 255, 248, 184, 235, 205, 207, 199, 210, 169, 233, 160, 176, 168, 204, 219, 222],
  twoembed: [33, 36, 35, 46, 22, 86, 92, 85, 246, 255, 248, 184, 175, 193, 198, 208, 220, 164, 233, 173, 182, 243],
} as const;

export function getWorkerProxyBase(): string {
  const envVal = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_WORKER_PROXY_URL;
  return sanitizeHttpUrl(envVal || '');
}

/**
 * 5 Dedicated HTML5 <video> Watch2Together Servers:
 * Sub ES, Sub AR, and 3 real Spanish-dubbed mirror priorities (LAT / ESP)
 */
export const HTML5_PRESETS: Html5PresetConfig[] = [
  {
    id: 'html5-sub-es',
    serverIdx: 0,
    modeKey: 'sub-es',
    nombre: 'HTML5 · Subtítulos Español',
    shortLabel: 'HTML5 #1 · Sub Español',
    langTag: 'SUB ES · 1080p',
    trackLang: 'es',
    trackLabel: 'Español',
    subtitleEnabled: true,
    qualityBadge: 'Máx. calidad (4K/1080p)',
    description: 'Sincronizado con pista automática de subtítulos en Español (.vtt / .srt).',
  },
  {
    id: 'html5-sub-ar',
    serverIdx: 1,
    modeKey: 'sub-ar',
    nombre: 'HTML5 · Subtítulos Árabe',
    shortLabel: 'HTML5 #2 · Sub Árabe',
    langTag: 'SUB AR · 1080p',
    trackLang: 'ar',
    trackLabel: 'العربية (Árabe)',
    subtitleEnabled: true,
    qualityBadge: 'Máx. calidad (4K/1080p)',
    description: 'Sincronizado con pista automática de subtítulos en Árabe (.vtt / .srt).',
  },
  {
    id: 'html5-dub-es',
    serverIdx: 2,
    modeKey: 'dub-es',
    nombre: 'HTML5 · Doblaje Español (Latino)',
    shortLabel: 'HTML5 #3 · Latino HD',
    langTag: 'LAT / ESP',
    trackLang: 'es',
    trackLabel: 'Audio Español',
    subtitleEnabled: false,
    qualityBadge: 'Máx. calidad (4K/1080p)',
    description: 'Extrae audio real doblado (prioriza Latino) con respaldo Embed69 / Vimeus.',
  },
  {
    id: 'html5-dub-es-alt',
    serverIdx: 3,
    modeKey: 'dub-es-alt',
    nombre: 'HTML5 · Doblaje Español (Castellano)',
    shortLabel: 'HTML5 #4 · Castellano',
    langTag: 'ESP / LAT',
    trackLang: 'es',
    trackLabel: 'Audio Español',
    subtitleEnabled: false,
    qualityBadge: 'Máx. calidad (4K/1080p)',
    description: 'Prioriza audio Castellano si existe o espejo Latino alternativo verificado.',
  },
  {
    id: 'html5-dub-es-multi',
    serverIdx: 4,
    modeKey: 'dub-es-multi',
    nombre: 'HTML5 · Doblaje Español (Espejo 3)',
    shortLabel: 'HTML5 #5 · Espejo ES 3',
    langTag: 'LAT / ESP',
    trackLang: 'es',
    trackLabel: 'Audio Español',
    subtitleEnabled: false,
    qualityBadge: 'Máx. calidad (4K/1080p)',
    description: 'Tercer espejo español real (VidHide / StreamWish / VOE) sin idiomas ajenos.',
  },
  {
    id: 'html5-sub-ar-pro',
    serverIdx: 5,
    modeKey: 'sub-ar-pro',
    nombre: 'HTML5 · Árabe Pro (Sin Anuncios)',
    shortLabel: 'HTML5 #6 · Árabe Pro',
    langTag: 'SUB AR · 4K/HD',
    trackLang: 'ar',
    trackLabel: 'العربية (Árabe)',
    subtitleEnabled: true,
    qualityBadge: 'Máx. calidad (4K/1080p)',
    description: 'Audio original verificado + múltiples fuentes de subtítulos árabes sin anuncios.',
  },
];

export function getHtml5PresetByIdx(idx: number): Html5PresetConfig {
  return HTML5_PRESETS.find((p) => p.serverIdx === idx) || HTML5_PRESETS[0];
}

export interface Html5ExtractionResponse {
  status: 'ready' | 'embed_fallback';
  mode: Html5ModeKey;
  videoUrl: string;
  subtitleUrl: string;
  subtitleLang?: 'ar' | 'es';
  subtitleFallbackUsed?: boolean;
  subtitleMirrors?: Html5SubtitleOption[];
  qualityLabel: string;
  sourceName: string;
  fallbackProviderId: string;
  mirrors: Html5MirrorOption[];
}

export async function resolveWorkerHtml5Source(params: {
  tipo: MediaType;
  tmdbId: number;
  season: number;
  episode: number;
  imdbId?: string;
  title?: string;
  origLang?: string;
  mode: Html5ModeKey;
}): Promise<Html5ExtractionResponse | null> {
  if (!params.tmdbId) return null;
  const worker = getWorkerProxyBase();
  const baseEndpoint = worker
    ? `${worker.replace(/\/+$/, '')}/api/html5`
    : `${window.location.origin}/api/html5`;

  try {
    const url = new URL(baseEndpoint);
    url.searchParams.set('type', params.tipo);
    url.searchParams.set('tmdb', String(params.tmdbId));
    url.searchParams.set('s', String(params.season));
    url.searchParams.set('e', String(params.episode));
    url.searchParams.set('mode', params.mode);
    if (params.imdbId) url.searchParams.set('imdb', params.imdbId);
    if (params.title) url.searchParams.set('title', params.title.slice(0, 120));
    if (params.origLang) url.searchParams.set('origLang', params.origLang.slice(0, 12));
    const res = await fetch(url.toString());
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<Html5ExtractionResponse>;
    const videoUrl = sanitizeHttpUrl(data.videoUrl || '');
    const subtitleUrl = sanitizeHttpUrl(data.subtitleUrl || '');
    const rawMirrors = Array.isArray(data.mirrors) ? data.mirrors : [];
    const mirrors: Html5MirrorOption[] = rawMirrors
      .map((m, idx) => ({
        id: typeof m?.id === 'string' && m.id ? m.id : `${params.mode}-m${idx}`,
        label: typeof m?.label === 'string' && m.label ? m.label : `Espejo ${idx + 1}`,
        videoUrl: sanitizeHttpUrl(m?.videoUrl || ''),
        subtitleUrl: sanitizeHttpUrl(m?.subtitleUrl || '') || subtitleUrl,
        sourceName: typeof m?.sourceName === 'string' && m.sourceName ? m.sourceName : 'Extractor HTML5',
        lang: typeof m?.lang === 'string' && m.lang ? m.lang : 'ES',
        qualityLabel: typeof m?.qualityLabel === 'string' ? m.qualityLabel : undefined,
        latencyMs:
          typeof m?.latencyMs === 'number' && Number.isFinite(m.latencyMs)
            ? Math.max(1, Math.round(m.latencyMs))
            : undefined,
        directAccess: Boolean(m?.directAccess),
      }))
      .filter((m) => Boolean(m.videoUrl));

    const rawSubs = Array.isArray(data.subtitleMirrors) ? data.subtitleMirrors : [];
    const subtitleMirrors: Html5SubtitleOption[] = rawSubs
      .map((s, idx) => ({
        id: typeof s?.id === 'string' && s.id ? s.id : `sub-${idx}`,
        label: typeof s?.label === 'string' && s.label ? s.label : `Subtítulo ${idx + 1}`,
        lang: (s?.lang === 'es' ? 'es' : 'ar') as 'ar' | 'es',
        url: sanitizeHttpUrl(s?.url || ''),
        sourceName: typeof s?.sourceName === 'string' ? s.sourceName : undefined,
      }))
      .filter((s) => Boolean(s.url));

    return {
      status: data.status === 'ready' && videoUrl ? 'ready' : 'embed_fallback',
      mode: params.mode,
      videoUrl,
      subtitleUrl,
      subtitleLang: data.subtitleLang === 'es' ? 'es' : 'ar',
      subtitleFallbackUsed: Boolean(data.subtitleFallbackUsed),
      subtitleMirrors,
      qualityLabel: data.qualityLabel || 'Máx. calidad',
      sourceName: data.sourceName || 'Extractor HTML5',
      fallbackProviderId:
        data.fallbackProviderId ||
        (params.mode === 'dub-es'
          ? params.imdbId
            ? 'embed69-es'
            : 'vimeus-es'
          : params.mode === 'dub-es-alt' || params.mode === 'dub-es-multi'
            ? 'vimeus-es'
            : 'vidsrc-sh'),
      mirrors,
    };
  } catch {
    return null;
  }
}

export async function resolveWorkerSpanishMirrors(params: {
  tipo: MediaType;
  tmdbId: number;
  season: number;
  episode: number;
  imdbId?: string;
  title?: string;
}): Promise<SpanishMirrorOption[]> {
  if (!params.tmdbId) return [];
  const worker = getWorkerProxyBase();
  const baseEndpoint = worker
    ? `${worker.replace(/\/+$/, '')}/api/spanish-mirrors`
    : `${window.location.origin}/api/spanish-mirrors`;

  try {
    const url = new URL(baseEndpoint);
    url.searchParams.set('type', params.tipo);
    url.searchParams.set('tmdb', String(params.tmdbId));
    url.searchParams.set('s', String(params.season));
    url.searchParams.set('e', String(params.episode));
    if (params.imdbId) url.searchParams.set('imdb', params.imdbId);
    if (params.title) url.searchParams.set('title', params.title.slice(0, 120));
    const res = await fetch(url.toString());
    if (!res.ok) return [];
    const data = (await res.json()) as { mirrors?: SpanishMirrorOption[] };
    const list = Array.isArray(data.mirrors) ? data.mirrors : [];
    return list
      .map((m, idx) => ({
        id: typeof m?.id === 'string' && m.id ? m.id : `es-mirror-${idx}`,
        label: typeof m?.label === 'string' && m.label ? m.label : `Español ${idx + 1}`,
        lang: (m?.lang === 'ESP' ? 'ESP' : 'LAT') as 'LAT' | 'ESP',
        server: typeof m?.server === 'string' && m.server ? m.server : 'Espejo',
        quality: typeof m?.quality === 'string' && m.quality ? m.quality : 'HD',
        embedUrl: sanitizeHttpUrl(m?.embedUrl || ''),
      }))
      .filter((m) => Boolean(m.embedUrl));
  } catch {
    return [];
  }
}

const RESOLVE_SWR_PREFIX = 'bymonta_resolve_swr_v2:';
const RESOLVE_SWR_FRESH_MS = 20 * 60 * 1000;
const RESOLVE_SWR_MAX_AGE_MS = 60 * 60 * 1000;

export function buildMovieResolveCacheKey(params: {
  tipo: MediaType;
  tmdbId: number;
  season: number;
  episode: number;
  origLang?: string;
}): string {
  const normLang = (params.origLang || 'en').toLowerCase().split(/[-_]/)[0] || 'en';
  return `${RESOLVE_SWR_PREFIX}${params.tipo}:${params.tmdbId}:${params.season}:${params.episode}:${normLang}`;
}

export function readMovieResolveSwrCache(cacheKey: string): {
  data: MovieResolveResponse;
  isStale: boolean;
} | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(cacheKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; data?: MovieResolveResponse };
    if (!parsed?.data || !Array.isArray(parsed.data.tracks) || parsed.data.tracks.length === 0) {
      return null;
    }
    const age = Date.now() - Number(parsed.savedAt || 0);
    if (age > RESOLVE_SWR_MAX_AGE_MS) {
      window.localStorage.removeItem(cacheKey);
      return null;
    }
    return {
      data: parsed.data,
      isStale: age > RESOLVE_SWR_FRESH_MS,
    };
  } catch {
    return null;
  }
}

export function writeMovieResolveSwrCache(cacheKey: string, data: MovieResolveResponse): void {
  if (typeof window === 'undefined' || data.status !== 'ready' || data.tracks.length === 0) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(RESOLVE_SWR_PREFIX)) keys.push(k);
    }
    if (keys.length >= 25) {
      for (const oldKey of keys.slice(0, keys.length - 20)) {
        window.localStorage.removeItem(oldKey);
      }
    }
    window.localStorage.setItem(
      cacheKey,
      JSON.stringify({ savedAt: Date.now(), data })
    );
  } catch {
    // Ignore storage quota overflow gracefully
  }
}

export async function resolveMovieBundle(params: {
  tipo: MediaType;
  tmdbId: number;
  season: number;
  episode: number;
  imdbId?: string;
  title?: string;
  origLang?: string;
  fresh?: boolean;
}): Promise<MovieResolveResponse | null> {
  if (!params.tmdbId) return null;
  const worker = getWorkerProxyBase();
  const baseEndpoint = worker
    ? `${worker.replace(/\/+$/, '')}/api/movie/resolve`
    : `${window.location.origin}/api/movie/resolve`;

  try {
    const url = new URL(baseEndpoint);
    url.searchParams.set('type', params.tipo);
    url.searchParams.set('tmdb', String(params.tmdbId));
    url.searchParams.set('s', String(params.season));
    url.searchParams.set('e', String(params.episode));
    if (params.imdbId) url.searchParams.set('imdb', params.imdbId);
    if (params.title) url.searchParams.set('title', params.title.slice(0, 120));
    if (params.origLang) url.searchParams.set('origLang', params.origLang.slice(0, 12));
    if (params.fresh) url.searchParams.set('fresh', '1');

    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12000);
    let res: Response;
    try {
      res = await fetch(url.toString(), { signal: controller.signal });
    } finally {
      window.clearTimeout(timer);
    }
    if (!res.ok) return null;

    const raw = (await res.json()) as Partial<MovieResolveResponse>;
    const tracks: ResolvedAudioTrack[] = (Array.isArray(raw.tracks) ? raw.tracks : [])
      .map((t, idx) => ({
        id: typeof t?.id === 'string' && t.id ? t.id : `track-${idx}`,
        audio:
          t?.audio === 'es-lat' || t?.audio === 'es-cast' ? t.audio : ('orig' as const),
        label: typeof t?.label === 'string' && t.label ? t.label : `Servidor ${idx + 1}`,
        sourceName:
          typeof t?.sourceName === 'string' && t.sourceName ? t.sourceName : 'HTML5 Directo',
        quality: typeof t?.quality === 'string' && t.quality ? t.quality : 'HD',
        kind: t?.kind === 'mp4' ? ('mp4' as const) : ('hls' as const),
        streamUrl: sanitizeHttpUrl(t?.streamUrl || ''),
        subtitleUrl: sanitizeHttpUrl(t?.subtitleUrl || ''),
        cleanRaw: Boolean(t?.cleanRaw),
        directAccess: Boolean(t?.directAccess),
        latencyMs:
          typeof t?.latencyMs === 'number' && Number.isFinite(t.latencyMs)
            ? Math.max(1, Math.round(t.latencyMs))
            : undefined,
      }))
      .filter((t) => Boolean(t.streamUrl));

    const subtitles: ResolvedSubtitleTrack[] = (
      Array.isArray(raw.subtitles) ? raw.subtitles : []
    )
      .map((s, idx) => ({
        id: typeof s?.id === 'string' && s.id ? s.id : `sub-${idx}`,
        lang: (s?.lang === 'ar' ? 'ar' : 'es') as 'es' | 'ar',
        label: typeof s?.label === 'string' && s.label ? s.label : `Subtítulo ${idx + 1}`,
        url: sanitizeHttpUrl(s?.url || ''),
        sourceName: typeof s?.sourceName === 'string' ? s.sourceName : undefined,
        autoTranslated: Boolean(s?.autoTranslated),
      }))
      .filter((s) => Boolean(s.url));

    const spanishMirrors: SpanishMirrorOption[] = (
      Array.isArray(raw.spanishMirrors) ? raw.spanishMirrors : []
    )
      .map((m, idx) => ({
        id: typeof m?.id === 'string' && m.id ? m.id : `es-mirror-${idx}`,
        label: typeof m?.label === 'string' && m.label ? m.label : `Español ${idx + 1}`,
        lang: (m?.lang === 'ESP' ? 'ESP' : 'LAT') as 'LAT' | 'ESP',
        server: typeof m?.server === 'string' && m.server ? m.server : 'Espejo',
        quality: typeof m?.quality === 'string' && m.quality ? m.quality : 'HD',
        embedUrl: sanitizeHttpUrl(m?.embedUrl || ''),
      }))
      .filter((m) => Boolean(m.embedUrl));

    const normalized: MovieResolveResponse = {
      status: tracks.length > 0 ? 'ready' : 'embed_fallback',
      imdbId: typeof raw.imdbId === 'string' ? raw.imdbId : params.imdbId || '',
      origLang: typeof raw.origLang === 'string' ? raw.origLang : params.origLang || 'en',
      cachedAt: typeof raw.cachedAt === 'number' ? raw.cachedAt : Date.now(),
      audioGroups: Array.isArray(raw.audioGroups) ? raw.audioGroups : [],
      tracks,
      subtitles,
      spanishMirrors,
      fallbackProviderId:
        typeof raw.fallbackProviderId === 'string' && raw.fallbackProviderId
          ? raw.fallbackProviderId
          : params.imdbId
            ? 'embed69-es'
            : 'vimeus-es',
      fallbackEmbedUrl: sanitizeHttpUrl(raw.fallbackEmbedUrl || '') || undefined,
    };

    const key = buildMovieResolveCacheKey(params);
    writeMovieResolveSwrCache(key, normalized);
    return normalized;
  } catch {
    return null;
  }
}

export const PROVEEDORES: ProviderConfig[] = [
  // IZQUIERDA — Solo servidores REALES doblados al Español (Latino / Castellano)
  {
    id: 'embed69-es',
    nombre: 'Embed69 · LAT / ESP',
    category: 'dub',
    langTag: 'LAT / ESP',
    requiresImdb: true,
    getUrl: (tipo: MediaType, _id: number, t = 1, e = 1, imdbId = '') => {
      if (!imdbId) return '';
      const ep = String(Number(e) || 1).padStart(2, '0');
      const raw =
        tipo === 'tv'
          ? `${decodeEndpoint(EP.embed69)}${imdbId}-${Number(t) || 1}x${ep}`
          : `${decodeEndpoint(EP.embed69)}${imdbId}`;
      return sanitizeHttpUrl(raw);
    },
  },
  {
    id: 'vimeus-es',
    nombre: 'Vimeus · Latino Full HD',
    category: 'dub',
    langTag: 'LATINO HD',
    getUrl: (tipo: MediaType, id: number, t = 1, e = 1) => {
      const base = decodeEndpoint(EP.vimeus);
      const raw =
        tipo === 'tv'
          ? `${base}serie?tmdb=${id}&se=${t}&ep=${e}`
          : `${base}movie?tmdb=${id}`;
      return sanitizeHttpUrl(raw);
    },
  },
  {
    id: 'xupalace-es',
    nombre: 'Xupalace · LAT / ESP',
    category: 'dub',
    langTag: 'LAT / ESP',
    requiresImdb: true,
    getUrl: (tipo: MediaType, _id: number, t = 1, e = 1, imdbId = '') => {
      if (!imdbId) return '';
      const ep = String(Number(e) || 1).padStart(2, '0');
      const raw =
        tipo === 'tv'
          ? `${decodeEndpoint(EP.xupalace)}${imdbId}-${Number(t) || 1}x${ep}`
          : `${decodeEndpoint(EP.xupalace)}${imdbId}`;
      return sanitizeHttpUrl(raw);
    },
  },

  // DERECHA — Servidores Subtitulados (VO / SUB)
  {
    id: 'vidsrc-sh',
    nombre: 'VidSrc · VOSE',
    category: 'sub',
    langTag: 'SUB ES',
    getUrl: (tipo: MediaType, id: number, t = 1, e = 1) => {
      const base = decodeEndpoint(EP.vidsrc);
      const raw =
        tipo === 'tv'
          ? `${base}tv?tmdb=${id}&season=${t}&episode=${e}&ds_lang=es`
          : `${base}movie?tmdb=${id}&ds_lang=es`;
      return sanitizeHttpUrl(raw);
    },
  },
  {
    id: 'vidprime',
    nombre: 'VidPrime · HD Sub',
    category: 'sub',
    langTag: 'SUB ES',
    getUrl: (tipo: MediaType, id: number, t = 1, e = 1) => {
      const base = decodeEndpoint(EP.vidprime);
      const raw = tipo === 'tv' ? `${base}tv/${id}/${t}/${e}` : `${base}movie/${id}`;
      return sanitizeHttpUrl(raw);
    },
  },
  {
    id: 'viduki-sub',
    nombre: 'Viduki · Multi-Sub',
    category: 'sub',
    langTag: 'SUB ES',
    getUrl: (tipo: MediaType, id: number, t = 1, e = 1) => {
      const base = decodeEndpoint(EP.viduki);
      const raw = tipo === 'tv' ? `${base}tv/${id}/${t}/${e}` : `${base}movie/${id}`;
      return sanitizeHttpUrl(raw);
    },
  },
  {
    id: '2embed-multi',
    nombre: '2Embed · VOSE',
    category: 'sub',
    langTag: 'VO / SUB',
    getUrl: (tipo: MediaType, id: number, t = 1, e = 1) => {
      const base = decodeEndpoint(EP.twoembed);
      const raw =
        tipo === 'tv'
          ? `${base}embedtv/${id}&s=${t}&e=${e}&lang=es`
          : `${base}embed/${id}?lang=es`;
      return sanitizeHttpUrl(raw);
    },
  },
];

export const PROVEEDOR_DEFECTO = 'embed69-es';

export function getProviderById(providerId: string): ProviderConfig {
  return PROVEEDORES.find((p) => p.id === providerId) || PROVEEDORES[0];
}

export function getProviderLocation(providerId: string): {
  serverGroup: ServerGroup;
  serverIdx: number;
  provider: ProviderConfig;
} {
  const provider = getProviderById(providerId);
  const groupList = PROVEEDORES.filter((p) => p.category === provider.category);
  const idx = Math.max(0, groupList.findIndex((p) => p.id === provider.id));
  return {
    serverGroup: provider.category,
    serverIdx: idx,
    provider,
  };
}

export function findProviderByGroupAndIdx(group: ServerGroup, idx: number): ProviderConfig {
  if (group === 'direct') {
    return getProviderById(PROVEEDOR_DEFECTO);
  }
  const list = PROVEEDORES.filter((p) => p.category === group);
  return list[idx] || list[0] || getProviderById(PROVEEDOR_DEFECTO);
}

export function resolveProviderUrl(
  provider: ProviderConfig,
  tipo: MediaType,
  id: number,
  temporada = 1,
  episodio = 1,
  imdbId = '',
  directStreamUrl = ''
): string {
  const resolved = provider.getUrl(tipo, id, temporada, episodio, imdbId, directStreamUrl);
  return sanitizeHttpUrl(resolved);
}
