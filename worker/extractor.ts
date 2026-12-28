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
  audioGroup?: 'orig' | 'es-lat' | 'es-cast';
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

export interface MovieResolveResult {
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
  spanishMirrors?: SpanishMirrorEntry[];
  fallbackProviderId: string;
  fallbackEmbedUrl?: string;
}

export interface Html5SubtitleMirror {
  id: string;
  label: string;
  lang: 'ar' | 'es';
  url: string;
  sourceName?: string;
  autoTranslated?: boolean;
}

export interface Html5ExtractResult {
  status: 'ready' | 'embed_fallback';
  mode: Html5Mode;
  videoUrl: string;
  subtitleUrl: string;
  subtitleLang?: 'ar' | 'es';
  subtitleFallbackUsed?: boolean;
  subtitleMirrors?: Html5SubtitleMirror[];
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
const RESOLVE_CACHE = new Map<string, { expiresAt: number; payload: MovieResolveResult }>();
const SUBTITLE_VTT_CACHE = new Map<string, { expiresAt: number; body: string }>();
const SPANISH_MIRRORS_CACHE = new Map<
  string,
  { expiresAt: number; payload: SpanishMirrorsResult }
>();
const CACHE_TTL_MS = 20 * 60 * 1000;
const SUBTITLE_VTT_CACHE_TTL_MS = 30 * 60 * 1000;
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
  pelisplushd: [33, 36, 35, 46, 22, 86, 92, 85, 241, 237, 227, 255, 238, 212, 199, 199, 202, 168, 163, 224, 183, 166, 204],
  promox: [33, 36, 35, 46, 22, 86, 92, 85, 241, 250, 224, 251, 242, 220, 133, 196, 208, 164, 169, 171, 166, 168, 205, 140, 132, 150],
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

const SUBTITLE_SPAM_RE =
  /opensubtitles\.org|opensubtitles\.com|advertise your product|support us and become vip|subtitles downloaded from|downloaded from yts|yify-?subtitles|subscene\.com|addic7ed\.com|osdb\.link|podnapisi\.net|api\.opensubtitles/i;

export function stripSubtitleSpamFromVtt(vttText: string): string {
  const normalized = (vttText || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!normalized) return 'WEBVTT\n\n';
  const blocks = normalized.split(/\n{2,}/);
  const kept: string[] = [];
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    if (/^WEBVTT/i.test(trimmed)) {
      kept.push('WEBVTT');
      continue;
    }
    if (trimmed.includes('-->') && SUBTITLE_SPAM_RE.test(trimmed)) {
      continue;
    }
    kept.push(trimmed);
  }
  if (kept.length === 0 || !/^WEBVTT/i.test(kept[0])) {
    return `WEBVTT\n\n${kept.join('\n\n')}\n`;
  }
  return `${kept.join('\n\n')}\n`;
}

function parseVttSec(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 3) {
    return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  }
  if (parts.length === 2) {
    return Number(parts[0]) * 60 + Number(parts[1]);
  }
  return NaN;
}

function formatVttSec(sec: number): string {
  const clamped = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const rem = clamped % 60;
  const s = Math.floor(rem);
  const ms = Math.min(999, Math.round((rem - s) * 1000));
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

export function shiftVttTimestamps(vttText: string, offsetSeconds: number): string {
  if (!Number.isFinite(offsetSeconds) || Math.abs(offsetSeconds) < 0.05) {
    return vttText;
  }
  return vttText.replace(
    /(\d{1,2}:\d{2}:\d{2}[.,]\d{3}|\d{1,2}:\d{2}[.,]\d{3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[.,]\d{3}|\d{1,2}:\d{2}[.,]\d{3})/g,
    (_m, startRaw: string, endRaw: string) => {
      const s = parseVttSec(startRaw);
      const e = parseVttSec(endRaw);
      if (!Number.isFinite(s) || !Number.isFinite(e)) return _m;
      const nextS = Math.max(0, s + offsetSeconds);
      const nextE = Math.max(nextS + 0.25, e + offsetSeconds);
      return `${formatVttSec(nextS)} --> ${formatVttSec(nextE)}`;
    }
  );
}

function extractVttStartTimes(vttText: string, limit = 35): number[] {
  const times: number[] = [];
  const regex = /(\d{1,2}:\d{2}:\d{2}[.,]\d{3}|\d{1,2}:\d{2}[.,]\d{3})\s*-->/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(vttText)) !== null && times.length < limit) {
    const sec = parseVttSec(m[1]);
    if (Number.isFinite(sec) && sec > 1) times.push(sec);
  }
  return times;
}

export function computeAutoSyncOffsetSeconds(targetVtt: string, refVtt: string): number {
  const targetStarts = extractVttStartTimes(targetVtt, 30);
  const refStarts = extractVttStartTimes(refVtt, 30);
  if (targetStarts.length < 6 || refStarts.length < 6) return 0;

  // Estimate modal delta (ref - target) within 0.4s..30s
  const buckets = new Map<number, number>();
  const sampleCount = Math.min(targetStarts.length, refStarts.length);
  for (let i = 0; i < sampleCount; i += 1) {
    const delta = refStarts[i] - targetStarts[i];
    const absDelta = Math.abs(delta);
    if (absDelta >= 0.4 && absDelta <= 30) {
      const bucket = Math.round(delta * 2) / 2;
      buckets.set(bucket, (buckets.get(bucket) || 0) + 1);
    }
  }
  let bestDelta = 0;
  let bestCount = 0;
  for (const [bucket, count] of buckets.entries()) {
    if (count > bestCount) {
      bestCount = count;
      bestDelta = bucket;
    }
  }
  if (bestCount < Math.max(4, Math.floor(sampleCount * 0.4))) {
    return 0;
  }
  return bestDelta;
}

export function convertSrtTextToVtt(rawText: string): string {
  const clean = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!clean) return 'WEBVTT\n\n';
  if (/^WEBVTT/i.test(clean)) return stripSubtitleSpamFromVtt(`${clean}\n`);
  const withDotTimestamps = clean.replace(
    /(\d{1,2}:\d{2}:\d{2}),(\d{3})/g,
    (_m, hms: string, ms: string) => `${hms.padStart(8, '0')}.${ms}`
  );
  return stripSubtitleSpamFromVtt(`WEBVTT\n\n${withDotTimestamps}\n`);
}

