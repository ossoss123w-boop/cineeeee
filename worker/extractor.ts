export type Html5Mode =
  | 'sub-es'
  | 'sub-ar'
  | 'sub-ar-pro'
  | 'dub-es'
  | 'dub-es-alt'
  | 'dub-es-multi';

export interface ExtractorEnv {
  EXTRACTOR_UPSTREAM_URL?: string;
  WYZIE_API_KEY?: string;
  SUBDL_API_KEY?: string;
}

export interface Html5Mirror {
  id: string;
  label: string;
  videoUrl: string;
  subtitleUrl: string;
  sourceName: string;
  lang: string;
}

export interface Html5ExtractResult {
  status: 'ready' | 'embed_fallback';
  mode: Html5Mode;
  videoUrl: string;
  subtitleUrl: string;
  qualityLabel: string;
  sourceName: string;
  fallbackProviderId: string;
  mirrors: Html5Mirror[];
}

export interface SpanishMirrorEntry {
  id: string;
  label: string;
  lang: 'LAT' | 'ESP';
  server: string;
  quality: string;
  embedUrl: string;
}

export interface SpanishMirrorsResult {
  mirrors: SpanishMirrorEntry[];
  sourcesChecked: string[];
}

const MEMORY_CACHE = new Map<string, { expiresAt: number; payload: Html5ExtractResult }>();
const SPANISH_MIRRORS_CACHE = new Map<
  string,
  { expiresAt: number; payload: SpanishMirrorsResult }
