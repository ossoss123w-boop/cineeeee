export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

const ARABIC_OR_HEBREW_RE = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
const HEVC_CODEC_RE = /\b(?:hev1|hvc1|hevc|h265|dvh1|dvhe|main10|10bit)\b/i;

export function isRtlSubtitleText(text: string): boolean {
  return ARABIC_OR_HEBREW_RE.test(text || '');
}

export function isHevcCodecDescriptor(text: string): boolean {
  return HEVC_CODEC_RE.test((text || '').toLowerCase());
}

export function parseVttTimestampToSeconds(raw: string): number {
  const clean = (raw || '').trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 3) {
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const s = Number(parts[2]);
    if (Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(s)) {
      return h * 3600 + m * 60 + s;
    }
  } else if (parts.length === 2) {
    const m = Number(parts[0]);
    const s = Number(parts[1]);
    if (Number.isFinite(m) && Number.isFinite(s)) {
      return m * 60 + s;
    }
  }
  return NaN;
}

export function formatSecondsToVttTimestamp(totalSec: number): string {
  const clamped = Math.max(0, Number.isFinite(totalSec) ? totalSec : 0);
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  const wholeSec = Math.floor(seconds);
  const ms = Math.min(999, Math.round((seconds - wholeSec) * 1000));
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(wholeSec).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

function sanitizeCueText(raw: string): string {
  return raw
    .replace(/\r/g, '')
    .replace(/\{\\an\d+\}/gi, '')
    .replace(/<[^>]+>/g, '')
    .trim();
}

export function parseWebVttCuesClient(rawText: string): SubtitleCue[] {
  const normalized = (rawText || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (!normalized) return [];

  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.trim() !== '');
    if (lines.length === 0) continue;

    const firstLower = lines[0].trim().toLowerCase();
    if (
      firstLower.startsWith('webvtt') ||
      firstLower.startsWith('note') ||
      firstLower.startsWith('style') ||
      firstLower.startsWith('region')
    ) {
      continue;
    }

    let tsIdx = lines.findIndex((l) => l.includes('-->'));
    if (tsIdx < 0) continue;

    const tsLine = lines[tsIdx];
    const arrowParts = tsLine.split('-->');
    if (arrowParts.length < 2) continue;

    const start = parseVttTimestampToSeconds(arrowParts[0].trim().split(/\s+/)[0] || '');
    const end = parseVttTimestampToSeconds(arrowParts[1].trim().split(/\s+/)[0] || '');
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

    const body = sanitizeCueText(lines.slice(tsIdx + 1).join('\n'));
    if (!body) continue;

    cues.push({ start, end, text: body });
  }

  return cues;
}

export function getActiveSubtitleCues(
  cues: SubtitleCue[],
  currentTimeSec: number,
  offsetSec = 0
): SubtitleCue[] {
  if (!Array.isArray(cues) || cues.length === 0) return [];
  // Positive offset delays subtitles (cue appears later); negative advances them
  const adjustedTime = currentTimeSec - offsetSec;
  if (!Number.isFinite(adjustedTime) || adjustedTime < 0) return [];

  const out: SubtitleCue[] = [];
  for (let i = 0; i < cues.length; i += 1) {
    const c = cues[i];
    if (adjustedTime >= c.start && adjustedTime <= c.end) {
      out.push(c);
    } else if (c.start > adjustedTime + 2 && i > 0 && cues[i - 1].start > adjustedTime) {
      // Cues are typically ascending; break early if far ahead
      break;
    }
  }
  return out;
}

export interface PlayableHlsLevelEntry<T> {
  level: T;
  index: number;
  height: number;
  isH264: boolean;
}

export function filterPlayableHlsLevels<
  T extends {
    codecs?: string;
    videoCodec?: string;
    audioCodec?: string;
    attrs?: Record<string, string>;
    name?: string;
    height?: number;
  },
>(levels: T[]): { playable: Array<PlayableHlsLevelEntry<T>>; rejectedHevcCount: number } {
  const playable: Array<PlayableHlsLevelEntry<T>> = [];
  let rejectedHevcCount = 0;

  levels.forEach((level, index) => {
    const codecText = [
      level.codecs || '',
      level.videoCodec || '',
      level.audioCodec || '',
      level.attrs?.CODECS || '',
      level.name || '',
    ]
      .join(' ')
      .trim();

    if (isHevcCodecDescriptor(codecText)) {
      rejectedHevcCount += 1;
      return;
    }

    const isH264 =
      /\bavc1/i.test(codecText) || (!codecText && (level.height || 0) > 0);
    playable.push({
      level,
      index,
      height: level.height || 0,
      isH264,
    });
  });

  // Sort by H.264 preference then highest vertical resolution
  playable.sort((a, b) => {
    if (a.isH264 !== b.isH264) return a.isH264 ? -1 : 1;
    return b.height - a.height;
  });

  return { playable, rejectedHevcCount };
}