async function translateVttCuesBatch(vttText: string, targetLang: 'es' | 'ar'): Promise<string> {
  const blocks = vttText.split(/\n{2,}/);
  const cueTexts: Array<{ blockIdx: number; headerLines: string[]; body: string }> = [];
  const outBlocks = [...blocks];

  for (let i = 0; i < blocks.length; i += 1) {
    const lines = blocks[i].split('\n');
    const tsIdx = lines.findIndex((l) => l.includes('-->'));
    if (tsIdx < 0) continue;
    const headerLines = lines.slice(0, tsIdx + 1);
    const body = lines
      .slice(tsIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .trim();
    if (!body) continue;
    cueTexts.push({ blockIdx: i, headerLines, body });
  }
  if (cueTexts.length === 0) return vttText;

  // Translate in chunks of up to 35 cues preserving exact timestamps 1:1
  const CHUNK_SIZE = 35;
  const maxCues = Math.min(cueTexts.length, 700);
  const sep = '\n|||\n';

  const translateChunk = async (slice: typeof cueTexts): Promise<string[] | null> => {
    const joined = slice.map((c) => c.body.replace(/\|\|\|/g, '/')).join(sep);
    const endpoint = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLang}&dt=t&q=${encodeURIComponent(joined)}`;
    const res = await fetchWithTimeout(endpoint, 3500, { Accept: 'application/json' });
    if (!res || !res.ok) return null;
    try {
      const json = (await res.json()) as unknown[];
      const segments = Array.isArray(json?.[0]) ? (json[0] as unknown[]) : [];
      const full = segments
        .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
        .join('');
      const split = full.split(/\s*\|\|\|\s*/);
      return split.length === slice.length ? split : null;
    } catch {
      return null;
    }
  };

  const chunks: Array<typeof cueTexts> = [];
  for (let i = 0; i < maxCues; i += CHUNK_SIZE) {
    chunks.push(cueTexts.slice(i, i + CHUNK_SIZE));
  }

  const translatedBatches = await Promise.all(chunks.map(translateChunk));
  for (let cIdx = 0; cIdx < chunks.length; cIdx += 1) {
    const slice = chunks[cIdx];
    const translated = translatedBatches[cIdx];
    if (!translated) continue;
    for (let j = 0; j < slice.length; j += 1) {
      const item = slice[j];
      const nextText = (translated[j] || item.body).trim();
      outBlocks[item.blockIdx] = `${item.headerLines.join('\n')}\n${nextText}`;
    }
  }
  return outBlocks.join('\n\n');
}

const ORIG_LANG_ALIASES: Record<string, RegExp> = {
  en: /\b(english|eng|en)\b/i,
  ko: /\b(korean|kor|ko|한국어)\b/i,
  ja: /\b(japanese|jpn|ja|日本語)\b/i,
  es: /\b(spanish|espa[ñn]ol|castellano|latino|spa|es)\b/i,
  fr: /\b(french|fran[cç]ais|fre|fra|fr)\b/i,
  de: /\b(german|deutsch|ger|deu|de)\b/i,
  it: /\b(italian|italiano|ita|it)\b/i,
  pt: /\b(portuguese|portugu[eê]s|por|pt|br)\b/i,
  zh: /\b(chinese|mandarin|cantonese|zho|chi|zh)\b/i,
  ar: /\b(arabic|ara|ar|العربية)\b/i,
  hi: /\b(hindi|hin|hi)\b/i,
  tr: /\b(turkish|tur|tr)\b/i,
  ru: /\b(russian|rus|ru)\b/i,
  th: /\b(thai|tha|th)\b/i,
  id: /\b(indonesian|ind|id)\b/i,
  ta: /\b(tamil|tam|ta)\b/i,
  te: /\b(telugu|tel|te)\b/i,
};

const INDIAN_DUB_LABEL_RE =
  /\b(hindi|hin|tamil|tam|telugu|tel|kannada|kan|malayalam|mal|bengali|ben|marathi|punjabi|gujarati|urdu|oriya|bhojpuri|assamese)\b/i;

const KNOWN_DUB_LABEL_RE =
  /\b(hindi|hin|tamil|tam|telugu|tel|kannada|kan|malayalam|mal|bengali|ben|marathi|punjabi|gujarati|urdu|oriya|bhojpuri|assamese|latino|castellano|espa[ñn]ol|spanish|dublado|portuguese|portugu[eê]s|french|fran[cç]ais|german|deutsch|italian|italiano|russian|turkish|arabic|indonesian|thai|vietnamese|korean|japanese|chinese|mandarin|cantonese|tagalog|filipino|english|eng|en)\b/i;

export function normalizeOrigLangCode(raw?: string): string {
  const clean = (raw || '').trim().toLowerCase().split(/[-_]/)[0];
  return /^[a-z]{2,3}$/.test(clean) ? clean : '';
}

export function isIndianOrForeignDubLabel(label: string, origLang = 'en'): boolean {
  const trimmed = (label || '').trim();
  if (!trimmed) return false;
  const normOrig = normalizeOrigLangCode(origLang) || 'en';
  const origRe = ORIG_LANG_ALIASES[normOrig];
  if (origRe && origRe.test(trimmed)) return false;
  if (INDIAN_DUB_LABEL_RE.test(trimmed)) return true;
  if (KNOWN_DUB_LABEL_RE.test(trimmed)) return true;
  return false;
}

export function isAllowedOriginalAudioLabel(
  label: string,
  origLang = 'en',
  allowEnglishFallback = false
): boolean {
  const trimmed = (label || '').trim().toLowerCase();
  if (!trimmed || trimmed === 'original' || trimmed === 'ost' || trimmed === 'und' || trimmed === 'default') {
    return true;
  }
  const normOrig = normalizeOrigLangCode(origLang) || 'en';
  const origRe = ORIG_LANG_ALIASES[normOrig];
  if (origRe && origRe.test(trimmed)) {
    return true;
  }
  if (INDIAN_DUB_LABEL_RE.test(trimmed)) {
    return false;
  }
  if (allowEnglishFallback && normOrig !== 'en' && ORIG_LANG_ALIASES.en.test(trimmed)) {
    return true;
  }
  return false;
}

export function isContaminatedIndianStreamUrl(rawUrl: string): boolean {
  return /\/(?:my)?hls_mps\//i.test(rawUrl || '');
}

export function inspectAndNormalizeAudioManifest(
  manifestText: string,
  origLang = 'en'
): { rejectedForeignOnly: boolean; rewrittenManifest: string } {
  const lines = manifestText.split(/\r?\n/);
  const audioIndices: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('#EXT-X-MEDIA:') && /TYPE=AUDIO\b/i.test(trimmed)) {
      audioIndices.push(i);
    }
  }
  if (audioIndices.length === 0) {
    return { rejectedForeignOnly: false, rewrittenManifest: manifestText };
  }

  const normOrig = normalizeOrigLangCode(origLang) || 'en';
  const origRe = ORIG_LANG_ALIASES[normOrig];

  const scored = audioIndices.map((lineIdx) => {
    const line = lines[lineIdx];
    const langVal = (line.match(/LANGUAGE="([^"]+)"/i)?.[1] || '').trim();
    const nameVal = (line.match(/NAME="([^"]+)"/i)?.[1] || '').trim();
    const combined = `${langVal} ${nameVal}`.trim();

    let score = 0;
    if (origRe && origRe.test(combined)) {
      score = 120;
    } else if (/\b(original|ost|default)\b/i.test(combined)) {
      score = 100;
    } else if (!combined || /\bund\b/i.test(combined)) {
      score = 40;
    } else if (isIndianOrForeignDubLabel(combined, normOrig)) {
      score = normOrig !== 'en' && ORIG_LANG_ALIASES.en.test(combined) ? 10 : -100;
    }
    return { lineIdx, score };
  });

  const best = [...scored].sort((a, b) => b.score - a.score)[0];
  if (!best || best.score < 0) {
    return { rejectedForeignOnly: true, rewrittenManifest: manifestText };
  }

  const updatedLines = [...lines];
  for (const item of scored) {
    let line = updatedLines[item.lineIdx];
    const isBest = item.lineIdx === best.lineIdx;
    const defVal = isBest ? 'YES' : 'NO';
    if (/DEFAULT=(?:YES|NO)/i.test(line)) {
      line = line.replace(/DEFAULT=(?:YES|NO)/gi, `DEFAULT=${defVal}`);
    } else {
      line = `${line},DEFAULT=${defVal}`;
    }
    if (/AUTOSELECT=(?:YES|NO)/i.test(line)) {
      line = line.replace(/AUTOSELECT=(?:YES|NO)/gi, `AUTOSELECT=${defVal}`);
    }
    updatedLines[item.lineIdx] = line;
  }

  return {
    rejectedForeignOnly: false,
    rewrittenManifest: updatedLines.join('\n'),
  };
}

const HEVC_MANIFEST_TOKEN_RE = /\b(?:hev1|hvc1|hevc|h265|dvh1|dvhe|main10|10bit)\b/i;

export function inspectAndFilterHevcManifest(manifestText: string): {
  allHevc: boolean;
  hasH264: boolean;
  filteredManifest: string;
} {
  const lines = manifestText.split(/\r?\n/);
  const streamIndices: number[] = [];
  let hevcCount = 0;
  let h264Count = 0;
  const dropIndices = new Set<number>();

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed.startsWith('#EXT-X-STREAM-INF:')) continue;
    streamIndices.push(i);
    const codecs = trimmed.match(/CODECS="([^"]+)"/i)?.[1] || '';
    const isHevc = HEVC_MANIFEST_TOKEN_RE.test(codecs) || HEVC_MANIFEST_TOKEN_RE.test(trimmed);
    const isH264 = /\bavc1/i.test(codecs);
    if (isH264) h264Count += 1;
    if (isHevc) {
      hevcCount += 1;
      dropIndices.add(i);
      if (i + 1 < lines.length && lines[i + 1].trim() && !lines[i + 1].trim().startsWith('#')) {
        dropIndices.add(i + 1);
      }
    }
  }

  if (streamIndices.length === 0) {
    return { allHevc: false, hasH264: false, filteredManifest: manifestText };
  }
  const allHevc = hevcCount > 0 && hevcCount >= streamIndices.length;
  if (allHevc || hevcCount === 0) {
    return { allHevc, hasH264: h264Count > 0, filteredManifest: manifestText };
  }

  const filteredLines = lines.filter((_, idx) => !dropIndices.has(idx));
  return {
    allHevc: false,
    hasH264: h264Count > 0,
    filteredManifest: filteredLines.join('\n'),
  };
}

export function rewriteM3u8Manifest(
  manifestText: string,
  baseManifestUrl: URL,
  proxyEndpointOrigin: string,
  refererUrl?: string,
  originUrl?: string,
  origLang?: string,
  proxyPath = '/api/proxy',
  xvsCredential?: string
): string {
  const hevcFiltered = inspectAndFilterHevcManifest(manifestText).filteredManifest;
  const normalizedManifest = origLang
    ? inspectAndNormalizeAudioManifest(hevcFiltered, origLang).rewrittenManifest
    : hevcFiltered;

  const refSuffix = refererUrl ? `&ref=${encodeURIComponent(refererUrl)}` : '';
  const origSuffix = originUrl ? `&orig=${encodeURIComponent(originUrl)}` : '';
  const olSuffix = origLang ? `&ol=${encodeURIComponent(origLang)}` : '';
  const xvsSuffix =
    xvsCredential && /^[0-9a-f]{64}$/i.test(xvsCredential)
      ? `&xvs=${encodeURIComponent(xvsCredential)}`
      : '';
  const buildProxy = (absUrl: string) =>
    `${proxyEndpointOrigin}${proxyPath}?url=${encodeURIComponent(absUrl)}${refSuffix}${origSuffix}${olSuffix}${xvsSuffix}`;

  return normalizedManifest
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

interface SubtitleCandidate {
  rawUrl: string;
  encHint: string;
  label: string;
  sourceName: string;
  priority: number;
}

async function gatherSubtitleCandidatesForLang(
  tmdbId: number,
  imdbId: string,
  title: string,
  season: number,
  episode: number,
  tipo: 'movie' | 'tv',
  lang: 'es' | 'ar' | 'en',
  env: ExtractorEnv,
  upstreamCandidates: Array<{ url: string; sourceName: string }> = []
): Promise<SubtitleCandidate[]> {
  const hasImdb = /^tt\d{5,12}$/.test(imdbId);
  const targetLang3 = lang === 'ar' ? 'ara' : lang === 'en' ? 'eng' : 'spa';
  const defaultEnc = lang === 'ar' ? 'CP1256' : 'CP1252';
  const candidates: SubtitleCandidate[] = [];

  for (const up of upstreamCandidates) {
    if (up.url && assertSafePublicHttpUrl(up.url)) {
      candidates.push({
        rawUrl: up.url,
        encHint: 'UTF-8',
        label:
          lang === 'ar'
            ? `Árabe · ${up.sourceName}`
            : lang === 'en'
              ? `English · ${up.sourceName}`
              : `Español · ${up.sourceName}`,
        sourceName: up.sourceName,
        priority: 100,
      });
    }
  }

  const fromStremio = async (): Promise<SubtitleCandidate[]> => {
    if (!hasImdb) return [];
    const stremioType = tipo === 'tv' ? 'series' : 'movie';
    const stremioId = tipo === 'tv' ? `${imdbId}:${season}:${episode}` : imdbId;
    const stremUrl = `https://opensubtitles-v3.strem.io/subtitles/${stremioType}/${stremioId}.json`;
    const stremRes = await fetchWithTimeout(stremUrl, 2800, { Accept: 'application/json' });
    if (!stremRes || !stremRes.ok) return [];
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
        if (lang === 'ar') return code === 'ara' || code === 'ar';
        if (lang === 'en') return code === 'eng' || code === 'en';
        return code === 'spa' || code === 'es' || code === 'spl';
      });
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
      return langMatches
        .filter((s) => Boolean(s.url && assertSafePublicHttpUrl(s.url)))
        .slice(0, 4)
        .map((s, idx) => ({
          rawUrl: s.url!,
          encHint: 'UTF-8',
          label:
            lang === 'ar'
              ? `Árabe · OpenSubtitles #${idx + 1}`
              : lang === 'en'
                ? `English · OpenSubtitles #${idx + 1}`
                : `Español · OpenSubtitles #${idx + 1}`,
          sourceName: 'OpenSubtitles v3',
          priority: 95 - idx * 5,
        }));
    } catch {
      return [];
    }
  };

  const fromOpenSubsRest = async (useTitleQuery = false): Promise<SubtitleCandidate[]> => {
    let restUrl = '';
    if (!useTitleQuery) {
      if (!hasImdb) return [];
      const numericImdb = imdbId.replace(/^tt/, '');
      restUrl =
        tipo === 'tv'
          ? `https://rest.opensubtitles.org/search/episode-${episode}/imdbid-${numericImdb}/season-${season}/sublanguageid-${targetLang3}`
          : `https://rest.opensubtitles.org/search/imdbid-${numericImdb}/sublanguageid-${targetLang3}`;
    } else {
      const cleanTitle = (title || '').trim().replace(/[^\w\s-]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!cleanTitle || cleanTitle.length < 2) return [];
      const qEnc = encodeURIComponent(cleanTitle.toLowerCase());
      restUrl =
        tipo === 'tv'
          ? `https://rest.opensubtitles.org/search/episode-${episode}/query-${qEnc}/season-${season}/sublanguageid-${targetLang3}`
          : `https://rest.opensubtitles.org/search/query-${qEnc}/sublanguageid-${targetLang3}`;
    }

    const restRes = await fetchWithTimeout(restUrl, 2800, {
      'X-User-Agent': 'VLSub 0.10.2',
      Accept: 'application/json',
    });
    if (!restRes || !restRes.ok) return [];
    try {
      const rows = (await restRes.json()) as Array<{
        SubDownloadLink?: string;
        SubEncoding?: string;
        SubBad?: string;
        MovieKind?: string;
        SubFormat?: string;
      }>;
      if (!Array.isArray(rows) || rows.length === 0) return [];
      const filtered = rows.filter((r) => {
        if (r.SubBad === '1') return false;
        if (r.SubFormat && !['srt', 'vtt'].includes(r.SubFormat.toLowerCase())) return false;
        if (useTitleQuery && tipo === 'movie' && r.MovieKind && r.MovieKind !== 'movie') return false;
        return Boolean(r.SubDownloadLink && assertSafePublicHttpUrl(r.SubDownloadLink));
      });
      return (filtered.length > 0 ? filtered : rows)
        .filter((r) => Boolean(r.SubDownloadLink && assertSafePublicHttpUrl(r.SubDownloadLink)))
        .slice(0, 3)
        .map((r, idx) => ({
          rawUrl: r.SubDownloadLink!,
          encHint: (r.SubEncoding || defaultEnc).trim(),
          label:
            lang === 'ar'
              ? `Árabe · OpenSubs${useTitleQuery ? ' Título' : ''} #${idx + 1}`
              : `Español · OpenSubs #${idx + 1}`,
          sourceName: 'OpenSubtitles REST',
          priority: (useTitleQuery ? 65 : 85) - idx * 5,
        }));
    } catch {
      return [];
    }
  };

  const fromYify = async (): Promise<SubtitleCandidate[]> => {
    if (tipo !== 'movie' || !hasImdb) return [];
    const pageUrl = `https://yifysubtitles.ch/movie-imdb/${imdbId}`;
    const res = await fetchWithTimeout(pageUrl, 2600, {
      Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
    });
    if (!res || !res.ok) return [];
    try {
      const html = await res.text();
      const targetName = lang === 'ar' ? 'arabic' : 'spanish';
      const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
      const detailPaths: string[] = [];
      for (const row of rows) {
        if (!row.toLowerCase().includes(`>${targetName}<`)) continue;
        const m = row.match(/href=["'](\/subtitles\/[^"']+)["']/i);
        if (m?.[1] && !detailPaths.includes(m[1])) {
          detailPaths.push(m[1]);
        }
        if (detailPaths.length >= 2) break;
      }
      if (detailPaths.length === 0) return [];

      const resolved = await Promise.all(
        detailPaths.map(async (p, idx) => {
          const dRes = await fetchWithTimeout(`https://yifysubtitles.ch${p}`, 2200, {
            Referer: pageUrl,
          });
          if (!dRes || !dRes.ok) return null;
          const dHtml = await dRes.text();
          const dl = dHtml.match(/href=["'](https?:\/\/[^"']+\.zip|\/subtitle\/[^"']+\.zip)["']/i);
          if (!dl?.[1]) return null;
          const abs = dl[1].startsWith('http') ? dl[1] : `https://yifysubtitles.ch${dl[1]}`;
          if (!assertSafePublicHttpUrl(abs)) return null;
          return {
            rawUrl: abs,
            encHint: defaultEnc,
            label: lang === 'ar' ? `Árabe · YIFY #${idx + 1}` : `Español · YIFY #${idx + 1}`,
            sourceName: 'YIFY Subtitles',
            priority: 82 - idx * 4,
          } as SubtitleCandidate;
        })
      );
      return resolved.filter((x): x is SubtitleCandidate => Boolean(x));
    } catch {
      return [];
    }
  };

  const fromWyzie = async (): Promise<SubtitleCandidate[]> => {
    if (!env.WYZIE_API_KEY) return [];
    const wyzieUrl = new URL('https://sub.wyzie.io/search');
    wyzieUrl.searchParams.set('id', hasImdb ? imdbId : String(tmdbId));
    wyzieUrl.searchParams.set('language', lang);
    wyzieUrl.searchParams.set('key', env.WYZIE_API_KEY);
    if (tipo === 'tv') {
      wyzieUrl.searchParams.set('season', String(season));
      wyzieUrl.searchParams.set('episode', String(episode));
    }
    const wyzieRes = await fetchWithTimeout(wyzieUrl.toString(), 2400, {
      Accept: 'application/json',
    });
    if (!wyzieRes || !wyzieRes.ok) return [];
    try {
      const list = (await wyzieRes.json()) as Array<{
        url?: string;
        format?: string;
        isHearingImpaired?: boolean;
      }>;
      if (!Array.isArray(list) || list.length === 0) return [];
      const sorted = [...list].sort((a, b) => {
        const aScore = (a.format === 'vtt' ? 2 : 0) + (a.isHearingImpaired ? 0 : 1);
        const bScore = (b.format === 'vtt' ? 2 : 0) + (b.isHearingImpaired ? 0 : 1);
        return bScore - aScore;
      });
      return sorted
        .filter((s) => Boolean(s.url && assertSafePublicHttpUrl(s.url)))
        .slice(0, 2)
        .map((s, idx) => ({
          rawUrl: s.url!,
          encHint: 'UTF-8',
          label: lang === 'ar' ? `Árabe · Wyzie #${idx + 1}` : `Español · Wyzie #${idx + 1}`,
          sourceName: 'Wyzie',
          priority: 90 - idx * 4,
        }));
    } catch {
      return [];
    }
  };

  const fromSubDl = async (): Promise<SubtitleCandidate[]> => {
    if (!env.SUBDL_API_KEY) return [];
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
    const subdlRes = await fetchWithTimeout(subdlUrl.toString(), 2400, {
      Accept: 'application/json',
    });
    if (!subdlRes || !subdlRes.ok) return [];
    try {
      const data = (await subdlRes.json()) as {
        subtitles?: Array<{ url?: string }>;
      };
      return (data?.subtitles || [])
        .slice(0, 2)
        .map((item, idx) => {
          const p = item?.url || '';
          if (!p) return null;
          const fullSubUrl = p.startsWith('http')
            ? p
            : `https://dl.subdl.com${p.startsWith('/') ? '' : '/'}${p}`;
          if (!assertSafePublicHttpUrl(fullSubUrl)) return null;
          return {
            rawUrl: fullSubUrl,
            encHint: defaultEnc,
            label: lang === 'ar' ? `Árabe · SubDL #${idx + 1}` : `Español · SubDL #${idx + 1}`,
            sourceName: 'SubDL',
            priority: 86 - idx * 4,
          } as SubtitleCandidate;
        })
        .filter((x): x is SubtitleCandidate => Boolean(x));
    } catch {
      return [];
    }
  };

  const batches = await Promise.all([
    fromStremio(),
    fromOpenSubsRest(false),
    fromOpenSubsRest(true),
    fromYify(),
    fromWyzie(),
    fromSubDl(),
  ]);

  for (const batch of batches) {
    candidates.push(...batch);
  }

  const seen = new Set<string>();
  return candidates
    .sort((a, b) => b.priority - a.priority)
    .filter((c) => {
      if (seen.has(c.rawUrl)) return false;
      seen.add(c.rawUrl);
      return true;
    });
}