>();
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
  autoembed: [33, 36, 35, 46, 22, 86, 92, 85, 224, 253, 251, 249, 248, 201, 201, 215, 221, 238, 170, 171, 250],
  xpass: [33, 36, 35, 46, 22, 86, 92, 85, 241, 228, 238, 239, 179, 220, 219, 211, 202, 179, 233, 186, 186, 172, 204, 143, 222],
  vidfast: [33, 36, 35, 46, 22, 86, 92, 85, 247, 225, 235, 240, 252, 215, 223, 156, 207, 163, 232],
  apiplayer: [33, 36, 35, 46, 22, 86, 92, 85, 224, 248, 230, 230, 241, 197, 210, 215, 203, 238, 181, 187, 250, 185, 142, 136, 148, 156, 208],
  anyembed: [33, 36, 35, 46, 22, 86, 92, 85, 224, 230, 246, 243, 240, 198, 206, 214, 151, 184, 190, 180, 250, 185, 142, 136, 148, 156, 208],
  vidsrcsu: [33, 36, 35, 46, 22, 86, 92, 85, 247, 225, 235, 229, 239, 199, 133, 193, 204, 239, 162, 163, 183, 185, 135, 197],
  xupalace: [33, 36, 35, 46, 22, 86, 92, 85, 249, 253, 255, 247, 241, 197, 200, 215, 151, 175, 181, 169, 250, 170, 138, 142, 148, 151, 208],
  vimeus: [33, 36, 35, 46, 22, 86, 92, 85, 247, 225, 226, 243, 232, 215, 133, 220, 220, 180, 232, 171, 250],
  embed69: [33, 36, 35, 46, 22, 86, 92, 85, 228, 229, 237, 243, 249, 146, 146, 156, 214, 178, 160, 225, 179, 243],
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
  if (!trimmed || trimmed.length > 4000) return null;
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
  refererUrl?: string,
  originUrl?: string
): string {
  const refSuffix = refererUrl ? `&ref=${encodeURIComponent(refererUrl)}` : '';
  const origSuffix = originUrl ? `&orig=${encodeURIComponent(originUrl)}` : '';
  const buildProxy = (absUrl: string) =>
    `${proxyEndpointOrigin}/api/proxy?url=${encodeURIComponent(absUrl)}${refSuffix}${origSuffix}`;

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

export function unpackDeanEdwards(htmlOrScript: string): string {
  const m = htmlOrScript.match(
    /eval\(function\(p,a,c,k,e,d\)\{[\s\S]*?return p\}\('([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/
  );
  if (!m) return '';
  const [, payload, aStr, cStr, kStr] = m;
  const radix = Number(aStr);
  let count = Number(cStr);
  if (!Number.isFinite(radix) || radix < 2 || radix > 62 || !Number.isFinite(count) || count > 20000) {
    return '';
  }
  const tokens = kStr.split('|');
  const encodeBase = (num: number): string => {
    const prefix = num < radix ? '' : encodeBase(Math.floor(num / radix));
    const rem = num % radix;
    const ch = rem > 35 ? String.fromCharCode(rem + 29) : rem.toString(36);
    return prefix + ch;
  };
  const dict: Record<string, string> = Object.create(null);
  while (count > 0) {
    count -= 1;
    const key = encodeBase(count);
    dict[key] = tokens[count] || key;
  }
  return payload.replace(/\b\w+\b/g, (word) => dict[word] || word);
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

  const unpacked = unpackDeanEdwards(body);
  const combined = unpacked ? `${unpacked}\n${body}` : body;

  const pushStream = (candidate: string) => {
    const normalized = normalizeCandidateUrl(candidate, baseUrl);
    if (!normalized || seenStreams.has(normalized)) return;
    if (/\.(png|jpg|jpeg|webp|gif|svg|css|js|vtt|srt)(\?|$)/i.test(normalized)) return;
    seenStreams.add(normalized);
    streams.push(normalized);
  };

  // Match .m3u8, master.txt playlists, and .mp4 URLs in scripts, JSON, or HTML attributes
  const mediaRegex =
    /https?:\\?\/\\?\/[^"'\s<>`]+?(?:\.(?:m3u8|mp4)|master\.txt)(?:\?[^"'\s<>`]*)?/gi;
  let match: RegExpExecArray | null;
  while ((match = mediaRegex.exec(combined)) !== null) {
    pushStream(match[0]);
  }

  // Match JSON file/url keys with relative or absolute paths
  const jsonSourceRegex =
    /"(?:file|url|src|hls\d*|stream|source)"\s*:\s*"([^"\\]+?(?:\.(?:m3u8|mp4)|master\.txt)[^"]*)"/gi;
  while ((match = jsonSourceRegex.exec(combined)) !== null) {
    pushStream(match[1]);
  }

  // Decode Base64 chunks that occasionally hide m3u8 URLs
  const b64Regex = /atob\(\s*['"]([A-Za-z0-9+/=]{24,600})['"]\s*\)/g;
  while ((match = b64Regex.exec(combined)) !== null) {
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
  while ((match = iframeRegex.exec(combined)) !== null) {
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

  // Prefer .m3u8 master playlists over .txt or .mp4
  streams.sort((a, b) => {
    const score = (u: string) =>
      (u.includes('master.m3u8') ? 6 : 0) +
      (u.includes('.m3u8') ? 4 : 0) +
      (u.includes('master.txt') ? 2 : 0) +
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
  const hasImdb = /^tt\d{5,12}$/.test(imdbId);
  const targetLang3 = lang === 'ar' ? 'ara' : 'spa';

  // 1. Keyless Stremio OpenSubtitles v3 addon JSON (UTF-8 ready, fastest & highest reliability)
  if (hasImdb) {
    const stremioType = tipo === 'tv' ? 'series' : 'movie';
    const stremioId = tipo === 'tv' ? `${imdbId}:${season}:${episode}` : imdbId;
    const stremUrl = `https://opensubtitles-v3.strem.io/subtitles/${stremioType}/${stremioId}.json`;
    const stremRes = await fetchWithTimeout(stremUrl, 3200, { Accept: 'application/json' });
    if (stremRes && stremRes.ok) {
      try {
        const data = (await stremRes.json()) as {
          subtitles?: Array<{
            url?: string;
            lang?: string;
            releaseFormat?: string;
            movieReleaseName?: string;
            subtitleFileName?: string;
          }>;
        };
        const list = Array.isArray(data.subtitles) ? data.subtitles : [];
        const langMatches = list.filter((s) => {
          const code = (s.lang || '').toLowerCase();
          return lang === 'ar'
            ? code === 'ara' || code === 'ar'
            : code === 'spa' || code === 'es' || code === 'spl';
        });
        if (langMatches.length > 0) {
          langMatches.sort((a, b) => {
            const score = (item: typeof a) => {
              const rel = `${item.releaseFormat || ''} ${item.movieReleaseName || ''} ${item.subtitleFileName || ''}`.toLowerCase();
              let s = 0;
              if (rel.includes('bluray') || rel.includes('web') || rel.includes('1080') || rel.includes('720')) s += 4;
              if (rel.includes('cam') || rel.includes('telesync') || rel.includes('hdcam') || /\bts\b/.test(rel)) s -= 5;
              return s;
            };
            return score(b) - score(a);
          });
          const picked = langMatches.find((s) => assertSafePublicHttpUrl(s.url || ''));
          if (picked?.url) {
            return `${origin}/api/subtitles?url=${encodeURIComponent(picked.url)}`;
          }
        }
      } catch {
        // Continue to next keyless subtitle provider
      }
    }

    // 2. Keyless OpenSubtitles REST API fallback (gunzips & converts CP1256/CP1252 automatically)
    const numericImdb = imdbId.replace(/^tt/, '');
    const restUrl =
      tipo === 'tv'
        ? `https://rest.opensubtitles.org/search/episode-${episode}/imdbid-${numericImdb}/season-${season}/sublanguageid-${targetLang3}`
        : `https://rest.opensubtitles.org/search/imdbid-${numericImdb}/sublanguageid-${targetLang3}`;
    const restRes = await fetchWithTimeout(restUrl, 3200, {
      'X-User-Agent': 'VLSub 0.10.2',
      Accept: 'application/json',
    });
    if (restRes && restRes.ok) {
      try {
        const rows = (await restRes.json()) as Array<{
          SubDownloadLink?: string;
          SubEncoding?: string;
          SubBad?: string;
          MovieReleaseName?: string;
          SubFormat?: string;
        }>;
        if (Array.isArray(rows) && rows.length > 0) {
          const candidates = rows.filter(
            (r) =>
              r.SubBad !== '1' &&
              (!r.SubFormat || r.SubFormat.toLowerCase() === 'srt' || r.SubFormat.toLowerCase() === 'vtt') &&
              assertSafePublicHttpUrl(r.SubDownloadLink || '')
          );
          const picked = candidates[0] || rows.find((r) => assertSafePublicHttpUrl(r.SubDownloadLink || ''));
          if (picked?.SubDownloadLink) {
            const enc = (picked.SubEncoding || (lang === 'ar' ? 'CP1256' : 'CP1252')).trim();
            return `${origin}/api/subtitles?url=${encodeURIComponent(
              picked.SubDownloadLink
            )}&enc=${encodeURIComponent(enc)}`;
          }
        }
      } catch {
        // Continue to optional keyed subtitle providers
      }
    }
  }

  // 3. Optional Wyzie Subs search (when WYZIE_API_KEY is configured)
  if (env.WYZIE_API_KEY) {
    const wyzieUrl = new URL('https://sub.wyzie.io/search');
    wyzieUrl.searchParams.set('id', hasImdb ? imdbId : String(tmdbId));
    wyzieUrl.searchParams.set('language', lang);
    wyzieUrl.searchParams.set('key', env.WYZIE_API_KEY);
    if (tipo === 'tv') {
      wyzieUrl.searchParams.set('season', String(season));
      wyzieUrl.searchParams.set('episode', String(episode));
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
        // Continue to optional SubDL
      }
    }
  }

  // 4. Optional SubDL API if SUBDL_API_KEY env var is configured
  if (env.SUBDL_API_KEY) {
    const subdlUrl = new URL('https://api.subdl.com/api/v1/subtitles');
    subdlUrl.searchParams.set('api_key', env.SUBDL_API_KEY);
    if (hasImdb) subdlUrl.searchParams.set('imdb_id', imdbId);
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

async function probePageForDirectStreams(
  pageUrl: string,
  refererOrigin: string,
  depth = 0
): Promise<Array<{ streamUrl: string; referer: string }>> {
  const res = await fetchWithTimeout(pageUrl, 3200, {
    Referer: refererOrigin,
    Origin: refererOrigin.replace(/\/+$/, ''),
    Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
  });
  if (!res || !res.ok) return [];

  const finalBase = assertSafePublicHttpUrl(res.url || pageUrl);
  if (!finalBase) return [];

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('mpegurl') || contentType.includes('video/')) {
    return [{ streamUrl: finalBase.toString(), referer: `${finalBase.origin}/` }];
  }

  const text = await res.text();
  if (!text || text.length > 1_500_000) return [];

  const extracted = extractMediaLinksFromText(text, finalBase);
  if (extracted.streams.length > 0) {
    return extracted.streams.slice(0, 3).map((streamUrl) => ({
      streamUrl,
      referer: `${finalBase.origin}/`,
    }));
  }

  if (depth < 2 && extracted.iframes.length > 0) {
    const out: Array<{ streamUrl: string; referer: string }> = [];
    for (const nextIframe of extracted.iframes.slice(0, 2)) {
      const nested = await probePageForDirectStreams(nextIframe, `${finalBase.origin}/`, depth + 1);
      if (nested.length > 0) out.push(...nested);
    }
    if (out.length > 0) return out;
  }

  // Handle single-hop JS location redirects used by VOE-style players
  if (depth < 2) {
    const redirectMatch = text.match(/window\.location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/i);
    if (redirectMatch && redirectMatch[1]) {
      const safeNext = assertSafePublicHttpUrl(redirectMatch[1]);
      if (safeNext && safeNext.toString() !== finalBase.toString()) {
        return probePageForDirectStreams(safeNext.toString(), `${finalBase.origin}/`, depth + 1);
      }
    }
  }
  return [];
}

interface ExtractedStreamHit {
  streamUrl: string;
  referer: string;
  originHeader?: string;
  sourceName: string;
  label: string;
  lang: string;
  subFromUpstream?: string;
}

const VIDORA_PLAYER_KEY = 'f3b72e73c80c9a996574379798703796a1936efa3516a7105cb0e43048b46b5a';

export function unwrapVidprimeProxyUrl(
  rawUrl: string,
  fallbackReferer: string
): { streamUrl: string; referer: string; originHeader: string } | null {
  const safeRaw = assertSafePublicHttpUrl(rawUrl);
  if (!safeRaw) return null;

  let streamUrl = safeRaw.toString();
  let referer = fallbackReferer;
  let originHeader = '';

  const innerRaw = safeRaw.searchParams.get('url');
  if (innerRaw) {
    const safeInner = assertSafePublicHttpUrl(innerRaw);
    if (!safeInner) return null;
    streamUrl = safeInner.toString();

    const dataB64 = safeRaw.searchParams.get('data') || '';
    if (dataB64) {
      try {
        const decoded = atob(dataB64);
        for (const part of decoded.split('|')) {
          const eq = part.indexOf('=');
          if (eq <= 0) continue;
          const k = part.slice(0, eq).trim().toLowerCase();
          const v = part.slice(eq + 1).trim();
          const safeHeaderUrl = assertSafePublicHttpUrl(v);
          if (!safeHeaderUrl) continue;
          if (k === 'referer') referer = safeHeaderUrl.toString();
          else if (k === 'origin') originHeader = safeHeaderUrl.origin;
        }
      } catch {
        // Ignore malformed Base64 header hints and fall back cleanly
      }
    }
  }

  return { streamUrl, referer, originHeader };
}

function pickSubtitleTrack(
  tracks: Array<{ file?: string; label?: string; kind?: string }> | undefined,
  preferArabic: boolean
): string {
  if (!Array.isArray(tracks) || tracks.length === 0) return '';
  const pattern = preferArabic ? /arab|ar\b|العربية/i : /span|esp|es\b/i;
  const hit = tracks.find(
    (t) =>
      t?.file &&
      assertSafePublicHttpUrl(t.file) &&
      pattern.test(`${t.label || ''} ${t.kind || ''}`)
  );
  return hit?.file || '';
}

const VIDPRIME_HLS_SOURCES: ReadonlyArray<{ key: string; name: string }> = [
  { key: 'h5kq', name: 'Pulse' },
  { key: 'x9pv', name: 'Nimbus' },
  { key: 'w7dn', name: 'Quasar' },
];

async function extractFromVidprimeApi(
  tipo: 'movie' | 'tv',
  tmdbId: number,
  season: number,
  episode: number,
  preferArabicSub = false
): Promise<ExtractedStreamHit[]> {
  const base = decodeHostBytes(HOST_BYTES.vidprime).replace(/\/+$/, '');
  const endpointBase =
    tipo === 'tv'
      ? `${base}/api/vidora/v1/tv/${tmdbId}/${season}/${episode}`
      : `${base}/api/vidora/v1/movie/${tmdbId}`;

  const fetchSourceJson = async (srcKey: string) => {
    const res = await fetchWithTimeout(`${endpointBase}?source=${srcKey}`, 8000, {
      Referer: `${base}/`,
      Accept: 'application/json',
      'x-player-key': VIDORA_PLAYER_KEY,
    });
    if (!res || !res.ok) return null;
    try {
      const txt = await res.text();
      if (!txt.trim().startsWith('{')) return null;
      return JSON.parse(txt) as {
        result?: boolean;
        sources?: Array<{
          url?: string;
          tracks?: Array<{ file?: string; label?: string; kind?: string }>;
        }>;
      };
    } catch {
      return null;
    }
  };

  // Query all 3 verified VidPrime HLS providers (+ p9fx track harvest when Arabic is requested) in parallel
  const [sourcePayloads, extraTrackJson] = await Promise.all([
    Promise.all(
      VIDPRIME_HLS_SOURCES.map(async (src) => ({
        src,
        json: await fetchSourceJson(src.key),
      }))
    ),
    preferArabicSub ? fetchSourceJson('p9fx') : Promise.resolve(null),
  ]);

  let harvestedTrackSub = '';
  for (const s of extraTrackJson?.sources || []) {
    const found = pickSubtitleTrack(s.tracks, preferArabicSub);
    if (found) {
      harvestedTrackSub = found;
      break;
    }
  }

  const hits: ExtractedStreamHit[] = [];
  await Promise.all(
    sourcePayloads.map(async ({ src, json }) => {
      const firstSource = json?.sources?.[0];
      if (!json?.result || !firstSource?.url) return;

      const unwrapped = unwrapVidprimeProxyUrl(firstSource.url, `${base}/`);
      if (!unwrapped) return;

      const verifyHeaders: Record<string, string> = {
        Referer: unwrapped.referer,
      };
      if (unwrapped.originHeader) {
        verifyHeaders.Origin = unwrapped.originHeader;
      }

      const verifyRes = await fetchWithTimeout(unwrapped.streamUrl, 6000, verifyHeaders);
      if (!verifyRes || !verifyRes.ok) return;
      const head = await verifyRes.text();
      if (!head.includes('#EXTM3U')) return;

      const subUrl = pickSubtitleTrack(firstSource.tracks, preferArabicSub) || harvestedTrackSub;
      hits.push({
        streamUrl: unwrapped.streamUrl,
        referer: unwrapped.referer,
        originHeader: unwrapped.originHeader,
        sourceName: `HTML5 · Máx. Calidad (${src.name})`,
        label: `HD Directo · ${src.name}`,
        lang: preferArabicSub ? 'AR' : 'MULTI',
        subFromUpstream: subUrl,
      });
    })
  );

  // Preserve deterministic order (Pulse -> Nimbus -> Quasar)
  const orderMap = new Map(VIDPRIME_HLS_SOURCES.map((s, idx) => [s.name, idx]));
  hits.sort((a, b) => {
    const idxA = VIDPRIME_HLS_SOURCES.findIndex((s) => a.label.includes(s.name));
    const idxB = VIDPRIME_HLS_SOURCES.findIndex((s) => b.label.includes(s.name));
    return (idxA >= 0 ? idxA : 99) - (idxB >= 0 ? idxB : 99);
  });
  void orderMap;

  return hits;
}

interface DecryptedEmbedEntry {
  url: string;
  lang: string;
  serverName: string;
  pageReferer: string;
}

function formatServerLabel(serverName: string): string {
  const lower = serverName.toLowerCase();
  if (lower.includes('vidhide')) return 'VidHide';
  if (lower.includes('streamwish') || lower.includes('hlswish')) return 'StreamWish';
  if (lower.includes('voe')) return 'VOE';
  if (lower.includes('filemoon')) return 'FileMoon';
  if (lower.includes('dood')) return 'Dood';
  if (lower.includes('uqload')) return 'Uqload';
  if (lower.includes('goodstream')) return 'GoodStream';
  return lower ? lower.charAt(0).toUpperCase() + lower.slice(1) : 'Espejo';
}

async function decryptEmbed69Entries(
  tipo: 'movie' | 'tv',
  imdbId: string,
  season: number,
  episode: number,
  allowedLanguages: string[]
): Promise<DecryptedEmbedEntry[]> {
  if (!/^tt\d{5,12}$/.test(imdbId)) return [];
  const epPad = String(episode).padStart(2, '0');
  const embed69Base = decodeHostBytes(HOST_BYTES.embed69);
  const xupalaceBase = decodeHostBytes(HOST_BYTES.xupalace).replace(/\/+$/, '');
  const primaryPages = [
    tipo === 'tv'
      ? `${embed69Base}${imdbId}-${season}x${epPad}`
      : `${embed69Base}${imdbId}`,
    tipo === 'tv'
      ? `${xupalaceBase}/${imdbId}-${season}x${epPad}/`
      : `${xupalaceBase}/${imdbId}/`,
  ];

  let html = '';
  let pageReferer = `${new URL(embed69Base).origin}/`;
  for (const pageUrl of primaryPages) {
    const res = await fetchWithTimeout(pageUrl, 4000, {
      Referer: pageReferer,
      Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
    });
    if (res && res.ok) {
      const candidateHtml = await res.text();
      if (candidateHtml.includes('dataLink') && candidateHtml.includes('LINK_CHALLENGE')) {
        html = candidateHtml;
        const resolvedBase = assertSafePublicHttpUrl(res.url || pageUrl);
        if (resolvedBase) pageReferer = `${resolvedBase.origin}/`;
        break;
      }
    }
  }
  if (!html) return [];

  const dataMatch = html.match(/let\s+dataLink\s*=\s*(\[[\s\S]*?\]);/);
  const chMatch = html.match(/LINK_CHALLENGE\s*=\s*['"]([a-f0-9]+)['"]/i);
  const saltMatch = html.match(/LINK_SALT\s*=\s*['"]([a-f0-9]+)['"]/i);
  if (!dataMatch || !chMatch || !saltMatch) return [];

  try {
    const groups = JSON.parse(dataMatch[1]) as Array<{
      video_language?: string;
      sortedEmbeds?: Array<{ servername?: string; link?: string }>;
    }>;
    if (!Array.isArray(groups) || groups.length === 0) return [];

    // Derive AES-256-CBC key via Web Crypto SHA-256
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(chMatch[1] + saltMatch[1])
    );
    const aesKey = await crypto.subtle.importKey(
      'raw',
      new Uint8Array(digest).slice(0, 32),
      { name: 'AES-CBC' },
      false,
      ['decrypt']
    );

    const orderedGroups = [...groups]
      .filter((g) => allowedLanguages.includes((g.video_language || '').toUpperCase()))
      .sort((a, b) => {
        const idxA = allowedLanguages.indexOf((a.video_language || '').toUpperCase());
        const idxB = allowedLanguages.indexOf((b.video_language || '').toUpperCase());
        return idxA - idxB;
      });
    if (orderedGroups.length === 0) return [];

    const out: DecryptedEmbedEntry[] = [];
    for (const grp of orderedGroups) {
      const embeds = [...(grp.sortedEmbeds || [])].sort((a, b) => {
        const s = (name = '') =>
          name === 'vidhide'
            ? 5
            : name === 'filemoon'
              ? 4
              : name === 'streamwish'
                ? 3
                : name === 'voe'
                  ? 2
                  : 1;
        return s(b.servername) - s(a.servername);
      });
      for (const srv of embeds) {
        if (!srv.link) continue;
        try {
          const raw = Uint8Array.from(atob(srv.link), (c) => c.charCodeAt(0));
          if (raw.length <= 16) continue;
          const plainBuf = await crypto.subtle.decrypt(
            { name: 'AES-CBC', iv: raw.slice(0, 16) },
            aesKey,
            raw.slice(16)
          );
          const decodedUrl = new TextDecoder().decode(plainBuf).replace(/`/g, '').trim();
          if (assertSafePublicHttpUrl(decodedUrl)) {
            out.push({
              url: decodedUrl,
              lang: (grp.video_language || 'LAT').toUpperCase(),
              serverName: (srv.servername || 'mirror').toLowerCase(),
              pageReferer,
            });
          }
        } catch {
          // Ignore single encrypted entry failure
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchVimeusSpanishMirrors(
  tipo: 'movie' | 'tv',
  tmdbId: number,
  season: number,
  episode: number
): Promise<SpanishMirrorEntry[]> {
  const base = decodeHostBytes(HOST_BYTES.vimeus);
  const pageUrl =
    tipo === 'tv'
      ? `${base}serie?tmdb=${tmdbId}&se=${season}&ep=${episode}`
      : `${base}movie?tmdb=${tmdbId}`;
  const res = await fetchWithTimeout(pageUrl, 4000, {
    Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
  });
  if (!res || !res.ok) return [];
  try {
    const html = await res.text();
    const dataMatch = html.match(/<script[^>]*id=["']data["'][^>]*>([\s\S]*?)<\/script>/i);
    if (!dataMatch) return [];
    const parsed = JSON.parse(dataMatch[1]) as {
      embeds?: Array<{
        lang?: string;
        quality?: string;
        server?: string;
        url?: string;
      }>;
    };
    const list = Array.isArray(parsed.embeds) ? parsed.embeds : [];
    const spanishOnly = list.filter((e) =>
      /latino|castellano|espa[ñn]ol|dual/i.test(e.lang || '')
    );
    if (spanishOnly.length === 0) return [];

    // Use the verified public vimeus.net player URL so playback loads cleanly inside iframe
    const first = spanishOnly[0];
    const isCastellano = /castellano|espa[ñn]a/i.test(first.lang || '');
    const quality = (first.quality || 'Full HD').trim();
    const serverLabel = (first.server || 'Vimeus').trim();
    const langCode: 'LAT' | 'ESP' = isCastellano ? 'ESP' : 'LAT';
    return [
      {
        id: `vimeus-${langCode.toLowerCase()}-0`,
        label: `${isCastellano ? 'Castellano' : 'Latino'} · Vimeus (${serverLabel})`,
        lang: langCode,
        server: `Vimeus`,
        quality,
        embedUrl: pageUrl,
      },
    ];
  } catch {
    return [];
  }
}

async function extractAllFromEmbed69Aes(
  tipo: 'movie' | 'tv',
  imdbId: string,
  season: number,
  episode: number,
  preferredLanguages: string[]
): Promise<ExtractedStreamHit[]> {
  const candidateUrls = await decryptEmbed69Entries(
    tipo,
    imdbId,
    season,
    episode,
    preferredLanguages
  );
  if (candidateUrls.length === 0) return [];

  // Probe decrypted embed mirrors in parallel (LAT & ESP, including VidHide/StreamWish/VOE)
  const probedBatches = await Promise.all(
    candidateUrls.slice(0, 8).map(async (c) => {
      const streams = await probePageForDirectStreams(c.url, c.pageReferer, 0);
      const langLabel =
        c.lang === 'LAT' ? 'Latino' : c.lang === 'ESP' ? 'Castellano' : 'VOSE';
      const hostLabel = formatServerLabel(c.serverName);
      return streams.map((hit, idx) => ({
        ...hit,
        lang: c.lang,
        sourceName: `HTML5 · ${langLabel} (${hostLabel}${idx > 0 ? ` ${idx + 1}` : ''})`,
        label: `${langLabel} · ${hostLabel}${idx > 0 ? ` #${idx + 1}` : ''}`,
      }));
    })
  );

  // Flatten and deduplicate by stream URL
  const seen = new Set<string>();
  const results: ExtractedStreamHit[] = [];
  for (const batch of probedBatches) {
    for (const hit of batch) {
      if (!hit || seen.has(hit.streamUrl)) continue;
      seen.add(hit.streamUrl);
      results.push(hit);
    }
  }
  return results;
}

async function handleSpanishMirrors(url: URL): Promise<Response> {
  const tipoRaw = (url.searchParams.get('type') || 'movie').toLowerCase();
  const tipo: 'movie' | 'tv' = tipoRaw === 'tv' ? 'tv' : 'movie';
  const tmdbId = Number(url.searchParams.get('tmdb') || 0);
  const season = Math.max(1, Math.min(200, Number(url.searchParams.get('s') || 1) || 1));
  const episode = Math.max(1, Math.min(5000, Number(url.searchParams.get('e') || 1) || 1));
  const imdbRaw = (url.searchParams.get('imdb') || '').trim();
  const imdbId = /^tt\d{5,12}$/.test(imdbRaw) ? imdbRaw : '';

  if (!Number.isFinite(tmdbId) || tmdbId <= 0 || tmdbId > 999_999_999) {
    return jsonResponse({ error: 'Identificador TMDB inválido.' }, 400);
  }

  const cacheKey = `${tipo}:${tmdbId}:${imdbId}:${season}:${episode}`;
  const cached = SPANISH_MIRRORS_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return jsonResponse(cached.payload, 200);
  }

  // Only genuine Spanish-dubbed sources (strictly LAT and ESP — ZERO English/SUB entries)
  const [vimeusMirrors, embed69Entries] = await Promise.all([
    fetchVimeusSpanishMirrors(tipo, tmdbId, season, episode),
    decryptEmbed69Entries(tipo, imdbId, season, episode, ['LAT', 'ESP']),
  ]);

  const seenUrls = new Set<string>();
  const mirrors: SpanishMirrorEntry[] = [];
  const pushMirror = (entry: SpanishMirrorEntry) => {
    if (!assertSafePublicHttpUrl(entry.embedUrl) || seenUrls.has(entry.embedUrl)) return;
    seenUrls.add(entry.embedUrl);
    mirrors.push(entry);
  };

  vimeusMirrors.forEach(pushMirror);

  const serverCounters = new Map<string, number>();
  for (const e of embed69Entries) {
    const langCode: 'LAT' | 'ESP' = e.lang === 'ESP' ? 'ESP' : 'LAT';
    const langLabel = langCode === 'ESP' ? 'Castellano' : 'Latino';
    const hostLabel = formatServerLabel(e.serverName);
    const counterKey = `${langCode}:${hostLabel}`;
    const n = (serverCounters.get(counterKey) || 0) + 1;
    serverCounters.set(counterKey, n);
    pushMirror({
      id: `${langCode.toLowerCase()}-${hostLabel.toLowerCase()}-${n}`,
      label: `${langLabel} · ${hostLabel}${n > 1 ? ` #${n}` : ''}`,
      lang: langCode,
      server: hostLabel,
      quality: 'HD',
      embedUrl: e.url,
    });
  }

  const payload: SpanishMirrorsResult = {
    mirrors: mirrors.slice(0, 12),
    sourcesChecked: ['Embed69 (LAT/ESP)', 'Vimeus (Latino Full HD)'],
  };

  if (SPANISH_MIRRORS_CACHE.size >= CACHE_MAX_ENTRIES) {
    const firstKey = SPANISH_MIRRORS_CACHE.keys().next().value;
    if (firstKey) SPANISH_MIRRORS_CACHE.delete(firstKey);
  }
  SPANISH_MIRRORS_CACHE.set(cacheKey, {
    expiresAt: Date.now() + (payload.mirrors.length > 0 ? CACHE_TTL_MS : 60_000),
    payload,
  });

  return jsonResponse(payload, 200);
}

function buildSourceCandidates(
  tipo: 'movie' | 'tv',
  tmdbId: number,
  season: number,
  episode: number,
  mode: Html5Mode
): Array<{ label: string; lang: string; url: string; referer: string }> {
  const list: Array<{ label: string; lang: string; url: string; referer: string }> = [];
  // Dubbed Spanish modes NEVER probe English/multi-language sites
  if (isDubMode(mode)) {
    return list;
  }
  const vidrockBase = decodeHostBytes(HOST_BYTES.vidrock);
  list.push({
    label: 'VidRock · Alt',
    lang: 'SUB',
    url:
      tipo === 'tv'
        ? `${vidrockBase}tv/${tmdbId}/${season}/${episode}`
        : `${vidrockBase}movie/${tmdbId}`,
    referer: vidrockBase,
  });
  return list;
}

function isDubMode(mode: Html5Mode): boolean {
  return mode === 'dub-es' || mode === 'dub-es-alt' || mode === 'dub-es-multi';
}

function parseHtml5Mode(raw: string): Html5Mode {
  const clean = raw.toLowerCase();
  if (
    clean === 'sub-ar' ||
    clean === 'sub-ar-pro' ||
    clean === 'dub-es' ||
    clean === 'dub-es-alt' ||
    clean === 'dub-es-multi'
  ) {
    return clean;
  }
  return 'sub-es';
}

function isArabicSubMode(mode: Html5Mode): boolean {
  return mode === 'sub-ar' || mode === 'sub-ar-pro';
}

async function handleHtml5Extract(url: URL, env: ExtractorEnv): Promise<Response> {
  const tipoRaw = (url.searchParams.get('type') || 'movie').toLowerCase();
  const tipo: 'movie' | 'tv' = tipoRaw === 'tv' ? 'tv' : 'movie';
  const tmdbId = Number(url.searchParams.get('tmdb') || 0);
  const season = Math.max(1, Math.min(200, Number(url.searchParams.get('s') || 1) || 1));
  const episode = Math.max(1, Math.min(5000, Number(url.searchParams.get('e') || 1) || 1));
  const imdbRaw = (url.searchParams.get('imdb') || '').trim();
  const imdbId = /^tt\d{5,12}$/.test(imdbRaw) ? imdbRaw : '';
  const mode = parseHtml5Mode(url.searchParams.get('mode') || 'sub-es');

  if (!Number.isFinite(tmdbId) || tmdbId <= 0 || tmdbId > 999_999_999) {
    return jsonResponse({ error: 'Identificador TMDB inválido.' }, 400);
  }

  const origin = url.origin;
  const cacheKey = `${origin}:v4:${tipo}:${tmdbId}:${imdbId}:${season}:${episode}:${mode}`;
  const cached = MEMORY_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return jsonResponse(cached.payload, 200);
  }

  // Strictly real Spanish-dubbed fallback for all dub-es* modes (NEVER English!)
  const fallbackProviderId =
    mode === 'dub-es'
      ? imdbId
        ? 'embed69-es'
        : 'vimeus-es'
      : mode === 'dub-es-alt' || mode === 'dub-es-multi'
        ? 'vimeus-es'
        : 'vidsrc-sh';

  const wantsArabic = isArabicSubMode(mode);
  // Run subtitle resolution (ES/AR) in parallel with stream extraction
  const subtitlePromise = !isDubMode(mode)
    ? resolveAutoSubtitleUrl(
        origin,
        tmdbId,
        imdbId,
        season,
        episode,
        tipo,
        wantsArabic ? 'ar' : 'es',
        env
      )
    : Promise.resolve('');

  const streamsPromise = (async (): Promise<ExtractedStreamHit[]> => {
    const collected: ExtractedStreamHit[] = [];
    const seen = new Set<string>();
    const pushUnique = (hit: ExtractedStreamHit | null) => {
      if (!hit || !assertSafePublicHttpUrl(hit.streamUrl) || seen.has(hit.streamUrl)) return;
      seen.add(hit.streamUrl);
      collected.push(hit);
    };

    // 1. Optional custom upstream extractor set via Worker/server env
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
            origin?: string;
            sourceName?: string;
          };
          if (json.videoUrl && assertSafePublicHttpUrl(json.videoUrl)) {
            pushUnique({
              streamUrl: json.videoUrl,
              referer:
                json.referer && assertSafePublicHttpUrl(json.referer)
                  ? json.referer
                  : customUpstream.origin,
              originHeader:
                json.origin && assertSafePublicHttpUrl(json.origin) ? json.origin : undefined,
              sourceName: json.sourceName || 'Extractor HTML5',
              label: json.sourceName || 'Servidor Principal',
              lang: isDubMode(mode) ? 'ES' : wantsArabic ? 'AR' : 'SUB',
              subFromUpstream:
                json.subtitleUrl && assertSafePublicHttpUrl(json.subtitleUrl)
                  ? json.subtitleUrl
                  : '',
            });
          }
        } catch {
          // Continue to built-in extractors
        }
      }
    }

    // 2. Built-in verified extractors per mode
    if (isDubMode(mode)) {
      // Strictly Latino & Castellano mirrors from Embed69/Xupalace (zero English fallbacks)
      const langOrder =
        mode === 'dub-es-alt' ? ['ESP', 'LAT'] : ['LAT', 'ESP'];
      const embed69Hits = await extractAllFromEmbed69Aes(
        tipo,
        imdbId,
        season,
        episode,
        langOrder
      );
      embed69Hits.forEach(pushUnique);

      if (mode === 'dub-es-alt' && collected.length > 1) {
        const hasEspFirst = collected[0].lang === 'ESP';
        if (!hasEspFirst) {
          const second = collected.splice(1, 1)[0];
          collected.unshift(second);
        }
      } else if (mode === 'dub-es-multi' && collected.length > 2) {
        const third = collected.splice(2, 1)[0];
        collected.unshift(third);
      }
    } else if (mode === 'sub-ar-pro') {
      // Arabic Pro runs all direct extractors in parallel to maximize ad-free mirrors
      const [vidprimeHits, subHits, candidateHits] = await Promise.all([
        extractFromVidprimeApi(tipo, tmdbId, season, episode, true),
        extractAllFromEmbed69Aes(tipo, imdbId, season, episode, ['SUB']),
        Promise.all(
          buildSourceCandidates(tipo, tmdbId, season, episode, mode).map(async (c) => {
            const hits = await probePageForDirectStreams(c.url, c.referer, 0);
            return hits[0]
              ? {
                  ...hits[0],
                  sourceName: `HTML5 · ${c.label}`,
                  label: c.label,
                  lang: 'AR',
                }
              : null;
          })
        ),
      ]);
      vidprimeHits.forEach(pushUnique);
      subHits.forEach(pushUnique);
      candidateHits.forEach(pushUnique);
    } else {
      const [vidprimeHits, subHits] = await Promise.all([
        extractFromVidprimeApi(tipo, tmdbId, season, episode, wantsArabic),
        extractAllFromEmbed69Aes(tipo, imdbId, season, episode, ['SUB']),
      ]);
      vidprimeHits.forEach(pushUnique);
      subHits.forEach(pushUnique);

      if (collected.length === 0) {
        const probes = await Promise.all(
          buildSourceCandidates(tipo, tmdbId, season, episode, mode).map(async (c) => {
            const hits = await probePageForDirectStreams(c.url, c.referer, 0);
            return hits[0]
              ? {
                  ...hits[0],
                  sourceName: `HTML5 · ${c.label}`,
                  label: c.label,
                  lang: c.lang,
                }
              : null;
          })
        );
        probes.forEach(pushUnique);
      }
    }

    return collected.slice(0, mode === 'sub-ar-pro' ? 10 : 8);
  })();

  const [resolvedSubtitleUrl, resolvedStreams] = await Promise.all([
    subtitlePromise,
    streamsPromise,
  ]);

  const toProxiedStreamUrl = (hit: ExtractedStreamHit): string => {
    const refPart = `&ref=${encodeURIComponent(hit.referer)}`;
    const origPart = hit.originHeader ? `&orig=${encodeURIComponent(hit.originHeader)}` : '';
    const proxied = `${origin}/api/proxy?url=${encodeURIComponent(hit.streamUrl)}${refPart}${origPart}`;
    return proxied.length <= 3200 ? proxied : hit.streamUrl;
  };

  const toProxiedSubUrl = (rawSub: string): string => {
    if (!rawSub) return '';
    const proxied = `${origin}/api/subtitles?url=${encodeURIComponent(rawSub)}`;
    return proxied.length <= 1500 ? proxied : '';
  };

  const primaryHit = resolvedStreams[0] || null;
  let finalSubtitleUrl = resolvedSubtitleUrl;
  if (!finalSubtitleUrl && primaryHit?.subFromUpstream) {
    finalSubtitleUrl = toProxiedSubUrl(primaryHit.subFromUpstream);
  }
  const safeFinalSub = finalSubtitleUrl.length <= 1500 ? finalSubtitleUrl : '';

  const mirrors: Html5Mirror[] = resolvedStreams.map((hit, idx) => ({
    id: `${mode}-m${idx}`,
    label: hit.label,
    videoUrl: toProxiedStreamUrl(hit),
    subtitleUrl: hit.subFromUpstream ? toProxiedSubUrl(hit.subFromUpstream) || safeFinalSub : safeFinalSub,
    sourceName: hit.sourceName,
    lang: hit.lang,
  }));

  let payload: Html5ExtractResult;
  if (primaryHit && mirrors.length > 0) {
    payload = {
      status: 'ready',
      mode,
      videoUrl: mirrors[0].videoUrl,
      subtitleUrl: safeFinalSub,
      qualityLabel: 'Máx. calidad (Auto)',
      sourceName: primaryHit.sourceName,
      fallbackProviderId,
      mirrors,
    };
  } else {
    payload = {
      status: 'embed_fallback',
      mode,
      videoUrl: '',
      subtitleUrl: safeFinalSub,
      qualityLabel: 'Embed HD',
      sourceName: 'Respaldo Embed',
      fallbackProviderId,
      mirrors: [],
    };
  }

  if (payload.status === 'ready') {
    if (MEMORY_CACHE.size >= CACHE_MAX_ENTRIES) {
      const firstKey = MEMORY_CACHE.keys().next().value;
      if (firstKey) MEMORY_CACHE.delete(firstKey);
    }
    MEMORY_CACHE.set(cacheKey, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      payload,
    });
  }

  return jsonResponse(payload, 200);
}

async function decodeSubtitleBytes(buf: ArrayBuffer, encodingHint: string): Promise<string> {
  let rawBytes = new Uint8Array(buf);

  // Transparently gunzip if OpenSubtitles .gz payload
  if (rawBytes.length >= 2 && rawBytes[0] === 0x1f && rawBytes[1] === 0x8b && typeof DecompressionStream !== 'undefined') {
    try {
      const stream = new Response(rawBytes).body!.pipeThrough(new DecompressionStream('gzip'));
      const decompressed = await new Response(stream).arrayBuffer();
      rawBytes = new Uint8Array(decompressed);
    } catch {
      // Fall back to original buffer if decompression fails
    }
  }

  // Try strict UTF-8 first; if invalid bytes appear, decode using OpenSubtitles charset (e.g. windows-1256 / windows-1252)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
  } catch {
    const lower = encodingHint.toLowerCase();
    const mapped =
      lower.includes('1256') || lower.includes('arab')
        ? 'windows-1256'
        : lower.includes('1252') || lower.includes('iso-8859')
          ? 'windows-1252'
          : 'windows-1252';
    try {
      return new TextDecoder(mapped).decode(rawBytes);
    } catch {
      return new TextDecoder('utf-8').decode(rawBytes);
    }
  }
}

async function handleSubtitleProxy(url: URL): Promise<Response> {
  const targetRaw = url.searchParams.get('url') || '';
  const encHint = (url.searchParams.get('enc') || '').slice(0, 32);
  const targetUrl = assertSafePublicHttpUrl(targetRaw);
  if (!targetUrl) {
    return jsonResponse({ error: 'URL de subtítulos inválida.' }, 400);
  }

  const upstream = await fetchWithTimeout(targetUrl.toString(), 4500, {
    Referer: `${targetUrl.origin}/`,
    Accept: 'text/vtt, text/plain, application/x-subrip, application/x-gzip, */*',
  });

  if (!upstream || !upstream.ok) {
    return new Response('Subtitle not available', { status: 502, headers: CORS_HEADERS });
  }

  const buf = await upstream.arrayBuffer();
  if (buf.byteLength === 0 || buf.byteLength > 2_500_000) {
    return new Response('Invalid subtitle content', { status: 415, headers: CORS_HEADERS });
  }

  const text = await decodeSubtitleBytes(buf, encHint);
  if (!text || /^\s*<!doctype\s+html/i.test(text)) {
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
  const origRaw = url.searchParams.get('orig') || '';
  const safeOrig = assertSafePublicHttpUrl(origRaw);
  const reqHeaders = new Headers({
    'User-Agent': USER_AGENT,
    Accept: '*/*',
  });
  if (safeRef) {
    reqHeaders.set('Referer', safeRef.toString());
    reqHeaders.set('Origin', safeOrig ? safeOrig.origin : safeRef.origin);
  } else if (safeOrig) {
    reqHeaders.set('Origin', safeOrig.origin);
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
  const lowerPath = targetUrl.pathname.toLowerCase();
  const isPlaylist =
    lowerPath.endsWith('.m3u8') ||
    lowerPath.endsWith('master.txt') ||
    ctype.includes('mpegurl') ||
    ctype.includes('x-mpegurl');

  if (request.method === 'HEAD') {
    const headHeaders = new Headers(CORS_HEADERS);
    headHeaders.set(
      'Content-Type',
      isPlaylist
        ? 'application/vnd.apple.mpegurl'
        : ctype.includes('text/html') || ctype.includes('text/plain')
          ? 'video/mp2t'
          : upstream.headers.get('content-type') || 'video/mp2t'
    );
    const acceptRanges = upstream.headers.get('accept-ranges');
    const contentLength = upstream.headers.get('content-length');
    if (acceptRanges) headHeaders.set('Accept-Ranges', acceptRanges);
    if (contentLength) headHeaders.set('Content-Length', contentLength);
    return new Response(null, { status: upstream.status, headers: headHeaders });
  }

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
      safeRef ? safeRef.toString() : undefined,
      safeOrig ? safeOrig.origin : undefined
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

  // Some video CDNs (e.g. Nimbus / Quasar) disguise MPEG-TS binary segments as text/html or text/plain.
  // Inspect only the first chunk zero-copy to distinguish true HTML error pages from binary video/M3U8.
  let responseBody: ReadableStream<Uint8Array> | null = upstream.body;
  let resolvedContentType = upstream.headers.get('content-type') || 'video/mp2t';

  if (
    responseBody &&
    (ctype.includes('text/html') ||
      ctype.includes('application/xhtml') ||
      ctype.includes('text/plain'))
  ) {
    const reader = responseBody.getReader();
    const firstRead = await reader.read();
    const firstChunk = firstRead.value;
    if (!firstChunk || firstChunk.byteLength === 0) {
      await reader.cancel().catch(() => {});
      return new Response('Empty media response', { status: 502, headers: CORS_HEADERS });
    }

    const sampleStr = new TextDecoder().decode(firstChunk.slice(0, Math.min(256, firstChunk.byteLength)));
    const trimmedSample = sampleStr.trimStart();

    if (trimmedSample.startsWith('#EXTM3U')) {
      const restChunks: Uint8Array[] = [firstChunk];
      let totalBytes = firstChunk.byteLength;
      while (!firstRead.done && totalBytes < 2_000_000) {
        const next = await reader.read();
        if (next.done || !next.value) break;
        restChunks.push(next.value);
        totalBytes += next.value.byteLength;
      }
      await reader.cancel().catch(() => {});
      const merged = new Uint8Array(totalBytes);
      let offset = 0;
      for (const c of restChunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
      const manifestText = new TextDecoder().decode(merged);
      const finalManifestUrl = assertSafePublicHttpUrl(upstream.url || targetUrl.toString()) || targetUrl;
      const rewritten = rewriteM3u8Manifest(
        manifestText,
        finalManifestUrl,
        url.origin,
        safeRef ? safeRef.toString() : undefined,
        safeOrig ? safeOrig.origin : undefined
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

    const isActualHtmlPage = /^(?:<!doctype|<html|<head|<title|<body|<script|<meta)/i.test(
      trimmedSample
    );
    if (isActualHtmlPage) {
      await reader.cancel().catch(() => {});
      return new Response('Unsupported media MIME type', { status: 415, headers: CORS_HEADERS });
    }

    // Valid binary segment disguised as text/html or text/plain (e.g. 0x47 MPEG-TS)
    resolvedContentType = firstChunk[0] === 0x47 ? 'video/mp2t' : 'application/octet-stream';
    responseBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(firstChunk);
      },
      async pull(controller) {
        const next = await reader.read();
        if (next.done) {
          controller.close();
        } else if (next.value) {
          controller.enqueue(next.value);
        }
      },
      async cancel(reason) {
        await reader.cancel(reason).catch(() => {});
      },
    });
  }

  const outHeaders = new Headers(CORS_HEADERS);
  outHeaders.set('Content-Type', resolvedContentType);
  const acceptRanges = upstream.headers.get('accept-ranges');
  const contentRange = upstream.headers.get('content-range');
  const contentLength = upstream.headers.get('content-length');
  if (acceptRanges) outHeaders.set('Accept-Ranges', acceptRanges);
  if (contentRange) outHeaders.set('Content-Range', contentRange);
  if (contentLength) outHeaders.set('Content-Length', contentLength);
  outHeaders.set('Cache-Control', 'public, max-age=120');

  return new Response(responseBody, {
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

  if (url.pathname === '/api/spanish-mirrors') {
    return handleSpanishMirrors(url);
  }

  if (url.pathname === '/api/subtitles') {
    return handleSubtitleProxy(url);
  }

  if (url.pathname === '/api/proxy') {
    return handleMediaProxy(request, url);
  }

  return jsonResponse({ error: 'Ruta API no encontrada.' }, 404);
}
