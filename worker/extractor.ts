export type Html5Mode = 'sub-es' | 'sub-ar' | 'dub-es';

export interface ExtractorEnv {
  EXTRACTOR_UPSTREAM_URL?: string;
  WYZIE_API_KEY?: string;
  SUBDL_API_KEY?: string;
}

export interface Html5ExtractResult {
  status: 'ready' | 'embed_fallback';
  mode: Html5Mode;
  videoUrl: string;
  subtitleUrl: string;
  qualityLabel: string;
  sourceName: string;
  fallbackProviderId: string;
}

const MEMORY_CACHE = new Map<string, { expiresAt: number; payload: Html5ExtractResult }>();
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

// Runtime-decoded upstream host prefixes (kept out of static client HTML)
const EP_SALT = 73;
const HOST_BYTES = {
  vidlink: [33, 36, 35, 46, 22, 86, 92, 85, 247, 225, 235, 250, 244, 202, 192, 156, 201, 178, 168, 225],
  vidnest: [33, 36, 35, 46, 22, 86, 92, 85, 247, 225, 235, 248, 248, 215, 223, 156, 223, 181, 169, 225],
  vidrock: [33, 36, 35, 46, 22, 86, 92, 85, 247, 225, 235, 228, 242, 199, 192, 156, 215, 165, 179, 225],
  vidsrc: [33, 36, 35, 46, 22, 86, 92, 85, 247, 225, 235, 229, 239, 199, 133, 193, 209, 239, 162, 163, 183, 185, 135, 197],
  vidprime: [33, 36, 35, 46, 22, 86, 92, 85, 247, 225, 235, 230, 239, 205, 198, 215, 151, 180, 168, 190, 250],
} as const;

function decodeHostBytes(bytes: readonly number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i] ^ ((EP_SALT + i * 7) & 0xff));
  }
  return out;
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Range',
  'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
};

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }

  // Block IPv4 private/loopback/link-local/CGNAT ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }

  // Block private IPv6 fc00::/7 & fe80::/10
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
    return true;
  }
  return false;
}

export function assertSafePublicHttpUrl(raw: string): URL | null {
  const trimmed = (raw || '').trim();
  if (!trimmed || trimmed.length > 2000) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (isPrivateOrLoopbackHost(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function convertSrtTextToVtt(rawText: string): string {
  const clean = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!clean) return 'WEBVTT\n\n';
  if (/^WEBVTT/i.test(clean)) return `${clean}\n`;
  const withDotTimestamps = clean.replace(
    /(\d{1,2}:\d{2}:\d{2}),(\d{3})/g,
    (_m, hms: string, ms: string) => `${hms.padStart(8, '0')}.${ms}`
  );
  return `WEBVTT\n\n${withDotTimestamps}\n`;
}

export function rewriteM3u8Manifest(
  manifestText: string,
  baseManifestUrl: URL,
  proxyEndpointOrigin: string,
  refererUrl?: string
): string {
  const refSuffix = refererUrl ? `&ref=${encodeURIComponent(refererUrl)}` : '';
  const buildProxy = (absUrl: string) =>
    `${proxyEndpointOrigin}/api/proxy?url=${encodeURIComponent(absUrl)}${refSuffix}`;

  return manifestText
    .split(/\r?\n/)
    .map((rawLine) => {
      const line = rawLine.trim();
      if (!line) return '';
      if (line.startsWith('#')) {
        if (line.includes('URI="')) {
          return line.replace(/URI="([^"]+)"/g, (_m, innerUri: string) => {
            try {
              const abs = new URL(innerUri, baseManifestUrl);
              if (!assertSafePublicHttpUrl(abs.toString())) return `URI="${innerUri}"`;
              return `URI="${buildProxy(abs.toString())}"`;
            } catch {
              return `URI="${innerUri}"`;
            }
          });
        }
        return line;
      }

      try {
        const abs = new URL(line, baseManifestUrl);
        if (!assertSafePublicHttpUrl(abs.toString())) return line;
        return buildProxy(abs.toString());
      } catch {
        return line;
      }
    })
    .join('\n');
}