async function verifySubtitleCandidate(
  candidate: SubtitleCandidate,
  targetLang: 'ar' | 'es' | 'en'
): Promise<boolean> {
  const safe = assertSafePublicHttpUrl(candidate.rawUrl);
  if (!safe) return false;
  const res = await fetchWithTimeout(safe.toString(), 2600, {
    Referer: `${safe.origin}/`,
    Accept: 'text/vtt, text/plain, application/x-subrip, application/x-gzip, application/zip, */*',
  });
  if (!res || !res.ok) return false;
  try {
    const buf = await res.arrayBuffer();
    if (buf.byteLength < 40 || buf.byteLength > 3_000_000) return false;
    const text = await decodeSubtitleBytes(buf, candidate.encHint);
    if (!text || /^\s*(?:<!doctype|<html)/i.test(text)) return false;
    if (!text.includes('-->')) return false;
    if (targetLang === 'ar' && !/[\u0600-\u06FF]/.test(text)) return false;
    return true;
  } catch {
    return false;
  }
}

async function resolveVerifiedSubtitleMirrors(
  origin: string,
  tmdbId: number,
  imdbId: string,
  title: string,
  season: number,
  episode: number,
  tipo: 'movie' | 'tv',
  lang: 'es' | 'ar',
  env: ExtractorEnv,
  upstreamCandidates: Array<{ url: string; sourceName: string }> = [],
  vttPath = '/api/subtitles'
): Promise<Html5SubtitleMirror[]> {
  const gathered = await gatherSubtitleCandidatesForLang(
    tmdbId,
    imdbId,
    title,
    season,
    episode,
    tipo,
    lang,
    env,
    upstreamCandidates
  );
  if (gathered.length === 0) return [];

  const toCheck = gathered.slice(0, 6);
  const checked = await Promise.all(
    toCheck.map(async (c) => ({
      candidate: c,
      ok: await verifySubtitleCandidate(c, lang),
    }))
  );

  const valid = checked
    .filter((item) => item.ok)
    .map((item, idx) => {
      const encPart = item.candidate.encHint ? `&enc=${encodeURIComponent(item.candidate.encHint)}` : '';
      const proxyUrl = `${origin}${vttPath}?url=${encodeURIComponent(item.candidate.rawUrl)}${encPart}`;
      return {
        id: `${lang}-sub-${idx}`,
        label: item.candidate.label,
        lang,
        url: proxyUrl,
        sourceName: item.candidate.sourceName,
      } as Html5SubtitleMirror;
    })
    .filter((m) => m.url.length <= 1800);

  return valid.slice(0, 4);
}

async function resolveUnifiedSubtitlesBundle(
  origin: string,
  tmdbId: number,
  imdbId: string,
  title: string,
  season: number,
  episode: number,
  tipo: 'movie' | 'tv',
  env: ExtractorEnv,
  upstreamCandidates: Array<{ url: string; sourceName: string }> = []
): Promise<ResolvedSubtitleTrack[]> {
  const [esRaw, arRaw, enGathered] = await Promise.all([
    gatherSubtitleCandidatesForLang(tmdbId, imdbId, title, season, episode, tipo, 'es', env, upstreamCandidates),
    gatherSubtitleCandidatesForLang(tmdbId, imdbId, title, season, episode, tipo, 'ar', env, upstreamCandidates),
    gatherSubtitleCandidatesForLang(tmdbId, imdbId, title, season, episode, tipo, 'en', env, []),
  ]);

  const [esChecked, arChecked, enRefCandidate] = await Promise.all([
    Promise.all(esRaw.slice(0, 5).map(async (c) => ({ c, ok: await verifySubtitleCandidate(c, 'es') }))),
    Promise.all(arRaw.slice(0, 5).map(async (c) => ({ c, ok: await verifySubtitleCandidate(c, 'ar') }))),
    (async () => {
      for (const c of enGathered.slice(0, 3)) {
        if (await verifySubtitleCandidate(c, 'en')) return c;
      }
      return null;
    })(),
  ]);

  const validEs = esChecked.filter((x) => x.ok).map((x) => x.c);
  const validAr = arChecked.filter((x) => x.ok).map((x) => x.c);
  const syncRefUrl = enRefCandidate?.rawUrl || validEs[0]?.rawUrl || validAr[0]?.rawUrl || '';
  const buildVttUrl = (rawUrl: string, encHint: string, tl?: 'es' | 'ar', includeSync = true) => {
    const encPart = encHint ? `&enc=${encodeURIComponent(encHint)}` : '';
    const refPart =
      includeSync && syncRefUrl && syncRefUrl !== rawUrl
        ? `&off=auto&refUrl=${encodeURIComponent(syncRefUrl)}`
        : '';
    const tlPart = tl ? `&tl=${tl}` : '';
    return `${origin}/api/subtitles/vtt?url=${encodeURIComponent(rawUrl)}${encPart}${refPart}${tlPart}`;
  };

  const out: ResolvedSubtitleTrack[] = [];
  validEs.slice(0, 3).forEach((c, idx) => {
    const url = buildVttUrl(c.rawUrl, c.encHint);
    if (url.length <= 2400) {
      out.push({
        id: `es-native-${idx}`,
        lang: 'es',
        label: c.label,
        url,
        sourceName: c.sourceName,
      });
    }
  });
  validAr.slice(0, 3).forEach((c, idx) => {
    const url = buildVttUrl(c.rawUrl, c.encHint);
    if (url.length <= 2400) {
      out.push({
        id: `ar-native-${idx}`,
        lang: 'ar',
        label: c.label,
        url,
        sourceName: c.sourceName,
      });
    }
  });

  // Offer 1:1 synchronized auto-translated ES / AR track if native is missing
  const translationBase = enRefCandidate || validEs[0] || validAr[0] || null;
  if (translationBase) {
    if (validEs.length === 0) {
      const autoEsUrl = buildVttUrl(translationBase.rawUrl, translationBase.encHint, 'es', false);
      if (autoEsUrl.length <= 2400) {
        out.push({
          id: 'es-auto-tl',
          lang: 'es',
          label: 'Español (Auto-traducido)',
          url: autoEsUrl,
          sourceName: 'OpenSubtitles + Auto-Sync',
          autoTranslated: true,
        });
      }
    }
    if (validAr.length === 0) {
      const autoArUrl = buildVttUrl(translationBase.rawUrl, translationBase.encHint, 'ar', false);
      if (autoArUrl.length <= 2400) {
        out.push({
          id: 'ar-auto-tl',
          lang: 'ar',
          label: 'العربية (Auto-traducido)',
          url: autoArUrl,
          sourceName: 'OpenSubtitles + Auto-Sync',
          autoTranslated: true,
        });
      }
    }
  }

  return out;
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
  xvsCredential?: string;
  sourceName: string;
  label: string;
  lang: string;
  audioGroup?: AudioDubGroup;
  cleanRaw?: boolean;
  kind?: 'hls' | 'mp4';
  subFromUpstream?: string;
  heightHint?: number;
  qualityLabel?: string;
  latencyMs?: number;
  directAccess?: boolean;
}

export function parseMaxM3u8Height(manifestText: string, streamUrlHint = ''): number {
  let maxTier = 0;
  const regex = /RESOLUTION=(\d{3,4})x(\d{3,4})/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(manifestText)) !== null) {
    const w = Number(match[1]);
    const h = Number(match[2]);
    if (!Number.isFinite(w) || !Number.isFinite(h)) continue;
    // Normalize CinemaScope 2.39:1 streams (e.g. 1920x800 -> 1080p, 3840x1600 -> 4K)
    const tier =
      w >= 3800 || h >= 2160
        ? 2160
        : w >= 1900 || h >= 1080
          ? 1080
          : w >= 1260 || h >= 720
            ? 720
            : h;
    if (tier > maxTier) maxTier = tier;
  }
  if (maxTier > 0) return maxTier;

  // Match explicit resolution tokens on paths/labels only (never random hex/base64 hashes)
  const hintLower = streamUrlHint.toLowerCase();
  if (/(?:^|[/_.-\s])(2160p?|4k)(?:[/_.-\s]|$)/i.test(hintLower)) return 2160;
  if (/(?:^|[/_.-\s])(1080p?|fhd)(?:[/_.-\s]|$)/i.test(hintLower)) return 1080;
  if (/(?:^|[/_.-\s])(720p?|hd)(?:[/_.-\s]|$)/i.test(hintLower)) return 720;
  if (/(?:^|[/_.-\s])(480p?)(?:[/_.-\s]|$)/i.test(hintLower)) return 480;
  return 0;
}

export function normalizeStreamDedupKey(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    for (const volatileParam of [
      'Expires',
      'expires',
      'exp',
      'Signature',
      'signature',
      'Key-Pair-Id',
      '_n',
      't',
      'hdnts',
    ]) {
      u.searchParams.delete(volatileParam);
    }
    return `${u.origin}${u.pathname}${u.search}`;
  } catch {
    return rawUrl;
  }
}

export function formatQualityFromHeight(height: number): string {
  if (height >= 2160) return '4K';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  if (height >= 480) return '480p';
  return 'HD';
}

export function rankExtractedStreams<
  T extends {
    heightHint?: number;
    latencyMs?: number;
    directAccess?: boolean;
    cleanRaw?: boolean;
  },
>(hits: T[]): T[] {
  const scoreHit = (h: T): number => {
    const height = h.heightHint || 0;
    const qualityScore =
      height >= 2160
        ? 450
        : height >= 1080
          ? 320
          : height >= 720
            ? 160
            : height >= 480
              ? 60
              : 100;
    const cleanBonus = h.cleanRaw ? 380 : 0;
    const directBonus = h.directAccess ? 240 : 0;
    const lat = typeof h.latencyMs === 'number' && h.latencyMs > 0 ? h.latencyMs : 1200;
    const speedBonus = Math.max(0, 220 - Math.round(lat / 8));
    return cleanBonus + qualityScore + directBonus + speedBonus;
  };
  return [...hits].sort((a, b) => scoreHit(b) - scoreHit(a));
}

function isOriginAllowed(acao: string | null, requestOrigin: string): boolean {
  if (!acao) return false;
  const trimmed = acao.trim();
  if (trimmed === '*') return true;
  if (requestOrigin && trimmed === requestOrigin) return true;
  return false;
}

async function checkDirectCorsAccess(
  streamUrl: string,
  manifestBody: string,
  requestOrigin: string
): Promise<boolean> {
  if (!requestOrigin || !/^https?:\/\//i.test(requestOrigin)) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    let manifestOk = false;
    try {
      const res = await fetch(streamUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          Origin: requestOrigin,
          Accept: '*/*',
        },
      });
      if (res.ok && isOriginAllowed(res.headers.get('access-control-allow-origin'), requestOrigin)) {
        manifestOk = true;
      }
      await res.body?.cancel().catch(() => {});
    } finally {
      clearTimeout(timer);
    }
    if (!manifestOk) return false;

    // Also verify the first referenced child playlist or segment allows direct CORS without Referer
    const manifestParsed = new URL(streamUrl);
    const firstMediaLine = manifestBody
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'));
    if (!firstMediaLine) return true;

    const firstTarget = assertSafePublicHttpUrl(new URL(firstMediaLine, manifestParsed).toString());
    if (!firstTarget) return false;

    const segController = new AbortController();
    const segTimer = setTimeout(() => segController.abort(), 1800);
    try {
      const segRes = await fetch(firstTarget.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: segController.signal,
        headers: {
          'User-Agent': USER_AGENT,
          Origin: requestOrigin,
          Range: 'bytes=0-1023',
          Accept: '*/*',
        },
      });
      const ok =
        (segRes.ok || segRes.status === 206) &&
        isOriginAllowed(segRes.headers.get('access-control-allow-origin'), requestOrigin);
      await segRes.body?.cancel().catch(() => {});
      return ok;
    } finally {
      clearTimeout(segTimer);
    }
  } catch {
    return false;
  }
}

