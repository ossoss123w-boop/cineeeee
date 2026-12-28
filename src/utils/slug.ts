import type { MediaType } from '../types/app';

export function slugifyMediaTitle(title: string): string {
  const cleaned = (title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');
  return cleaned || 'titulo';
}

export function buildMediaSlugUrl(
  mediaType: MediaType,
  tmdbId: number,
  title: string,
  season = 1,
  episode = 1
): string {
  const slugBase = slugifyMediaTitle(title);
  const slug = `${slugBase}-${tmdbId}`;
  const params = new URLSearchParams();
  params.set('slug', slug);
  if (mediaType === 'tv') {
    if (season > 1) {
      params.set('s', String(Math.max(1, Math.floor(season))));
    }
    params.set('ep', String(Math.max(1, Math.floor(episode))));
  }
  return `/?${params.toString()}`;
}

export interface ParsedSlugQuery {
  slug: string;
  queryTitle: string;
  tmdbId: number | null;
  mediaTypeHint: MediaType | null;
  season: number;
  episode: number;
}

function clampInt(raw: string | null, max: number, fallback = 1): number {
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(max, Math.floor(n));
}

export function parseMediaSlugQuery(search: string): ParsedSlugQuery | null {
  if (!search) return null;
  const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
  const rawSlug = (params.get('slug') || '').trim();
  if (!rawSlug) return null;

  const idMatch = rawSlug.match(/^(.*?)-(\d{1,9})$/);
  let tmdbId: number | null = null;
  let titleSlug = rawSlug;
  if (idMatch) {
    const candidateId = Number(idMatch[2]);
    if (Number.isFinite(candidateId) && candidateId > 0 && candidateId <= 999_999_999) {
      tmdbId = candidateId;
      titleSlug = idMatch[1];
    }
  }

  const hasEp = params.has('ep') || params.has('s');
  const explicitType = (params.get('type') || '').toLowerCase();
  const mediaTypeHint: MediaType | null =
    explicitType === 'tv'
      ? 'tv'
      : explicitType === 'movie'
        ? 'movie'
        : hasEp
          ? 'tv'
          : tmdbId !== null
            ? 'movie'
            : null;

  return {
    slug: rawSlug,
    queryTitle: titleSlug.replace(/-/g, ' ').trim(),
    tmdbId,
    mediaTypeHint,
    season: clampInt(params.get('s'), 200, 1),
    episode: clampInt(params.get('ep'), 5000, 1),
  };
}