function normalizeCandidateUrl(raw: string, base: URL): string {
  const unescaped = raw
    .replace(/\\u002F/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&')
    .trim();
  try {
    const abs = new URL(unescaped, base);
    return assertSafePublicHttpUrl(abs.toString()) ? abs.toString() : '';
  } catch {
    return '';
  }
}

export function extractMediaLinksFromText(
  body: string,
  baseUrl: URL
): { streams: string[]; iframes: string[] } {
  const streams: string[] = [];
  const iframes: string[] = [];
  const seenStreams = new Set<string>();
  const seenIframes = new Set<string>();

  const pushStream = (candidate: string) => {
    const normalized = normalizeCandidateUrl(candidate, baseUrl);
    if (!normalized || seenStreams.has(normalized)) return;
    if (/\.(png|jpg|jpeg|webp|gif|svg|css|js|vtt|srt)(\?|$)/i.test(normalized)) return;
    seenStreams.add(normalized);
    streams.push(normalized);
  };

  // Match .m3u8 and .mp4 URLs in scripts, JSON, or HTML attributes
  const mediaRegex = /https?:\\?\/\\?\/[^"'\s<>`]+?\.(?:m3u8|mp4)(?:\?[^"'\s<>`]*)?/gi;
  let match: RegExpExecArray | null;
  while ((match = mediaRegex.exec(body)) !== null) {
    pushStream(match[0]);
  }

  // Match JSON file/url keys with relative or absolute paths
  const jsonSourceRegex = /"(?:file|url|src|hls|stream|source)"\s*:\s*"([^"\\]+?\.(?:m3u8|mp4)[^"]*)"/gi;
  while ((match = jsonSourceRegex.exec(body)) !== null) {
    pushStream(match[1]);
  }

  // Decode Base64 chunks that occasionally hide m3u8 URLs
  const b64Regex = /atob\(\s*['"]([A-Za-z0-9+/=]{24,600})['"]\s*\)/g;
  while ((match = b64Regex.exec(body)) !== null) {
    try {
      const decoded = atob(match[1]);
      const innerMatches = decoded.match(/https?:\/\/[^"'\s<>]+\.(?:m3u8|mp4)[^"'\s<>]*/gi);
      if (innerMatches) innerMatches.forEach(pushStream);
    } catch {
      // Ignore invalid base64
    }
  }

  // Match 1-hop nested iframe/data-src player URLs
  const iframeRegex = /<iframe[^>]+(?:src|data-src)=["']([^"']+)["']/gi;
  while ((match = iframeRegex.exec(body)) !== null) {
    const normalized = normalizeCandidateUrl(match[1], baseUrl);
    if (
      normalized &&
      !seenIframes.has(normalized) &&
      !normalized.includes('googletagmanager') &&
      !normalized.includes('doubleclick')
    ) {
      seenIframes.add(normalized);
      iframes.push(normalized);
    }
  }

  // Rank master playlists above single segment/low-res files
  streams.sort((a, b) => {
    const score = (u: string) =>
      (u.includes('master.m3u8') ? 4 : 0) +
      (u.includes('.m3u8') ? 2 : 0) +
      (u.includes('1080') || u.includes('2160') || u.includes('4k') ? 2 : 0);
    return score(b) - score(a);
  });

  return { streams, iframes };
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
  extraHeaders: Record<string, string> = {}
): Promise<Response | null> {
  const safe = assertSafePublicHttpUrl(url);
  if (!safe) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(safe.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: '*/*',
        ...extraHeaders,
      },
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function resolveAutoSubtitleUrl(
  origin: string,
  tmdbId: number,
  imdbId: string,
  season: number,
  episode: number,
  tipo: 'movie' | 'tv',
  lang: 'es' | 'ar',
  env: ExtractorEnv
): Promise<string> {
  const lookupId = /^tt\d{5,12}$/.test(imdbId) ? imdbId : String(tmdbId);

  // 1. Wyzie Subs search (passes optional server WYZIE_API_KEY if configured)
  const wyzieUrl = new URL('https://sub.wyzie.io/search');
  wyzieUrl.searchParams.set('id', lookupId);
  wyzieUrl.searchParams.set('language', lang);
  if (tipo === 'tv') {
    wyzieUrl.searchParams.set('season', String(season));
    wyzieUrl.searchParams.set('episode', String(episode));
  }
  if (env.WYZIE_API_KEY) {
    wyzieUrl.searchParams.set('key', env.WYZIE_API_KEY);
  }

  const wyzieRes = await fetchWithTimeout(wyzieUrl.toString(), 2800, {
    Accept: 'application/json',
  });
  if (wyzieRes && wyzieRes.ok) {
    try {
      const list = (await wyzieRes.json()) as Array<{
        url?: string;
        format?: string;
        isHearingImpaired?: boolean;
      }>;
      if (Array.isArray(list) && list.length > 0) {
        const sorted = [...list].sort((a, b) => {
          const aScore = (a.format === 'vtt' ? 2 : 0) + (a.isHearingImpaired ? 0 : 1);
          const bScore = (b.format === 'vtt' ? 2 : 0) + (b.isHearingImpaired ? 0 : 1);
          return bScore - aScore;
        });
        const chosen = sorted.find((s) => assertSafePublicHttpUrl(s.url || ''));
        if (chosen?.url) {
          return `${origin}/api/subtitles?url=${encodeURIComponent(chosen.url)}`;
        }
      }
    } catch {
      // Continue to optional backup subtitle provider
    }
  }

  // 2. Optional SubDL API if SUBDL_API_KEY env var is configured
  if (env.SUBDL_API_KEY) {
    const subdlUrl = new URL('https://api.subdl.com/api/v1/subtitles');
    subdlUrl.searchParams.set('api_key', env.SUBDL_API_KEY);
    if (/^tt\d{5,12}$/.test(imdbId)) subdlUrl.searchParams.set('imdb_id', imdbId);
    else subdlUrl.searchParams.set('tmdb_id', String(tmdbId));
    subdlUrl.searchParams.set('type', tipo);
    subdlUrl.searchParams.set('languages', lang.toUpperCase());
    if (tipo === 'tv') {
      subdlUrl.searchParams.set('season_number', String(season));
      subdlUrl.searchParams.set('episode_number', String(episode));
    }
    const subdlRes = await fetchWithTimeout(subdlUrl.toString(), 2800, {
      Accept: 'application/json',
    });
    if (subdlRes && subdlRes.ok) {
      try {
        const data = (await subdlRes.json()) as {
          status?: boolean;
          subtitles?: Array<{ url?: string }>;
        };
        const firstPath = data?.subtitles?.[0]?.url;
        if (firstPath) {
          const fullSubUrl = firstPath.startsWith('http')
            ? firstPath
            : `https://dl.subdl.com${firstPath.startsWith('/') ? '' : '/'}${firstPath}`;
          if (assertSafePublicHttpUrl(fullSubUrl)) {
            return `${origin}/api/subtitles?url=${encodeURIComponent(fullSubUrl)}`;
          }
        }
      } catch {
        // Ignore SubDL parse errors
      }
    }
  }

  return '';
}

async function probePageForDirectStream(
  pageUrl: string,
  refererOrigin: string,
  depth = 0
): Promise<{ streamUrl: string; referer: string } | null> {
  const res = await fetchWithTimeout(pageUrl, 2400, {
    Referer: refererOrigin,
    Origin: refererOrigin.replace(/\/+$/, ''),
    Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
  });
  if (!res || !res.ok) return null;

  const finalBase = assertSafePublicHttpUrl(res.url || pageUrl);
  if (!finalBase) return null;

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('mpegurl') || contentType.includes('video/')) {
    return { streamUrl: finalBase.toString(), referer: `${finalBase.origin}/` };
  }

  const text = await res.text();
  if (!text || text.length > 1_500_000) return null;

  const extracted = extractMediaLinksFromText(text, finalBase);
  if (extracted.streams.length > 0) {
    return { streamUrl: extracted.streams[0], referer: `${finalBase.origin}/` };
  }

  if (depth < 1 && extracted.iframes.length > 0) {
    for (const nextIframe of extracted.iframes.slice(0, 2)) {
      const nested = await probePageForDirectStream(nextIframe, `${finalBase.origin}/`, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

function buildSourceCandidates(
  tipo: 'movie' | 'tv',
  tmdbId: number,
  season: number,
  episode: number,
  mode: Html5Mode
): Array<{ label: string; url: string; referer: string }> {
  const list: Array<{ label: string; url: string; referer: string }> = [];
  const vidnestBase = decodeHostBytes(HOST_BYTES.vidnest);
  const vidsrcBase = decodeHostBytes(HOST_BYTES.vidsrc);
  const vidrockBase = decodeHostBytes(HOST_BYTES.vidrock);
  const vidprimeBase = decodeHostBytes(HOST_BYTES.vidprime);
  const vidlinkBase = decodeHostBytes(HOST_BYTES.vidlink);

  if (mode === 'dub-es') {
    list.push({
      label: 'HTML5 · Doblaje ES',
      url:
        tipo === 'tv'
          ? `${vidnestBase}tv/${tmdbId}/${season}/${episode}?lang=es`
          : `${vidnestBase}movie/${tmdbId}?lang=es`,
      referer: vidnestBase,
    });
    list.push({
      label: 'HTML5 · Multi-Audio ES',
      url:
        tipo === 'tv'
          ? `${vidlinkBase}tv/${tmdbId}/${season}/${episode}`
          : `${vidlinkBase}movie/${tmdbId}`,
      referer: vidlinkBase,
    });
    list.push({
      label: 'HTML5 · HD Multi',
      url:
        tipo === 'tv'
          ? `${vidrockBase}tv/${tmdbId}/${season}/${episode}`
          : `${vidrockBase}movie/${tmdbId}`,
      referer: vidrockBase,
    });
  } else {
    const langParam = mode === 'sub-ar' ? 'ar' : 'es';
    list.push({
      label: mode === 'sub-ar' ? 'HTML5 · Sub Árabe' : 'HTML5 · Sub Español',
      url:
        tipo === 'tv'
          ? `${vidsrcBase}tv?tmdb=${tmdbId}&season=${season}&episode=${episode}&ds_lang=${langParam}`
          : `${vidsrcBase}movie?tmdb=${tmdbId}&ds_lang=${langParam}`,
      referer: vidsrcBase,
    });
    list.push({
      label: 'HTML5 · HD',
      url:
        tipo === 'tv'
          ? `${vidprimeBase}tv/${tmdbId}/${season}/${episode}`
          : `${vidprimeBase}movie/${tmdbId}`,
      referer: vidprimeBase,
    });
    list.push({
      label: 'HTML5 · Alt',
      url:
        tipo === 'tv'
          ? `${vidrockBase}tv/${tmdbId}/${season}/${episode}`
          : `${vidrockBase}movie/${tmdbId}`,
      referer: vidrockBase,
    });
  }
  return list;
}

async function handleHtml5Extract(url: URL, env: ExtractorEnv): Promise<Response> {
  const tipoRaw = (url.searchParams.get('type') || 'movie').toLowerCase();
  const tipo: 'movie' | 'tv' = tipoRaw === 'tv' ? 'tv' : 'movie';
  const tmdbId = Number(url.searchParams.get('tmdb') || 0);
  const season = Math.max(1, Math.min(200, Number(url.searchParams.get('s') || 1) || 1));
  const episode = Math.max(1, Math.min(5000, Number(url.searchParams.get('e') || 1) || 1));
  const imdbRaw = (url.searchParams.get('imdb') || '').trim();
  const imdbId = /^tt\d{5,12}$/.test(imdbRaw) ? imdbRaw : '';
  const modeRaw = (url.searchParams.get('mode') || 'sub-es').toLowerCase();
  const mode: Html5Mode =
    modeRaw === 'sub-ar' || modeRaw === 'dub-es' ? modeRaw : 'sub-es';

  if (!Number.isFinite(tmdbId) || tmdbId <= 0 || tmdbId > 999_999_999) {
    return jsonResponse({ error: 'Identificador TMDB inválido.' }, 400);
  }

  const origin = url.origin;
  const cacheKey = `${origin}:${tipo}:${tmdbId}:${season}:${episode}:${mode}`;
  const cached = MEMORY_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return jsonResponse(cached.payload, 200);
  }

  const fallbackProviderId = mode === 'dub-es' ? 'vidlink-es' : 'vidsrc-sh';

  // Run subtitle resolution (ES/AR) in parallel with stream extraction
  const subtitlePromise =
    mode === 'sub-es' || mode === 'sub-ar'
      ? resolveAutoSubtitleUrl(
          origin,
          tmdbId,
          imdbId,
          season,
          episode,
          tipo,
          mode === 'sub-ar' ? 'ar' : 'es',
          env
        )
      : Promise.resolve('');

  const streamPromise = (async (): Promise<{
    streamUrl: string;
    referer: string;
    sourceName: string;
    subFromUpstream?: string;
  } | null> => {
    // 1. Optional custom upstream extractor set via Worker/server secret/env
    const customUpstream = assertSafePublicHttpUrl(env.EXTRACTOR_UPSTREAM_URL || '');
    if (customUpstream) {
      const upUrl = new URL(`${customUpstream.toString().replace(/\/+$/, '')}/html5`);
      upUrl.searchParams.set('type', tipo);
      upUrl.searchParams.set('tmdb', String(tmdbId));
      upUrl.searchParams.set('s', String(season));
      upUrl.searchParams.set('e', String(episode));
      upUrl.searchParams.set('mode', mode);
      if (imdbId) upUrl.searchParams.set('imdb', imdbId);
      const upRes = await fetchWithTimeout(upUrl.toString(), 3200, { Accept: 'application/json' });
      if (upRes && upRes.ok) {
        try {
          const json = (await upRes.json()) as {
            videoUrl?: string;
            subtitleUrl?: string;
            referer?: string;
            sourceName?: string;
          };
          if (json.videoUrl && assertSafePublicHttpUrl(json.videoUrl)) {
            return {
              streamUrl: json.videoUrl,
              referer:
                json.referer && assertSafePublicHttpUrl(json.referer)
                  ? json.referer
                  : customUpstream.origin,
              sourceName: json.sourceName || 'Extractor HTML5',
              subFromUpstream:
                json.subtitleUrl && assertSafePublicHttpUrl(json.subtitleUrl)
                  ? json.subtitleUrl
                  : '',
            };
          }
        } catch {
          // Continue to built-in extractors
        }
      }
    }

    // 2. Built-in multi-source HTML/JSON stream extraction
    const candidates = buildSourceCandidates(tipo, tmdbId, season, episode, mode);
    const probes = await Promise.all(
      candidates.map(async (c) => {
        const hit = await probePageForDirectStream(c.url, c.referer, 0);
        return hit ? { ...hit, sourceName: c.label } : null;
      })
    );
    return probes.find((p): p is NonNullable<typeof p> => p !== null) || null;
  })();

  const [resolvedSubtitleUrl, resolvedStream] = await Promise.all([subtitlePromise, streamPromise]);

  let finalSubtitleUrl = resolvedSubtitleUrl;
  if (!finalSubtitleUrl && resolvedStream?.subFromUpstream) {
    finalSubtitleUrl = `${origin}/api/subtitles?url=${encodeURIComponent(
      resolvedStream.subFromUpstream
    )}`;
  }

  let payload: Html5ExtractResult;
  if (resolvedStream?.streamUrl) {
    const proxiedStream = `${origin}/api/proxy?url=${encodeURIComponent(
      resolvedStream.streamUrl
    )}&ref=${encodeURIComponent(resolvedStream.referer)}`;

    payload = {
      status: 'ready',
      mode,
      videoUrl: proxiedStream.length <= 980 ? proxiedStream : resolvedStream.streamUrl,
      subtitleUrl: finalSubtitleUrl.length <= 980 ? finalSubtitleUrl : '',
      qualityLabel: 'Máx. calidad (Auto)',
      sourceName: resolvedStream.sourceName,
      fallbackProviderId,
    };
  } else {
    payload = {
      status: 'embed_fallback',
      mode,
      videoUrl: '',
      subtitleUrl: finalSubtitleUrl.length <= 980 ? finalSubtitleUrl : '',
      qualityLabel: 'Embed HD',
      sourceName: 'Respaldo Embed',
      fallbackProviderId,
    };
  }

  if (MEMORY_CACHE.size >= CACHE_MAX_ENTRIES) {
    const firstKey = MEMORY_CACHE.keys().next().value;
    if (firstKey) MEMORY_CACHE.delete(firstKey);
  }
  MEMORY_CACHE.set(cacheKey, {
    expiresAt: Date.now() + (payload.status === 'ready' ? CACHE_TTL_MS : 90_000),
    payload,
  });

  return jsonResponse(payload, 200);
}

async function handleSubtitleProxy(url: URL): Promise<Response> {
  const targetRaw = url.searchParams.get('url') || '';
  const targetUrl = assertSafePublicHttpUrl(targetRaw);
  if (!targetUrl) {
    return jsonResponse({ error: 'URL de subtítulos inválida.' }, 400);
  }

  const upstream = await fetchWithTimeout(targetUrl.toString(), 4000, {
    Referer: `${targetUrl.origin}/`,
    Accept: 'text/vtt, text/plain, application/x-subrip, */*',
  });

  if (!upstream || !upstream.ok) {
    return new Response('Subtitle not available', { status: 502, headers: CORS_HEADERS });
  }

  const text = await upstream.text();
  if (!text || text.length > 2_000_000 || /^\s*<!doctype\s+html/i.test(text)) {
    return new Response('Invalid subtitle content', { status: 415, headers: CORS_HEADERS });
  }

  const vttBody = convertSrtTextToVtt(text);
  return new Response(vttBody, {
    status: 200,
    headers: {
      'Content-Type': 'text/vtt; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      ...CORS_HEADERS,
    },
  });
}

async function handleMediaProxy(request: Request, url: URL): Promise<Response> {
  const targetRaw = url.searchParams.get('url') || '';
  const targetUrl = assertSafePublicHttpUrl(targetRaw);
  if (!targetUrl) {
    return jsonResponse({ error: 'URL de stream inválida.' }, 400);
  }

  const refRaw = url.searchParams.get('ref') || '';
  const safeRef = assertSafePublicHttpUrl(refRaw);
  const reqHeaders = new Headers({
    'User-Agent': USER_AGENT,
    Accept: '*/*',
  });
  if (safeRef) {
    reqHeaders.set('Referer', safeRef.toString());
    reqHeaders.set('Origin', safeRef.origin);
  }
  const rangeHeader = request.headers.get('Range');
  if (rangeHeader && /^bytes=\d*-\d*$/i.test(rangeHeader.trim())) {
    reqHeaders.set('Range', rangeHeader.trim());
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8500);
  let upstream: Response;
  try {
    upstream = await fetch(targetUrl.toString(), {
      method: request.method === 'HEAD' ? 'HEAD' : 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: reqHeaders,
    });
  } catch {
    return new Response('Upstream media fetch failed', { status: 502, headers: CORS_HEADERS });
  } finally {
    clearTimeout(timer);
  }

  if (!upstream.ok && upstream.status !== 206) {
    return new Response(`Upstream status ${upstream.status}`, {
      status: upstream.status,
      headers: CORS_HEADERS,
    });
  }

  const ctype = (upstream.headers.get('content-type') || '').toLowerCase();
  const isPlaylist =
    targetUrl.pathname.toLowerCase().endsWith('.m3u8') ||
    ctype.includes('mpegurl') ||
    ctype.includes('x-mpegurl');

  if (isPlaylist) {
    const manifestText = await upstream.text();
    if (!manifestText.includes('#EXTM3U')) {
      return new Response('Invalid HLS playlist', { status: 415, headers: CORS_HEADERS });
    }
    const finalManifestUrl = assertSafePublicHttpUrl(upstream.url || targetUrl.toString()) || targetUrl;
    const rewritten = rewriteM3u8Manifest(
      manifestText,
      finalManifestUrl,
      url.origin,
      safeRef ? safeRef.toString() : undefined
    );
    return new Response(rewritten, {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.apple.mpegurl',
        'Cache-Control': 'no-cache',
        ...CORS_HEADERS,
      },
    });
  }

  // Allow only binary/media segments & direct video streams (block raw HTML phishing/pages)
  if (ctype.includes('text/html') || ctype.includes('application/xhtml')) {
    return new Response('Unsupported media MIME type', { status: 415, headers: CORS_HEADERS });
  }

  const outHeaders = new Headers(CORS_HEADERS);
  outHeaders.set('Content-Type', upstream.headers.get('content-type') || 'video/mp2t');
  const acceptRanges = upstream.headers.get('accept-ranges');
  const contentRange = upstream.headers.get('content-range');
  const contentLength = upstream.headers.get('content-length');
  if (acceptRanges) outHeaders.set('Accept-Ranges', acceptRanges);
  if (contentRange) outHeaders.set('Content-Range', contentRange);
  if (contentLength) outHeaders.set('Content-Length', contentLength);
  outHeaders.set('Cache-Control', 'public, max-age=120');

  return new Response(upstream.body, {
    status: upstream.status,
    headers: outHeaders,
  });
}

export async function handleApiRequest(
  request: Request,
  env: ExtractorEnv = {}
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/')) return null;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse({ error: 'Método no permitido.' }, 405);
  }

  if (url.pathname === '/api/health') {
    return jsonResponse({ ok: true });
  }

  if (url.pathname === '/api/html5') {
    return handleHtml5Extract(url, env);
  }

  if (url.pathname === '/api/subtitles') {
    return handleSubtitleProxy(url);
  }

  if (url.pathname === '/api/proxy') {
    return handleMediaProxy(request, url);
  }

  return jsonResponse({ error: 'Ruta API no encontrada.' }, 404);
}