async function verifyAndInspectStream(
  streamUrl: string,
  opts: {
    referer: string;
    originHeader?: string;
    xvsCredential?: string;
    requestOrigin: string;
    timeoutMs?: number;
    qualityHint?: string;
    origLang?: string;
  }
): Promise<{
  ok: boolean;
  latencyMs: number;
  heightHint: number;
  qualityLabel: string;
  directAccess: boolean;
  manifestBody?: string;
} | null> {
  if (!assertSafePublicHttpUrl(streamUrl)) return null;
  if (isContaminatedIndianStreamUrl(streamUrl)) return null;

  const verifyHeaders: Record<string, string> = {};
  if (opts.referer && assertSafePublicHttpUrl(opts.referer)) {
    verifyHeaders.Referer = opts.referer;
  }
  if (opts.originHeader && assertSafePublicHttpUrl(opts.originHeader)) {
    verifyHeaders.Origin = opts.originHeader;
  }
  if (opts.xvsCredential && /^[0-9a-f]{64}$/i.test(opts.xvsCredential)) {
    verifyHeaders['X-XVS-Playback'] = opts.xvsCredential;
  }

  const t0 = Date.now();
  const isMp4 = /\.mp4(\?|$)/i.test(streamUrl);
  const res = await fetchWithTimeout(streamUrl, opts.timeoutMs ?? 3300, {
    ...verifyHeaders,
    ...(isMp4 ? { Range: 'bytes=0-1023' } : {}),
  });
  const latencyMs = Math.max(1, Date.now() - t0);
  if (!res || (!res.ok && res.status !== 206)) return null;

  if (isMp4) {
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    await res.body?.cancel().catch(() => {});
    if (ctype.includes('text/html')) return null;
    const hHint = opts.qualityHint ? parseMaxM3u8Height(opts.qualityHint, streamUrl) : 1080;
    let directAccess = false;
    if (!opts.xvsCredential && opts.requestOrigin && /^https?:\/\//i.test(opts.requestOrigin)) {
      const corsProbe = await fetchWithTimeout(streamUrl, 1600, {
        Origin: opts.requestOrigin,
        Range: 'bytes=0-255',
      });
      if (corsProbe && (corsProbe.ok || corsProbe.status === 206)) {
        directAccess = isOriginAllowed(
          corsProbe.headers.get('access-control-allow-origin'),
          opts.requestOrigin
        );
      }
      await corsProbe?.body?.cancel().catch(() => {});
    }
    return {
      ok: true,
      latencyMs,
      heightHint: hHint,
      qualityLabel: formatQualityFromHeight(hHint),
      directAccess,
    };
  }

  const body = await res.text();
  if (!body.includes('#EXTM3U')) return null;

  const hevcCheck = inspectAndFilterHevcManifest(body);
  if (hevcCheck.allHevc) return null;

  const audioCheck = inspectAndNormalizeAudioManifest(hevcCheck.filteredManifest, opts.origLang || 'en');
  if (audioCheck.rejectedForeignOnly) return null;

  const heightHint = parseMaxM3u8Height(hevcCheck.filteredManifest, `${opts.qualityHint || ''} ${streamUrl}`);
  const directAccess = opts.xvsCredential
    ? false
    : await checkDirectCorsAccess(streamUrl, hevcCheck.filteredManifest, opts.requestOrigin);
  return {
    ok: true,
    latencyMs,
    heightHint,
    qualityLabel: formatQualityFromHeight(heightHint),
    directAccess,
    manifestBody: hevcCheck.filteredManifest,
  };
}

function decodeBase64UrlToBytes(input: string): Uint8Array {
  let b64 = input.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

const VIDROCK_GCM_HEX = '7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f';
let vidrockKeyPromise: Promise<CryptoKey> | null = null;

async function getVidrockAesKey(): Promise<CryptoKey> {
  if (!vidrockKeyPromise) {
    const keyBytes = new Uint8Array(VIDROCK_GCM_HEX.length / 2);
    for (let i = 0; i < keyBytes.length; i += 1) {
      keyBytes[i] = parseInt(VIDROCK_GCM_HEX.slice(i * 2, i * 2 + 2), 16);
    }
    vidrockKeyPromise = crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, [
      'decrypt',
    ]);
  }
  return vidrockKeyPromise;
}

export async function decryptVidrockToken(token: string): Promise<string> {
  const raw = decodeBase64UrlToBytes(token.trim());
  if (raw.length < 28) throw new Error('Invalid token length');
  const iv = raw.slice(0, 12);
  const cipherAndTag = raw.slice(12);
  const key = await getVidrockAesKey();
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherAndTag);
  return new TextDecoder().decode(plainBuf).trim();
}

const VIDNEST_SECRET = 'K3p8vQ2mX9rL5wZ0fN7bG1sH4tJ6dC9_y8S3wM1nQ5pL2';

function buildVidnestNonceUrl(rawUrl: string): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  const nonce = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${rawUrl}${rawUrl.includes('?') ? '&' : '?'}_n=${encodeURIComponent(nonce)}`;
}

export async function decryptVidnestEnvelope(payload: unknown): Promise<unknown> {
  if (!payload || typeof payload !== 'object') return payload;
  const env = payload as { v?: number; d?: string; n?: string };
  if (env.v !== 2 || typeof env.d !== 'string' || typeof env.n !== 'string') {
    return payload;
  }
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${env.n}|${VIDNEST_SECRET}`)
  );
  const aesKey = await crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, [
    'decrypt',
  ]);
  const raw = decodeBase64UrlToBytes(env.d);
  if (raw.length < 28) return null;
  const iv = raw.slice(0, 12);
  const cipherAndTag = raw.slice(12);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, cipherAndTag);
  const text = new TextDecoder().decode(plainBuf);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function extractFromVidrockApi(
  tipo: 'movie' | 'tv',
  tmdbId: number,
  season: number,
  episode: number,
  requestOrigin: string,
  langTag = 'AR',
  origLang = 'en'
): Promise<ExtractedStreamHit[]> {
  const base = decodeHostBytes(HOST_BYTES.vidrock).replace(/\/+$/, '');
  const apiUrl =
    tipo === 'tv'
      ? `${base}/api/tv/${tmdbId}/${season}/${episode}`
      : `${base}/api/movie/${tmdbId}`;

  const res = await fetchWithTimeout(apiUrl, 3200, {
    Referer: `${base}/`,
    Origin: base,
    Accept: 'application/json',
  });
  if (!res || !res.ok) return [];

  let rawMap: Record<string, { url?: string; language?: string; type?: string }> | null = null;
  try {
    rawMap = (await res.json()) as Record<string, { url?: string; language?: string; type?: string }>;
  } catch {
    return [];
  }
  if (!rawMap || typeof rawMap !== 'object') return [];

  const normOrig = normalizeOrigLangCode(origLang) || 'en';
  const validRows = Object.entries(rawMap).filter(
    ([, item]) => Boolean(item && typeof item.url === 'string' && item.url.trim().length >= 28)
  );

  // Decrypt all Indian/foreign dub entries first to fingerprint & block disguised mirrors (e.g. Lyra sharing Elara/Aether Indian URLs)
  const blockedForeignDedupKeys = new Set<string>();
  const foreignEntries = validRows.filter(([, item]) =>
    isIndianOrForeignDubLabel(item.language || '', normOrig)
  );
  await Promise.all(
    foreignEntries.map(async ([, item]) => {
      try {
        const u = await decryptVidrockToken(item.url || '');
        if (assertSafePublicHttpUrl(u)) {
          blockedForeignDedupKeys.add(normalizeStreamDedupKey(u));
          const hashMatch = u.match(/\/([a-f0-9]{16,64})\//i);
          if (hashMatch?.[1]) blockedForeignDedupKeys.add(hashMatch[1].toLowerCase());
        }
      } catch {
        // Ignore single foreign fingerprint failure
      }
    })
  );

  const exactOriginalEntries = validRows.filter(([, item]) =>
    isAllowedOriginalAudioLabel(item.language || '', normOrig, false)
  );
  const candidateEntries =
    exactOriginalEntries.length > 0
      ? exactOriginalEntries
      : validRows.filter(([, item]) =>
          isAllowedOriginalAudioLabel(item.language || '', normOrig, true)
        );

  const hits: ExtractedStreamHit[] = [];
  await Promise.all(
    candidateEntries.slice(0, 8).map(async ([serverName, item]) => {
      try {
        const streamUrl = await decryptVidrockToken(item.url || '');
        if (!assertSafePublicHttpUrl(streamUrl)) return;
        if (isContaminatedIndianStreamUrl(streamUrl)) return;

        const dedup = normalizeStreamDedupKey(streamUrl);
        if (blockedForeignDedupKeys.has(dedup)) return;
        const hashMatch = streamUrl.match(/\/([a-f0-9]{16,64})\//i);
        if (hashMatch?.[1] && blockedForeignDedupKeys.has(hashMatch[1].toLowerCase())) return;

        const verified = await verifyAndInspectStream(streamUrl, {
          referer: `${base}/`,
          originHeader: base,
          requestOrigin,
          timeoutMs: 2800,
          origLang: normOrig,
        });
        if (!verified) return;
        const modeTag = verified.directAccess ? 'Directo' : verified.qualityLabel;
        hits.push({
          streamUrl,
          referer: `${base}/`,
          originHeader: base,
          sourceName: `HTML5 · ${serverName} (${verified.qualityLabel})`,
          label: `${modeTag} · ${serverName}`,
          lang: langTag,
          audioGroup: 'orig',
          cleanRaw: true,
          kind: /\.mp4(\?|$)/i.test(streamUrl) ? 'mp4' : 'hls',
          heightHint: verified.heightHint,
          qualityLabel: verified.qualityLabel,
          latencyMs: verified.latencyMs,
          directAccess: verified.directAccess,
        });
      } catch {
        // Ignore single mirror decryption/network error
      }
    })
  );

  return hits;
}

async function extractFromVidnestApi(
  tipo: 'movie' | 'tv',
  tmdbId: number,
  season: number,
  episode: number,
  preferArabicSub: boolean,
  requestOrigin: string,
  langTag = 'AR'
): Promise<ExtractedStreamHit[]> {
  const siteBase = decodeHostBytes(HOST_BYTES.vidnest).replace(/\/+$/, '');
  const apiBase = decodeHostBytes(HOST_BYTES.promox).replace(/\/+$/, '');
  const suffix = tipo === 'tv' ? `tv/${tmdbId}/${season}/${episode}` : `movie/${tmdbId}`;

  const fetchBackend = async (path: string): Promise<Record<string, unknown> | null> => {
    const target = buildVidnestNonceUrl(`${apiBase}/${path}`);
    const res = await fetchWithTimeout(target, 3400, {
      Referer: `${siteBase}/`,
      Origin: siteBase,
      Accept: 'application/json',
    });
    if (!res || !res.ok) return null;
    try {
      const json = await res.json();
      const dec = await decryptVidnestEnvelope(json);
      return dec && typeof dec === 'object' ? (dec as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };

  const [flixhqData, yflixData, primesrcData] = await Promise.all([
    fetchBackend(`flixhq/${suffix}`),
    fetchBackend(`yflix/${suffix}`),
    fetchBackend(`primesrc/${suffix}?embed=vidara`),
  ]);

  const tasks: Array<Promise<ExtractedStreamHit | null>> = [];

  // 1. FlixHQ -> up to 4K/2160p/1080p master playlist + Arabic subtitles
  if (flixhqData && flixhqData.status === 'success' && typeof flixhqData.url === 'string') {
    const streamUrl = flixhqData.url.trim();
    const subs = Array.isArray(flixhqData.subtitles)
      ? (flixhqData.subtitles as Array<{ lang?: string; url?: string }>)
      : [];
    const matchedSub =
      subs.find((s) =>
        preferArabicSub
          ? /^ara|arab|\bar\b/i.test(s?.lang || '')
          : /^spa|esp|\bes\b/i.test(s?.lang || '')
      )?.url || '';

    tasks.push(
      (async () => {
        const verified = await verifyAndInspectStream(streamUrl, {
          referer: `${siteBase}/`,
          originHeader: siteBase,
          requestOrigin,
          timeoutMs: 2800,
          qualityHint: typeof flixhqData.quality === 'string' ? flixhqData.quality : '',
        });
        if (!verified) return null;
        return {
          streamUrl,
          referer: `${siteBase}/`,
          originHeader: siteBase,
          sourceName: `HTML5 · Cinema (${verified.qualityLabel})`,
          label: `${verified.qualityLabel} · Cinema`,
          lang: langTag,
          audioGroup: 'orig',
          cleanRaw: true,
          kind: /\.mp4(\?|$)/i.test(streamUrl) ? 'mp4' : 'hls',
          subFromUpstream: matchedSub && assertSafePublicHttpUrl(matchedSub) ? matchedSub : '',
          heightHint: verified.heightHint,
          qualityLabel: verified.qualityLabel,
          latencyMs: verified.latencyMs,
          directAccess: verified.directAccess,
        };
      })()
    );
  }

  // 2. YFlix -> fast adaptive HLS
  if (yflixData && typeof yflixData.url === 'string') {
    const streamUrl = yflixData.url.trim();
    const rawHeaders =
      yflixData.headers && typeof yflixData.headers === 'object'
        ? (yflixData.headers as Record<string, string>)
        : {};
    const customRef =
      rawHeaders.Referer && assertSafePublicHttpUrl(rawHeaders.Referer)
        ? rawHeaders.Referer
        : `${siteBase}/`;
    let customOrig = siteBase;
    try {
      customOrig = new URL(customRef).origin;
    } catch {
      customOrig = siteBase;
    }
    tasks.push(
      (async () => {
        const verified = await verifyAndInspectStream(streamUrl, {
          referer: customRef,
          originHeader: customOrig,
          requestOrigin,
          timeoutMs: 2200,
        });
        if (!verified) return null;
        return {
          streamUrl,
          referer: customRef,
          originHeader: customOrig,
          sourceName: `HTML5 · YFlix (${verified.qualityLabel})`,
          label: `${verified.qualityLabel} · YFlix`,
          lang: langTag,
          audioGroup: 'orig',
          cleanRaw: true,
          kind: /\.mp4(\?|$)/i.test(streamUrl) ? 'mp4' : 'hls',
          heightHint: verified.heightHint,
          qualityLabel: verified.qualityLabel,
          latencyMs: verified.latencyMs,
          directAccess: verified.directAccess,
        };
      })()
    );
  }

  // 3. PrimeSrc -> VOE / VidAra direct stream probe
  if (primesrcData) {
    const embeds = Array.isArray(primesrcData.embeds)
      ? (primesrcData.embeds as Array<{ host?: string; url?: string }>)
      : [];
    const probeTargets = embeds
      .filter((e) => e?.url && assertSafePublicHttpUrl(e.url) && /voe|vidara|lulu/i.test(e.host || e.url || ''))
      .slice(0, 2);
    for (const emb of probeTargets) {
      tasks.push(
        (async () => {
          const directHits = await probePageForDirectStreams(emb.url!, `${siteBase}/`, 0);
          const first = directHits[0];
          if (!first) return null;
          const verified = await verifyAndInspectStream(first.streamUrl, {
            referer: first.referer,
            requestOrigin,
            timeoutMs: 2200,
          });
          if (!verified) return null;
          const hostName = (emb.host || 'PrimeSrc').toUpperCase();
          return {
            streamUrl: first.streamUrl,
            referer: first.referer,
            sourceName: `HTML5 · ${hostName} (${verified.qualityLabel})`,
            label: `${verified.qualityLabel} · ${hostName}`,
            lang: langTag,
            audioGroup: 'orig',
            cleanRaw: true,
            kind: /\.mp4(\?|$)/i.test(first.streamUrl) ? 'mp4' : 'hls',
            heightHint: verified.heightHint,
            qualityLabel: verified.qualityLabel,
            latencyMs: verified.latencyMs,
            directAccess: verified.directAccess,
          };
        })()
      );
    }
  }

  const settled = await Promise.all(tasks);
  return settled.filter((x): x is ExtractedStreamHit => Boolean(x));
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
  preferArabicSub = false,
  requestOrigin = '',
  origLang = 'en'
): Promise<{ hits: ExtractedStreamHit[]; discoveredImdbId: string; harvestedSub: string }> {
  const base = decodeHostBytes(HOST_BYTES.vidprime).replace(/\/+$/, '');
  const endpointBase =
    tipo === 'tv'
      ? `${base}/api/vidora/v1/tv/${tmdbId}/${season}/${episode}`
      : `${base}/api/vidora/v1/movie/${tmdbId}`;

  const fetchSourceJson = async (srcKey: string) => {
    const res = await fetchWithTimeout(`${endpointBase}?source=${srcKey}`, 2400, {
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
        imdb_id?: string;
        sources?: Array<{
          url?: string;
          tracks?: Array<{ file?: string; label?: string; kind?: string }>;
        }>;
      };
    } catch {
      return null;
    }
  };

  // Query verified original VidPrime HLS providers (+ p9fx track & IMDb harvest) in parallel
  const [sourcePayloads, extraTrackJson] = await Promise.all([
    Promise.all(
      VIDPRIME_HLS_SOURCES.map(async (src) => ({
        src,
        json: await fetchSourceJson(src.key),
      }))
    ),
    fetchSourceJson('p9fx'),
  ]);

  let harvestedTrackSub = '';
  let discoveredImdbId = '';
  for (const item of [...sourcePayloads.map((p) => p.json), extraTrackJson]) {
    if (!discoveredImdbId && typeof item?.imdb_id === 'string' && /^tt\d{5,12}$/.test(item.imdb_id)) {
      discoveredImdbId = item.imdb_id;
    }
  }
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
      if (!unwrapped || isContaminatedIndianStreamUrl(unwrapped.streamUrl)) return;

      const verified = await verifyAndInspectStream(unwrapped.streamUrl, {
        referer: unwrapped.referer,
        originHeader: unwrapped.originHeader,
        requestOrigin,
        timeoutMs: 2200,
        origLang,
      });
      if (!verified) return;

      const subUrl = pickSubtitleTrack(firstSource.tracks, preferArabicSub) || harvestedTrackSub;
      const modeTag = verified.directAccess ? 'Directo' : verified.qualityLabel;
      hits.push({
        streamUrl: unwrapped.streamUrl,
        referer: unwrapped.referer,
        originHeader: unwrapped.originHeader,
        sourceName: `HTML5 · ${src.name} (${verified.qualityLabel})`,
        label: `${modeTag} · ${src.name}`,
        lang: preferArabicSub ? 'AR' : 'SUB',
        audioGroup: 'orig',
        cleanRaw: true,
        kind: /\.mp4(\?|$)/i.test(unwrapped.streamUrl) ? 'mp4' : 'hls',
        subFromUpstream: subUrl,
        heightHint: verified.heightHint,
        qualityLabel: verified.qualityLabel,
        latencyMs: verified.latencyMs,
        directAccess: verified.directAccess,
      });
    })
  );

  return { hits, discoveredImdbId, harvestedSub: harvestedTrackSub };
}

interface DecryptedEmbedEntry {
  url: string;
  lang: string;
  serverName: string;
  pageReferer: string;
}

function formatServerLabel(serverName: string): string {
  const lower = serverName.toLowerCase();
  if (lower.includes('vidhigh') || lower.includes('vidhide')) return 'VidHide';
  if (lower.includes('streamwish') || lower.includes('hlswish') || lower.includes('hglink')) return 'StreamWish';
  if (lower.includes('voe')) return 'VOE';
  if (lower.includes('filemoon')) return 'FileMoon';
  if (lower.includes('dood')) return 'Dood';
  if (lower.includes('uqload')) return 'Uqload';
  if (lower.includes('goodstream')) return 'GoodStream';
  if (lower.includes('mixdrop')) return 'MixDrop';
  if (lower.includes('streamtape')) return 'StreamTape';
  if (lower.includes('lulu')) return 'LuluStream';
  if (lower.includes('vimeus') || lower.includes('vimeos')) return 'Vimeus';
  return lower ? lower.charAt(0).toUpperCase() + lower.slice(1) : 'Espejo';
}

function scoreSpanishServerPriority(name = ''): number {
  const lower = name.toLowerCase();
  if (lower.includes('vidhigh') || lower.includes('vidhide')) return 7;
  if (lower.includes('filemoon')) return 6;
  if (lower.includes('streamwish') || lower.includes('hglink')) return 5;
  if (lower.includes('voe')) return 4;
  if (lower.includes('goodstream') || lower.includes('uqload')) return 4;
  if (lower.includes('mixdrop') || lower.includes('streamtape') || lower.includes('lulu')) return 3;
  if (lower.includes('dood')) return 2;
  return 1;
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
      ? `${xupalaceBase}/f/${imdbId}-${season}x${epPad}`
      : `${xupalaceBase}/f/${imdbId}`,
  ];

  let html = '';
  let pageReferer = `${new URL(embed69Base).origin}/`;
  const fetchedPages = await Promise.all(
    primaryPages.map(async (pageUrl) => {
      const res = await fetchWithTimeout(pageUrl, 3800, {
        Referer: pageReferer,
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      });
      if (!res || !res.ok) return null;
      const candidateHtml = await res.text();
      if (candidateHtml.includes('dataLink') && candidateHtml.includes('LINK_CHALLENGE')) {
        const resolvedBase = assertSafePublicHttpUrl(res.url || pageUrl);
        return {
          html: candidateHtml,
          referer: resolvedBase ? `${resolvedBase.origin}/` : pageReferer,
        };
      }
      return null;
    })
  );
  const firstValid = fetchedPages.find((p): p is { html: string; referer: string } => Boolean(p));
  if (!firstValid) return [];
  html = firstValid.html;
  pageReferer = firstValid.referer;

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
      const embeds = [...(grp.sortedEmbeds || [])].sort(
        (a, b) => scoreSpanishServerPriority(b.servername) - scoreSpanishServerPriority(a.servername)
      );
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

async function extractFromVimeusHtml5(
  tipo: 'movie' | 'tv',
  tmdbId: number,
  season: number,
  episode: number,
  requestOrigin: string,
  origLang = 'en'
): Promise<{
  esHits: ExtractedStreamHit[];
  origHits: ExtractedStreamHit[];
  mirrors: SpanishMirrorEntry[];
}> {
  const base = decodeHostBytes(HOST_BYTES.vimeus);
  const pageUrl =
    tipo === 'tv'
      ? `${base}serie?tmdb=${tmdbId}&se=${season}&ep=${episode}`
      : `${base}movie?tmdb=${tmdbId}`;
  const res = await fetchWithTimeout(pageUrl, 4000, {
    Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
  });
  if (!res || !res.ok) return { esHits: [], origHits: [], mirrors: [] };

  try {
    const html = await res.text();
    const dataMatch = html.match(/<script[^>]*id=["']data["'][^>]*>([\s\S]*?)<\/script>/i);
    if (!dataMatch) return { esHits: [], origHits: [], mirrors: [] };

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
    if (spanishOnly.length === 0) return { esHits: [], origHits: [], mirrors: [] };

    const mirrors: SpanishMirrorEntry[] = [];
    const seen = new Set<string>();
    spanishOnly.forEach((entry, idx) => {
      const isCastellano = /castellano|espa[ñn]a/i.test(entry.lang || '');
      const quality = (entry.quality || 'Full HD').trim();
      const serverLabel = (entry.server || 'Vimeus').trim();
      const langCode: 'LAT' | 'ESP' = isCastellano ? 'ESP' : 'LAT';
      const candidateUrl = entry.url && assertSafePublicHttpUrl(entry.url) ? entry.url : pageUrl;
      const key = `${langCode}:${candidateUrl}`;
      if (seen.has(key)) return;
      seen.add(key);
      mirrors.push({
        id: `vimeus-${langCode.toLowerCase()}-${idx}`,
        label: `${isCastellano ? 'Castellano' : 'Latino'} · Vimeus (${serverLabel}${idx > 0 ? ` #${idx + 1}` : ''})`,
        lang: langCode,
        server: 'Vimeus',
        quality,
        embedUrl: idx === 0 ? pageUrl : candidateUrl,
      });
    });

    const esHits: ExtractedStreamHit[] = [];
    const origHits: ExtractedStreamHit[] = [];
    const normOrig = normalizeOrigLangCode(origLang) || 'en';
    const origRe = ORIG_LANG_ALIASES[normOrig];

    await Promise.all(
      spanishOnly.slice(0, 3).map(async (entry, idx) => {
        const embedUrl = entry.url ? assertSafePublicHttpUrl(entry.url) : null;
        if (!embedUrl) return;
        const isCastellano = /castellano|espa[ñn]a/i.test(entry.lang || '');
        const audioGroup: 'es-cast' | 'es-lat' = isCastellano ? 'es-cast' : 'es-lat';
        const langCode = isCastellano ? 'ESP' : 'LAT';
        const langName = isCastellano ? 'Castellano' : 'Latino';
        const srvName = (entry.server || 'Vimeus').trim();

        try {
          const controller1 = new AbortController();
          const t1 = setTimeout(() => controller1.abort(), 3500);
          let r1: Response;
          try {
            r1 = await fetch(embedUrl.toString(), {
              method: 'GET',
              redirect: 'follow',
              signal: controller1.signal,
              headers: {
                'User-Agent': USER_AGENT,
                Referer: pageUrl,
                Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
              },
            });
          } finally {
            clearTimeout(t1);
          }
          if (!r1.ok) return;

          const setCookie = r1.headers.get('set-cookie') || '';
          const cookiePair = setCookie ? setCookie.split(';')[0].trim() : '';
          const h1 = await r1.text();

          let playerHtml = h1;
          // Solve XVS form challenge (<form id="playback" method="post">) used by vimeos.net
          if (h1.includes('id="playback"') || h1.includes('pg_challenge')) {
            const params = new URLSearchParams();
            for (const inp of h1.matchAll(
              /<input[^>]+name=["']([^"']+)["'][^>]+value=["']([^"']*)["']/gi
            )) {
              params.set(inp[1], inp[2]);
            }
            if (params.has('file_code')) {
              const formActionMatch = h1.match(/<form[^>]+action=["']([^"']+)["']/i);
              const postTarget = formActionMatch?.[1]
                ? assertSafePublicHttpUrl(new URL(formActionMatch[1], embedUrl).toString()) ||
                  embedUrl
                : embedUrl;
              const controller2 = new AbortController();
              const t2 = setTimeout(() => controller2.abort(), 3800);
              try {
                const r2 = await fetch(postTarget.toString(), {
                  method: 'POST',
                  redirect: 'follow',
                  signal: controller2.signal,
                  headers: {
                    'User-Agent': USER_AGENT,
                    Referer: embedUrl.toString(),
                    Origin: embedUrl.origin,
                    'Content-Type': 'application/x-www-form-urlencoded',
                    ...(cookiePair ? { Cookie: cookiePair } : {}),
                  },
                  body: params.toString(),
                });
                if (r2.ok) {
                  playerHtml = await r2.text();
                }
              } finally {
                clearTimeout(t2);
              }
            }
          }

          let streamUrl = '';
          let xvsCredential = '';
          const guardMatch = playerHtml.match(/XVSPlaybackGuard\.create\(\s*(\{[\s\S]*?\})\s*\)/);
          if (guardMatch?.[1]) {
            try {
              const grant = JSON.parse(guardMatch[1]) as { url?: string; credential?: string };
              if (grant.url && assertSafePublicHttpUrl(grant.url)) {
                streamUrl = grant.url;
              }
              if (grant.credential && /^[0-9a-f]{64}$/i.test(grant.credential)) {
                xvsCredential = grant.credential;
              }
            } catch {
              // Fall back to generic URL extraction
            }
          }

          if (!streamUrl) {
            const mediaFound = extractMediaLinksFromText(playerHtml, embedUrl);
            streamUrl = mediaFound.streams[0] || '';
          }
          if (!streamUrl || !assertSafePublicHttpUrl(streamUrl)) return;

          const verifiedEs = await verifyAndInspectStream(streamUrl, {
            referer: embedUrl.toString(),
            originHeader: embedUrl.origin,
            xvsCredential: xvsCredential || undefined,
            requestOrigin,
            timeoutMs: 3200,
            qualityHint: entry.quality || '',
            origLang: 'es',
          });
          if (!verifiedEs) return;

          esHits.push({
            streamUrl,
            referer: embedUrl.toString(),
            originHeader: embedUrl.origin,
            xvsCredential: xvsCredential || undefined,
            sourceName: `HTML5 · ${langName} (Vimeus ${srvName}${idx > 0 ? ` #${idx + 1}` : ''})`,
            label: `${langName} · Vimeus (${verifiedEs.qualityLabel})`,
            lang: langCode,
            audioGroup,
            cleanRaw: true,
            kind: /\.mp4(\?|$)/i.test(streamUrl) ? 'mp4' : 'hls',
            heightHint: verifiedEs.heightHint,
            qualityLabel: verifiedEs.qualityLabel,
            latencyMs: verifiedEs.latencyMs,
            directAccess: verifiedEs.directAccess,
          });

          // If Vimeus master playlist ALSO carries a genuine Original-language audio track (Dual Audio), expose it as an HD Original mirror
          const manifestBody = verifiedEs.manifestBody || '';
          const audioLines = manifestBody
            .split(/\r?\n/)
            .filter((l) => l.startsWith('#EXT-X-MEDIA:') && /TYPE=AUDIO\b/i.test(l));
          const hasMatchingOrigAudio =
            Boolean(origRe) &&
            audioLines.some((line) => {
              const lVal = line.match(/LANGUAGE="([^"]+)"/i)?.[1] || '';
              const nVal = line.match(/NAME="([^"]+)"/i)?.[1] || '';
              return origRe.test(`${lVal} ${nVal}`);
            });

          if (hasMatchingOrigAudio) {
            origHits.push({
              streamUrl,
              referer: embedUrl.toString(),
              originHeader: embedUrl.origin,
              xvsCredential: xvsCredential || undefined,
              sourceName: `HTML5 · Vimeus Dual (${verifiedEs.qualityLabel})`,
              label: `${verifiedEs.qualityLabel} · Vimeus Dual`,
              lang: 'ORIG',
              audioGroup: 'orig',
              cleanRaw: true,
              kind: 'hls',
              heightHint: verifiedEs.heightHint,
              qualityLabel: verifiedEs.qualityLabel,
              latencyMs: verifiedEs.latencyMs,
              directAccess: false,
            });
          }
        } catch {
          // Ignore single Vimeus embed extraction error
        }
      })
    );

    return { esHits, origHits, mirrors };
  } catch {
    return { esHits: [], origHits: [], mirrors: [] };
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

    const out: SpanishMirrorEntry[] = [];
    const seen = new Set<string>();
    spanishOnly.forEach((entry, idx) => {
      const isCastellano = /castellano|espa[ñn]a/i.test(entry.lang || '');
      const quality = (entry.quality || 'Full HD').trim();
      const serverLabel = (entry.server || 'Vimeus').trim();
      const langCode: 'LAT' | 'ESP' = isCastellano ? 'ESP' : 'LAT';
      const candidateUrl = entry.url && assertSafePublicHttpUrl(entry.url) ? entry.url : pageUrl;
      const key = `${langCode}:${candidateUrl}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({
        id: `vimeus-${langCode.toLowerCase()}-${idx}`,
        label: `${isCastellano ? 'Castellano' : 'Latino'} · Vimeus (${serverLabel}${idx > 0 ? ` #${idx + 1}` : ''})`,
        lang: langCode,
        server: 'Vimeus',
        quality,
        embedUrl: idx === 0 ? pageUrl : candidateUrl,
      });
    });
    return out;
  } catch {
    return [];
  }
}

async function fetchPelisplusSpanishMirrors(
  tipo: 'movie' | 'tv',
  title: string,
  imdbId: string
): Promise<SpanishMirrorEntry[]> {
  if (tipo !== 'movie') return [];
  const cleanTitle = title.trim().slice(0, 80);
  if (!cleanTitle && !imdbId) return [];
  const base = decodeHostBytes(HOST_BYTES.pelisplushd).replace(/\/+$/, '');
  const embed69Base = decodeHostBytes(HOST_BYTES.embed69);
  const embed69Origin = new URL(embed69Base).origin;
  try {
    const searchUrl = `${base}/search?s=${encodeURIComponent(cleanTitle || imdbId)}`;
    const searchRes = await fetchWithTimeout(searchUrl, 3600, {
      Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
    });
    if (!searchRes || !searchRes.ok) return [];
    const searchHtml = await searchRes.text();
    const movieLinks = [...searchHtml.matchAll(/href="(https?:\/\/[^"]*\/pelicula\/[^"]+)"/gi)]
      .map((m) => m[1])
      .filter((u) => Boolean(assertSafePublicHttpUrl(u)));
    const firstLink = movieLinks[0];
    if (!firstLink) return [];

    const pageRes = await fetchWithTimeout(firstLink, 3600, {
      Referer: `${base}/`,
      Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
    });
    if (!pageRes || !pageRes.ok) return [];
    const pageHtml = await pageRes.text();
    const rawVideos = [...pageHtml.matchAll(/video\[\d+\]\s*=\s*['"]([^'"]+)['"]/gi)].map((m) =>
      m[1].trim()
    );
    const out: SpanishMirrorEntry[] = [];
    const seen = new Set<string>();
    let idx = 0;
    for (const vUrl of rawVideos) {
      if (!assertSafePublicHttpUrl(vUrl)) continue;
      // Avoid duplicating the base embed69/f/tt... page already shown as provider button
      if (vUrl.includes(`${embed69Origin}/f/`)) continue;
      if (seen.has(vUrl)) continue;
      seen.add(vUrl);
      const isUqload = vUrl.toLowerCase().includes('uqlink') || vUrl.toLowerCase().includes('uqload');
      const serverName = isUqload ? 'Uqload' : formatServerLabel(vUrl);
      out.push({
        id: `pelisplus-lat-${idx}`,
        label: `Latino · ${serverName}${idx > 0 ? ` #${idx + 1}` : ''}`,
        lang: 'LAT',
        server: serverName,
        quality: 'Full HD',
        embedUrl: vUrl,
      });
      idx += 1;
      if (idx >= 6) break;
    }
    return out;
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

  // Probe decrypted embed mirrors in parallel (LAT & ESP, up to 14 candidates)
  const probedBatches = await Promise.all(
    candidateUrls.slice(0, 14).map(async (c) => {
      const streams = await probePageForDirectStreams(c.url, c.pageReferer, 0);
      const langLabel =
        c.lang === 'LAT' ? 'Latino' : c.lang === 'ESP' ? 'Castellano' : 'VOSE';
      const hostLabel = formatServerLabel(c.serverName);
      return streams.map((hit, idx) => ({
        ...hit,
        lang: c.lang,
        audioGroup:
          c.lang === 'LAT'
            ? ('es-lat' as const)
            : c.lang === 'ESP'
              ? ('es-cast' as const)
              : ('orig' as const),
        cleanRaw: c.lang !== 'SUB',
        kind: /\.mp4(\?|$)/i.test(hit.streamUrl) ? ('mp4' as const) : ('hls' as const),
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
  const titleParam = (url.searchParams.get('title') || '').trim().slice(0, 120);

  if (!Number.isFinite(tmdbId) || tmdbId <= 0 || tmdbId > 999_999_999) {
    return jsonResponse({ error: 'Identificador TMDB inválido.' }, 400);
  }

  const cacheKey = `v2:${tipo}:${tmdbId}:${imdbId}:${season}:${episode}:${titleParam.toLowerCase().slice(0, 32)}`;
  const cached = SPANISH_MIRRORS_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return jsonResponse(cached.payload, 200);
  }

  // Only genuine Spanish-dubbed sources (strictly LAT and ESP — ZERO English/SUB entries)
  const [vimeusMirrors, embed69Entries, pelisplusMirrors] = await Promise.all([
    fetchVimeusSpanishMirrors(tipo, tmdbId, season, episode),
    decryptEmbed69Entries(tipo, imdbId, season, episode, ['LAT', 'ESP']),
    fetchPelisplusSpanishMirrors(tipo, titleParam, imdbId),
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
      quality: hostLabel === 'VidHide' || hostLabel === 'FileMoon' ? 'Full HD' : 'HD',
      embedUrl: e.url,
    });
  }

  pelisplusMirrors.forEach(pushMirror);

  const payload: SpanishMirrorsResult = {
    mirrors: mirrors.slice(0, 20),
    sourcesChecked: [
      'Embed69 (LAT/ESP)',
      'Xupalace (LAT/ESP)',
      'Vimeus (Latino Full HD)',
      'PelisPlusHD (Uqload LAT)',
    ],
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
  const titleHint = (url.searchParams.get('title') || '').trim().slice(0, 120);
  const origLang = normalizeOrigLangCode(url.searchParams.get('origLang') || '') || 'en';
  const mode = parseHtml5Mode(url.searchParams.get('mode') || 'sub-es');

  if (!Number.isFinite(tmdbId) || tmdbId <= 0 || tmdbId > 999_999_999) {
    return jsonResponse({ error: 'Identificador TMDB inválido.' }, 400);
  }

  const origin = url.origin;
  const cacheKey = `${origin}:resolve:v2:${tipo}:${tmdbId}:${imdbId}:${season}:${episode}:${mode}:${origLang}`;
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

  const collected: ExtractedStreamHit[] = [];
  const seen = new Set<string>();
  const pushUnique = (hit: ExtractedStreamHit | null) => {
    if (!hit || !assertSafePublicHttpUrl(hit.streamUrl)) return;
    if (!isDubMode(mode) && isContaminatedIndianStreamUrl(hit.streamUrl)) return;
    const dedupKey = normalizeStreamDedupKey(hit.streamUrl);
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    collected.push(hit);
  };

  let resolvedStreams: ExtractedStreamHit[] = [];
  let effectiveImdbId = imdbId;
  const upstreamSubCandidates: Array<{ url: string; sourceName: string }> = [];

  if (isDubMode(mode)) {
    const customUpstream = assertSafePublicHttpUrl(env.EXTRACTOR_UPSTREAM_URL || '');
    if (customUpstream) {
      const upUrl = new URL(`${customUpstream.toString().replace(/\/+$/, '')}/html5`);
      upUrl.searchParams.set('type', tipo);
      upUrl.searchParams.set('tmdb', String(tmdbId));
      upUrl.searchParams.set('s', String(season));
      upUrl.searchParams.set('e', String(episode));
      upUrl.searchParams.set('mode', mode);
      if (imdbId) upUrl.searchParams.set('imdb', imdbId);
      const upRes = await fetchWithTimeout(upUrl.toString(), 2800, { Accept: 'application/json' });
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
              lang: 'ES',
              subFromUpstream: '',
              heightHint: 1080,
              qualityLabel: '1080p',
              latencyMs: 120,
            });
          }
        } catch {
          // Continue to built-in extractors
        }
      }
    }

    const langOrder = mode === 'dub-es-alt' ? ['ESP', 'LAT'] : ['LAT', 'ESP'];
    const [vimeusDubOut, embed69Hits] = await Promise.all([
      extractFromVimeusHtml5(tipo, tmdbId, season, episode, origin, origLang),
      extractAllFromEmbed69Aes(tipo, imdbId, season, episode, langOrder),
    ]);
    vimeusDubOut.esHits.forEach(pushUnique);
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
    resolvedStreams = collected.slice(0, 8);
  } else {
    const langTag = wantsArabic ? 'AR' : 'SUB';

    // Run video extractors in parallel; harvest IMDb ID & upstream subtitle tracks before finalizing subtitle pool
    const [vidrockHits, vidnestHits, vidprimeOut, embed69SubHits] = await Promise.all([
      extractFromVidrockApi(tipo, tmdbId, season, episode, origin, langTag, origLang),
      extractFromVidnestApi(tipo, tmdbId, season, episode, wantsArabic, origin, langTag),
      extractFromVidprimeApi(tipo, tmdbId, season, episode, wantsArabic, origin, origLang),
      // Exclude Embed69 VOSE Spanish embeds from Arabic original-audio modes so foreign/hardcoded Spanish embeds never sneak in
      wantsArabic ? Promise.resolve([] as ExtractedStreamHit[]) : extractAllFromEmbed69Aes(tipo, imdbId, season, episode, ['SUB']),
    ]);

    if (!effectiveImdbId && vidprimeOut.discoveredImdbId) {
      effectiveImdbId = vidprimeOut.discoveredImdbId;
    }
    for (const h of [...vidnestHits, ...vidprimeOut.hits]) {
      if (h.subFromUpstream) {
        upstreamSubCandidates.push({
          url: h.subFromUpstream,
          sourceName: h.sourceName.replace(/^HTML5\s*·\s*/i, '').split('(')[0].trim() || 'Extractor',
        });
      }
    }
    if (vidprimeOut.harvestedSub) {
      upstreamSubCandidates.push({ url: vidprimeOut.harvestedSub, sourceName: 'VidPrime' });
    }

    const ranked = rankExtractedStreams([
      ...vidrockHits,
      ...vidnestHits,
      ...vidprimeOut.hits,
      ...embed69SubHits,
    ]);
    const hasCleanRaw = ranked.some((h) => h.cleanRaw);
    const cleanedPool = hasCleanRaw ? ranked.filter((h) => h.cleanRaw) : ranked;
    cleanedPool.forEach(pushUnique);
    resolvedStreams = collected.slice(0, wantsArabic ? 10 : 8);
  }

  let subtitleMirrors: Html5SubtitleMirror[] = [];
  let subtitleLang: 'ar' | 'es' = wantsArabic ? 'ar' : 'es';
  let subtitleFallbackUsed = false;

  if (!isDubMode(mode)) {
    const primaryLang: 'ar' | 'es' = wantsArabic ? 'ar' : 'es';
    subtitleMirrors = await resolveVerifiedSubtitleMirrors(
      origin,
      tmdbId,
      effectiveImdbId,
      titleHint,
      season,
      episode,
      tipo,
      primaryLang,
      env,
      upstreamSubCandidates,
      '/api/subtitles/vtt'
    );

    // For Arabic modes, if no Arabic subtitles exist anywhere yet, fall back to verified Spanish subtitles
    if (wantsArabic && subtitleMirrors.length === 0) {
      const spanishFallback = await resolveVerifiedSubtitleMirrors(
        origin,
        tmdbId,
        effectiveImdbId,
        titleHint,
        season,
        episode,
        tipo,
        'es',
        env,
        [],
        '/api/subtitles/vtt'
      );
      if (spanishFallback.length > 0) {
        subtitleMirrors = spanishFallback;
        subtitleLang = 'es';
        subtitleFallbackUsed = true;
      }
    }
  }

  const toProxiedStreamUrl = (hit: ExtractedStreamHit): string => {
    // Bypass proxy overhead only when edge CDN natively allows CORS and doesn't need X-XVS-Playback
    if (hit.directAccess && !hit.xvsCredential) {
      return hit.streamUrl;
    }
    const refPart = `&ref=${encodeURIComponent(hit.referer)}`;
    const origPart = hit.originHeader ? `&orig=${encodeURIComponent(hit.originHeader)}` : '';
    const olLang = isDubMode(mode) ? 'es' : origLang;
    const olPart = olLang ? `&ol=${encodeURIComponent(olLang)}` : '';
    const xvsPart = hit.xvsCredential ? `&xvs=${encodeURIComponent(hit.xvsCredential)}` : '';
    const proxied = `${origin}/api/proxy/media?url=${encodeURIComponent(hit.streamUrl)}${refPart}${origPart}${olPart}${xvsPart}`;
    return proxied.length <= 3400 ? proxied : hit.streamUrl;
  };

  const primaryHit = resolvedStreams[0] || null;
  const safeFinalSub = subtitleMirrors[0]?.url || '';

  const mirrors: Html5Mirror[] = resolvedStreams.map((hit, idx) => ({
    id: `${mode}-m${idx}`,
    label: hit.label,
    videoUrl: toProxiedStreamUrl(hit),
    subtitleUrl: safeFinalSub,
    sourceName: hit.sourceName,
    lang: hit.lang,
    audioGroup: hit.audioGroup,
    cleanRaw: Boolean(hit.cleanRaw),
    kind: hit.kind || (/\.mp4(\?|$)/i.test(hit.streamUrl) ? 'mp4' : 'hls'),
    qualityLabel: hit.qualityLabel,
    latencyMs: hit.latencyMs,
    directAccess: hit.directAccess,
  }));

  let payload: Html5ExtractResult;
  if (primaryHit && mirrors.length > 0) {
    const topQual = primaryHit.qualityLabel
      ? `${primaryHit.qualityLabel === '4K' ? '4K UHD' : `${primaryHit.qualityLabel} HD`}`
      : 'Máx. calidad (Auto)';
    payload = {
      status: 'ready',
      mode,
      videoUrl: mirrors[0].videoUrl,
      subtitleUrl: safeFinalSub,
      subtitleLang,
      subtitleFallbackUsed,
      subtitleMirrors,
      qualityLabel: topQual,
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
      subtitleLang,
      subtitleFallbackUsed,
      subtitleMirrors,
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

async function handleMovieResolve(url: URL, env: ExtractorEnv): Promise<Response> {
  const tipoRaw = (url.searchParams.get('type') || 'movie').toLowerCase();
  const tipo: 'movie' | 'tv' = tipoRaw === 'tv' ? 'tv' : 'movie';
  const tmdbId = Number(url.searchParams.get('tmdb') || url.searchParams.get('id') || 0);
  const season = Math.max(1, Math.min(200, Number(url.searchParams.get('s') || 1) || 1));
  const episode = Math.max(1, Math.min(5000, Number(url.searchParams.get('e') || 1) || 1));
  const imdbRaw = (url.searchParams.get('imdb') || '').trim();
  const imdbIdParam = /^tt\d{5,12}$/.test(imdbRaw) ? imdbRaw : '';
  const titleHint = (url.searchParams.get('title') || '').trim().slice(0, 120);
  const origLang = normalizeOrigLangCode(url.searchParams.get('origLang') || '') || 'en';
  const forceFresh = url.searchParams.get('fresh') === '1';

  if (!Number.isFinite(tmdbId) || tmdbId <= 0 || tmdbId > 999_999_999) {
    return jsonResponse({ error: 'Identificador TMDB inválido.' }, 400);
  }

  const origin = url.origin;
  const cacheKey = `${origin}:resolve:v2:${tipo}:${tmdbId}:${imdbIdParam}:${season}:${episode}:${origLang}`;
  if (!forceFresh) {
    const cached = RESOLVE_CACHE.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return jsonResponse(cached.payload, 200);
    }
  }

  // Run Original (cleanRaw), Vimeus HTML5 (Latino + Dual 1080p), Embed69 (LAT & ESP), PelisPlus, and OpenSubtitles in parallel
  const [
    vidrockHits,
    vidnestHits,
    vidprimeOut,
    vimeusOut,
    initialEmbed69Entries,
    initialEmbed69DubHits,
    pelisplusMirrors,
    initialSubtitles,
  ] = await Promise.all([
    extractFromVidrockApi(tipo, tmdbId, season, episode, origin, 'ORIG', origLang),
    extractFromVidnestApi(tipo, tmdbId, season, episode, false, origin, 'ORIG'),
    extractFromVidprimeApi(tipo, tmdbId, season, episode, false, origin, origLang),
    extractFromVimeusHtml5(tipo, tmdbId, season, episode, origin, origLang),
    decryptEmbed69Entries(tipo, imdbIdParam, season, episode, ['LAT', 'ESP']),
    extractAllFromEmbed69Aes(tipo, imdbIdParam, season, episode, ['LAT', 'ESP']),
    fetchPelisplusSpanishMirrors(tipo, titleHint, imdbIdParam),
    resolveUnifiedSubtitlesBundle(origin, tmdbId, imdbIdParam, titleHint, season, episode, tipo, env, []),
  ]);

  const effectiveImdbId = imdbIdParam || vidprimeOut.discoveredImdbId || '';

  // If IMDb ID was newly discovered by VidPrime, immediately resolve Embed69 LAT/ESP mirrors & direct streams
  let embed69Entries = initialEmbed69Entries;
  let embed69DubHits = initialEmbed69DubHits;
  if (!imdbIdParam && effectiveImdbId) {
    const [lateEntries, lateDubHits] = await Promise.all([
      decryptEmbed69Entries(tipo, effectiveImdbId, season, episode, ['LAT', 'ESP']),
      extractAllFromEmbed69Aes(tipo, effectiveImdbId, season, episode, ['LAT', 'ESP']),
    ]);
    embed69Entries = lateEntries;
    embed69DubHits = lateDubHits;
  }

  // Harvest upstream subtitle tracks if initial search missed IMDb ID
  const upstreamSubCandidates: Array<{ url: string; sourceName: string }> = [];
  for (const h of [...vidnestHits, ...vidprimeOut.hits]) {
    if (h.subFromUpstream) {
      upstreamSubCandidates.push({
        url: h.subFromUpstream,
        sourceName: h.sourceName.replace(/^HTML5\s*·\s*/i, '').split('(')[0].trim() || 'Extractor',
      });
    }
  }
  if (vidprimeOut.harvestedSub) {
    upstreamSubCandidates.push({ url: vidprimeOut.harvestedSub, sourceName: 'VidPrime' });
  }

  let subtitles = initialSubtitles;
  if ((!imdbIdParam && effectiveImdbId) || upstreamSubCandidates.length > 0) {
    const refinedSubs = await resolveUnifiedSubtitlesBundle(
      origin,
      tmdbId,
      effectiveImdbId,
      titleHint,
      season,
      episode,
      tipo,
      env,
      upstreamSubCandidates
    );
    if (refinedSubs.length > 0) {
      subtitles = refinedSubs;
    }
  }

  const origPool = rankExtractedStreams([
    ...vidrockHits,
    ...vidnestHits,
    ...vidprimeOut.hits,
    ...vimeusOut.origHits,
  ]);
  const hasCleanRawOrig = origPool.some((h) => h.cleanRaw);
  const filteredOrig = (hasCleanRawOrig ? origPool.filter((h) => h.cleanRaw) : origPool).slice(0, 8);

  // Fast pre-probe Top-4 LAT/ESP extracted candidates from Embed69 using origLang='es' (never reject Spanish audio!)
  const latCandidates = embed69DubHits.filter((h) => h.lang === 'LAT').slice(0, 4);
  const castCandidates = embed69DubHits.filter((h) => h.lang === 'ESP').slice(0, 4);

  const probeDubCandidate = async (
    hit: ExtractedStreamHit,
    audioGroup: 'es-lat' | 'es-cast'
  ): Promise<ExtractedStreamHit | null> => {
    const verified = await verifyAndInspectStream(hit.streamUrl, {
      referer: hit.referer,
      originHeader: hit.originHeader,
      xvsCredential: hit.xvsCredential,
      requestOrigin: origin,
      timeoutMs: 2400,
      origLang: 'es',
    });
    if (!verified) return null;
    return {
      ...hit,
      audioGroup,
      cleanRaw: true,
      heightHint: verified.heightHint,
      qualityLabel: verified.qualityLabel,
      latencyMs: verified.latencyMs,
      directAccess: verified.directAccess,
    };
  };

  const [latEmbedProbed, castEmbedProbed] = await Promise.all([
    Promise.all(latCandidates.map((h) => probeDubCandidate(h, 'es-lat'))),
    Promise.all(castCandidates.map((h) => probeDubCandidate(h, 'es-cast'))),
  ]);

  const latValid = rankExtractedStreams([
    ...vimeusOut.esHits.filter((h) => h.audioGroup === 'es-lat'),
    ...latEmbedProbed.filter((x): x is ExtractedStreamHit => Boolean(x)),
  ]);
  const castValid = rankExtractedStreams([
    ...vimeusOut.esHits.filter((h) => h.audioGroup === 'es-cast'),
    ...castEmbedProbed.filter((x): x is ExtractedStreamHit => Boolean(x)),
  ]);

  const toTrack = (hit: ExtractedStreamHit, audio: AudioDubGroup, idx: number): ResolvedAudioTrack => {
    const refPart = `&ref=${encodeURIComponent(hit.referer)}`;
    const origPart = hit.originHeader ? `&orig=${encodeURIComponent(hit.originHeader)}` : '';
    const targetOl = audio === 'orig' ? origLang : 'es';
    const olPart = targetOl ? `&ol=${encodeURIComponent(targetOl)}` : '';
    const xvsPart = hit.xvsCredential ? `&xvs=${encodeURIComponent(hit.xvsCredential)}` : '';
    const proxied = `${origin}/api/proxy/media?url=${encodeURIComponent(hit.streamUrl)}${refPart}${origPart}${olPart}${xvsPart}`;
    const shouldBypassProxy = hit.directAccess && !hit.xvsCredential;
    const finalUrl = shouldBypassProxy || proxied.length > 3400 ? hit.streamUrl : proxied;
    return {
      id: `${audio}-${idx}`,
      audio,
      label: hit.label,
      sourceName: hit.sourceName,
      quality: hit.qualityLabel || 'HD',
      kind: hit.kind || (/\.mp4(\?|$)/i.test(hit.streamUrl) ? 'mp4' : 'hls'),
      streamUrl: finalUrl,
      cleanRaw: Boolean(hit.cleanRaw),
      directAccess: shouldBypassProxy,
      latencyMs: hit.latencyMs,
    };
  };

  const tracks: ResolvedAudioTrack[] = [
    ...filteredOrig.map((h, i) => toTrack(h, 'orig', i)),
    ...latValid.map((h, i) => toTrack(h, 'es-lat', i)),
    ...castValid.map((h, i) => toTrack(h, 'es-cast', i)),
  ];

  // Deduplicate tracks per audioGroup + stream key (allowing Dual-Audio stream in both orig and es-lat with distinct &ol=)
  const seenUrls = new Set<string>();
  const uniqueTracks = tracks.filter((t) => {
    const key = `${t.audio}:${normalizeStreamDedupKey(t.streamUrl)}`;
    if (seenUrls.has(key)) return false;
    seenUrls.add(key);
    return true;
  });

  // Collect verified Spanish dub mirrors (LAT + ESP) so client can always play Spanish even if Castellano isn't a raw HLS stream
  const spanishMirrors: SpanishMirrorEntry[] = [];
  const seenMirrorUrls = new Set<string>();
  const pushMirror = (entry: SpanishMirrorEntry) => {
    if (!assertSafePublicHttpUrl(entry.embedUrl) || seenMirrorUrls.has(entry.embedUrl)) return;
    seenMirrorUrls.add(entry.embedUrl);
    spanishMirrors.push(entry);
  };
  vimeusOut.mirrors.forEach(pushMirror);
  const mirrorCounters = new Map<string, number>();
  for (const e of embed69Entries) {
    const langCode: 'LAT' | 'ESP' = e.lang === 'ESP' ? 'ESP' : 'LAT';
    const langLabel = langCode === 'ESP' ? 'Castellano' : 'Latino';
    const hostLabel = formatServerLabel(e.serverName);
    const counterKey = `${langCode}:${hostLabel}`;
    const n = (mirrorCounters.get(counterKey) || 0) + 1;
    mirrorCounters.set(counterKey, n);
    pushMirror({
      id: `${langCode.toLowerCase()}-${hostLabel.toLowerCase()}-${n}`,
      label: `${langLabel} · ${hostLabel}${n > 1 ? ` #${n}` : ''}`,
      lang: langCode,
      server: hostLabel,
      quality: hostLabel === 'VidHide' || hostLabel === 'FileMoon' ? 'Full HD' : 'HD',
      embedUrl: e.url,
    });
  }
  pelisplusMirrors.forEach(pushMirror);

  const audioGroups: MovieResolveResult['audioGroups'] = [];
  const origCount = uniqueTracks.filter((t) => t.audio === 'orig').length;
  const latCount = uniqueTracks.filter((t) => t.audio === 'es-lat').length;
  const castCount = uniqueTracks.filter((t) => t.audio === 'es-cast').length;
  if (origCount > 0) audioGroups.push({ audio: 'orig', label: 'Original', count: origCount });
  if (latCount > 0) audioGroups.push({ audio: 'es-lat', label: 'Español Latino', count: latCount });
  if (castCount > 0) audioGroups.push({ audio: 'es-cast', label: 'Castellano', count: castCount });

  const fallbackProviderId = effectiveImdbId ? 'embed69-es' : 'vimeus-es';
  const payload: MovieResolveResult = {
    status: uniqueTracks.length > 0 ? 'ready' : 'embed_fallback',
    imdbId: effectiveImdbId,
    origLang,
    cachedAt: Date.now(),
    audioGroups,
    tracks: uniqueTracks,
    subtitles,
    spanishMirrors: spanishMirrors.slice(0, 20),
    fallbackProviderId,
  };

  if (payload.status === 'ready') {
    if (RESOLVE_CACHE.size >= CACHE_MAX_ENTRIES) {
      const firstKey = RESOLVE_CACHE.keys().next().value;
      if (firstKey) RESOLVE_CACHE.delete(firstKey);
    }
    RESOLVE_CACHE.set(cacheKey, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      payload,
    });
  }

  return jsonResponse(payload, 200);
}

export async function extractFirstSubtitleFromZip(zipBytes: Uint8Array): Promise<Uint8Array | null> {
  // Scan backward for PKZIP End of Central Directory (0x06054b50)
  const minOffset = Math.max(0, zipBytes.length - 65557);
  let eocdPos = -1;
  for (let i = zipBytes.length - 22; i >= minOffset; i -= 1) {
    if (
      zipBytes[i] === 0x50 &&
      zipBytes[i + 1] === 0x4b &&
      zipBytes[i + 2] === 0x05 &&
      zipBytes[i + 3] === 0x06
    ) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) return null;

  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const entryCount = view.getUint16(eocdPos + 10, true);
  let cdOffset = view.getUint32(eocdPos + 16, true);
  const decName = new TextDecoder('utf-8');

  let bestLocalOffset = -1;
  let bestCompSize = 0;
  let bestMethod = 0;

  for (let idx = 0; idx < entryCount && cdOffset + 46 <= zipBytes.length; idx += 1) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const method = view.getUint16(cdOffset + 10, true);
    const compSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localOffset = view.getUint32(cdOffset + 42, true);
    const name = decName.decode(zipBytes.slice(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    const lowerName = name.toLowerCase();
    if (
      !lowerName.includes('__macosx') &&
      (lowerName.endsWith('.srt') || lowerName.endsWith('.vtt')) &&
      (method === 0 || method === 8)
    ) {
      bestLocalOffset = localOffset;
      bestCompSize = compSize;
      bestMethod = method;
      break;
    }
  }

  if (bestLocalOffset < 0 || bestLocalOffset + 30 > zipBytes.length) return null;
  if (view.getUint32(bestLocalOffset, true) !== 0x04034b50) return null;
  const localNameLen = view.getUint16(bestLocalOffset + 26, true);
  const localExtraLen = view.getUint16(bestLocalOffset + 28, true);
  const dataStart = bestLocalOffset + 30 + localNameLen + localExtraLen;
  if (dataStart + bestCompSize > zipBytes.length || bestCompSize === 0) return null;
  const payload = zipBytes.slice(dataStart, dataStart + bestCompSize);

  if (bestMethod === 0) return payload;
  if (bestMethod === 8 && typeof DecompressionStream !== 'undefined') {
    try {
      const stream = new Response(payload).body!.pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch {
      return null;
    }
  }
  return null;
}

async function decodeSubtitleBytes(buf: ArrayBuffer, encodingHint: string): Promise<string> {
  let rawBytes: Uint8Array = new Uint8Array(buf);

  // Transparently extract .zip subtitle archives (e.g. YIFY Subtitles)
  if (rawBytes.length >= 4 && rawBytes[0] === 0x50 && rawBytes[1] === 0x4b && rawBytes[2] === 0x03 && rawBytes[3] === 0x04) {
    const extracted = await extractFirstSubtitleFromZip(rawBytes);
    if (extracted && extracted.length > 0) {
      rawBytes = extracted;
    }
  }

  // Transparently gunzip if OpenSubtitles .gz payload
  if (rawBytes.length >= 2 && rawBytes[0] === 0x1f && rawBytes[1] === 0x8b && typeof DecompressionStream !== 'undefined') {
    try {
      const stream = new Response(new Uint8Array(rawBytes)).body!.pipeThrough(new DecompressionStream('gzip'));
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

async function fetchDecodedSubtitleVtt(
  targetUrl: URL,
  encHint = ''
): Promise<string | null> {
  const upstream = await fetchWithTimeout(targetUrl.toString(), 4500, {
    Referer: `${targetUrl.origin}/`,
    Accept: 'text/vtt, text/plain, application/x-subrip, application/x-gzip, application/zip, */*',
  });
  if (!upstream || !upstream.ok) return null;
  const buf = await upstream.arrayBuffer();
  if (buf.byteLength === 0 || buf.byteLength > 3_000_000) return null;
  const text = await decodeSubtitleBytes(buf, encHint);
  if (!text || /^\s*(?:<!doctype|<html)/i.test(text)) return null;
  return convertSrtTextToVtt(text);
}

async function handleSubtitleSearchJson(url: URL, env: ExtractorEnv): Promise<Response> {
  const tipoRaw = (url.searchParams.get('type') || 'movie').toLowerCase();
  const tipo: 'movie' | 'tv' = tipoRaw === 'tv' ? 'tv' : 'movie';
  const tmdbId = Number(url.searchParams.get('tmdb') || 0);
  const season = Math.max(1, Math.min(200, Number(url.searchParams.get('s') || 1) || 1));
  const episode = Math.max(1, Math.min(5000, Number(url.searchParams.get('e') || 1) || 1));
  const imdbRaw = (url.searchParams.get('imdb') || '').trim();
  const imdbId = /^tt\d{5,12}$/.test(imdbRaw) ? imdbRaw : '';
  const titleHint = (url.searchParams.get('title') || '').trim().slice(0, 120);

  if (!imdbId && (!Number.isFinite(tmdbId) || tmdbId <= 0)) {
    return jsonResponse({ error: 'Parámetros de búsqueda de subtítulos inválidos.' }, 400);
  }
  const subtitles = await resolveUnifiedSubtitlesBundle(
    url.origin,
    tmdbId || 0,
    imdbId,
    titleHint,
    season,
    episode,
    tipo,
    env,
    []
  );
  return jsonResponse({ imdbId, subtitles }, 200);
}

async function handleSubtitleProxy(url: URL): Promise<Response> {
  const targetRaw = url.searchParams.get('url') || '';
  const encHint = (url.searchParams.get('enc') || '').slice(0, 32);
  const offRaw = (url.searchParams.get('off') || '').trim();
  const tlRaw = (url.searchParams.get('tl') || '').trim().toLowerCase();
  const tl: 'es' | 'ar' | '' = tlRaw === 'es' || tlRaw === 'ar' ? tlRaw : '';
  const refSubRaw = (url.searchParams.get('refUrl') || '').trim();
  const targetUrl = assertSafePublicHttpUrl(targetRaw);
  if (!targetUrl) {
    return jsonResponse({ error: 'URL de subtítulos inválida.' }, 400);
  }

  const vttCacheKey = `${targetUrl.toString()}|${encHint}|${offRaw}|${tl}|${refSubRaw}`;
  const cachedVtt = SUBTITLE_VTT_CACHE.get(vttCacheKey);
  if (cachedVtt && cachedVtt.expiresAt > Date.now()) {
    return new Response(cachedVtt.body, {
      status: 200,
      headers: {
        'Content-Type': 'text/vtt; charset=utf-8',
        'Cache-Control': 'public, max-age=1800',
        ...CORS_HEADERS,
      },
    });
  }

  let vttBody = await fetchDecodedSubtitleVtt(targetUrl, encHint);
  if (!vttBody) {
    return new Response('Subtitle not available', { status: 502, headers: CORS_HEADERS });
  }

  // Auto-sync against reference subtitle track when requested (?off=auto&refUrl=...)
  if (offRaw === 'auto' && refSubRaw) {
    const safeRefSub = assertSafePublicHttpUrl(refSubRaw);
    if (safeRefSub) {
      const refVtt = await fetchDecodedSubtitleVtt(safeRefSub, 'UTF-8');
      if (refVtt) {
        const autoOffset = computeAutoSyncOffsetSeconds(vttBody, refVtt);
        if (Math.abs(autoOffset) >= 0.4) {
          vttBody = shiftVttTimestamps(vttBody, autoOffset);
        }
      }
    }
  } else if (offRaw && offRaw !== 'auto') {
    const manualOff = Number(offRaw);
    if (Number.isFinite(manualOff) && Math.abs(manualOff) <= 600) {
      vttBody = shiftVttTimestamps(vttBody, manualOff);
    }
  }

  if (tl) {
    vttBody = await translateVttCuesBatch(vttBody, tl);
  }

  if (SUBTITLE_VTT_CACHE.size >= CACHE_MAX_ENTRIES) {
    const firstKey = SUBTITLE_VTT_CACHE.keys().next().value;
    if (firstKey) SUBTITLE_VTT_CACHE.delete(firstKey);
  }
  SUBTITLE_VTT_CACHE.set(vttCacheKey, {
    expiresAt: Date.now() + SUBTITLE_VTT_CACHE_TTL_MS,
    body: vttBody,
  });

  return new Response(vttBody, {
    status: 200,
    headers: {
      'Content-Type': 'text/vtt; charset=utf-8',
      'Cache-Control': 'public, max-age=1800',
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

  const proxyPath = url.pathname === '/api/proxy/media' ? '/api/proxy/media' : '/api/proxy';
  const refRaw = url.searchParams.get('ref') || '';
  const safeRef = assertSafePublicHttpUrl(refRaw);
  const origRaw = url.searchParams.get('orig') || '';
  const safeOrig = assertSafePublicHttpUrl(origRaw);
  const origLangParam = normalizeOrigLangCode(url.searchParams.get('ol') || '');
  const xvsRaw = (url.searchParams.get('xvs') || '').trim();
  const safeXvs = /^[0-9a-f]{64}$/i.test(xvsRaw) ? xvsRaw : '';

  const buildReqHeaders = (includeOrigin: boolean): Headers => {
    const h = new Headers({
      'User-Agent': USER_AGENT,
      Accept: '*/*',
    });
    if (safeRef) {
      h.set('Referer', safeRef.toString());
      if (includeOrigin) {
        h.set('Origin', safeOrig ? safeOrig.origin : safeRef.origin);
      }
    } else if (safeOrig && includeOrigin) {
      h.set('Origin', safeOrig.origin);
    }
    if (safeXvs) {
      h.set('X-XVS-Playback', safeXvs);
    }
    const rangeHeader = request.headers.get('Range');
    if (rangeHeader && /^bytes=(\d+-\d*|\d*-\d+)$/i.test(rangeHeader.trim())) {
      h.set('Range', rangeHeader.trim());
    }
    return h;
  };

  const doUpstreamFetch = async (includeOrigin: boolean): Promise<Response | null> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8500);
    try {
      return await fetch(targetUrl.toString(), {
        method: request.method === 'HEAD' ? 'HEAD' : 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: buildReqHeaders(includeOrigin),
      });
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  let upstream = await doUpstreamFetch(true);
  if (!upstream) {
    return new Response('Upstream media fetch failed', { status: 502, headers: CORS_HEADERS });
  }

  // Automatic retry omitting Origin header when CDN rejects preflight/Origin with 403
  if (upstream.status === 403 && (safeRef || safeOrig)) {
    await upstream.body?.cancel().catch(() => {});
    const retryRes = await doUpstreamFetch(false);
    if (retryRes) upstream = retryRes;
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
        : ctype.includes('text/html') || ctype.includes('text/plain') || ctype.includes('image/')
          ? 'video/mp2t'
          : upstream.headers.get('content-type') || 'video/mp2t'
    );
    const acceptRanges = upstream.headers.get('accept-ranges') || 'bytes';
    const contentLength = upstream.headers.get('content-length');
    headHeaders.set('Accept-Ranges', acceptRanges);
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
      safeOrig ? safeOrig.origin : undefined,
      origLangParam || undefined,
      proxyPath,
      safeXvs || undefined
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

  // Some video CDNs disguise MPEG-TS / fMP4 / M3U8 payloads as .jpg, text/html, text/plain, or octet-stream.
  // Inspect only the first chunk zero-copy to distinguish true HTML error pages from binary media/M3U8.
  let responseBody: ReadableStream<Uint8Array> | null = upstream.body;
  let resolvedContentType = upstream.headers.get('content-type') || 'video/mp2t';
  const shouldSniffSpoofedMime =
    ctype.includes('text/html') ||
    ctype.includes('application/xhtml') ||
    ctype.includes('text/plain') ||
    ctype.includes('image/') ||
    ctype.includes('application/octet-stream');

  if (responseBody && shouldSniffSpoofedMime) {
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
        safeOrig ? safeOrig.origin : undefined,
        origLangParam || undefined,
        proxyPath,
        safeXvs || undefined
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

    const isIsoBmffBox =
      firstChunk.byteLength >= 8 &&
      ((firstChunk[4] === 0x66 && firstChunk[5] === 0x74 && firstChunk[6] === 0x79 && firstChunk[7] === 0x70) ||
        (firstChunk[4] === 0x6d && firstChunk[5] === 0x6f && firstChunk[6] === 0x6f && firstChunk[7] === 0x66) ||
        (firstChunk[4] === 0x73 && firstChunk[5] === 0x74 && firstChunk[6] === 0x79 && firstChunk[7] === 0x70));

    // Fix spoofed MIME type (.jpg / .html / octet-stream -> video/mp2t or video/mp4)
    resolvedContentType =
      firstChunk[0] === 0x47
        ? 'video/mp2t'
        : isIsoBmffBox || lowerPath.endsWith('.mp4')
          ? 'video/mp4'
          : 'video/mp2t';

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
  const acceptRanges = upstream.headers.get('accept-ranges') || 'bytes';
  const contentRange = upstream.headers.get('content-range');
  const contentLength = upstream.headers.get('content-length');
  outHeaders.set('Accept-Ranges', acceptRanges);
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

  if (url.pathname === '/api/movie/resolve' || url.pathname === '/api/series/resolve') {
    return handleMovieResolve(url, env);
  }

  if (url.pathname === '/api/html5') {
    return handleHtml5Extract(url, env);
  }

  if (url.pathname === '/api/spanish-mirrors') {
    return handleSpanishMirrors(url);
  }

  if (url.pathname === '/api/subtitles/vtt') {
    return handleSubtitleProxy(url);
  }

  if (url.pathname === '/api/subtitles') {
    if (url.searchParams.get('url')) {
      return handleSubtitleProxy(url);
    }
    return handleSubtitleSearchJson(url, env);
  }

  if (url.pathname === '/api/proxy' || url.pathname === '/api/proxy/media') {
    return handleMediaProxy(request, url);
  }

  return jsonResponse({ error: 'Ruta API no encontrada.' }, 404);
}
