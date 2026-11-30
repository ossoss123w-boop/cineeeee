import type { MediaItem, MediaType } from '../types/app';
import { sanitizeHttpUrl } from '../utils/security';
import { getWorkerProxyBase } from './providers';

const SALT = 73;

function decodeText(bytes: readonly number[]): string {
  const chars: string[] = [];
  for (let i = 0; i < bytes.length; i += 1) {
    chars.push(String.fromCharCode(bytes[i] ^ ((SALT + i * 7) & 0xff)));
  }
  return chars.join('');
}

const TMDB_BASE_ENC = [33, 36, 35, 46, 22, 86, 92, 85, 224, 248, 230, 184, 233, 204, 206, 223, 214, 182, 174, 171, 177, 190, 205, 133, 131, 159, 208, 53];
const TMDB_KEY_ENC = [126, 52, 52, 107, 80, 15, 69, 66, 181, 238, 189, 240, 174, 193, 159, 138, 129, 164, 166, 250, 177, 186, 210, 136, 193, 207, 207, 48, 52, 119, 34, 26];
const TMDB_IMG_ENC = [33, 36, 35, 46, 22, 86, 92, 85, 232, 229, 238, 241, 248, 138, 223, 223, 221, 162, 233, 161, 167, 187, 204, 158, 222, 136, 208];

export function getDefaultTmdbKey(): string {
  return decodeText(TMDB_KEY_ENC);
}

export function getTmdbBase(): string {
  const worker = getWorkerProxyBase();
  if (worker) {
    return `${worker.replace(/\/+$/, '')}/tmdb`;
  }
  return decodeText(TMDB_BASE_ENC);
}

export function getTmdbImageBase(size: 'original' | 'w780' | 'w500' | 'w185'): string {
  return `${decodeText(TMDB_IMG_ENC)}${size}`;
}

export function getMediaType(item: Partial<MediaItem> | null | undefined, fallback: MediaType = 'movie'): MediaType {
  if (item?.media_type === 'tv' || item?.media_type === 'movie') return item.media_type;
  if (item?.first_air_date && !item?.release_date) return 'tv';
  if (item?.name && !item?.title) return 'tv';
  return fallback;
}

export function isAnimeItem(item: Partial<MediaItem> | null | undefined): boolean {
  const genres = Array.isArray(item?.genre_ids) ? item.genre_ids : [];
  return item?.original_language === 'ja' && genres.includes(16);
}

export function getDisplayTypeLabel(item: Partial<MediaItem> | null | undefined, mediaType?: MediaType): string {
  const resolved = mediaType || getMediaType(item);
  if (isAnimeItem(item)) return 'Anime';
  return resolved === 'tv' ? 'Serie' : 'Película';
}

export function getTitle(item: Partial<MediaItem> | null | undefined): string {
  return item?.title || item?.name || item?.original_title || item?.original_name || 'Sin título';
}

export function getYear(item: Partial<MediaItem> | null | undefined): string {
  const date = item?.release_date || item?.first_air_date || '';
  return date ? date.slice(0, 4) : '—';
}

export function getRating(item: Partial<MediaItem> | null | undefined): string {
  const score = Number(item?.vote_average || 0);
  return score > 0 ? score.toFixed(1) : 'N/A';
}

export function getBackdropUrl(item: Partial<MediaItem> | null | undefined, size: 'original' | 'w780' = 'w780'): string {
  if (item?.backdrop_path) return sanitizeHttpUrl(`${getTmdbImageBase(size)}${item.backdrop_path}`);
  if (item?.poster_path) return sanitizeHttpUrl(`${getTmdbImageBase('w500')}${item.poster_path}`);
  return '';
}

export function getPosterUrl(item: Partial<MediaItem> | null | undefined): string {
  if (item?.poster_path) return sanitizeHttpUrl(`${getTmdbImageBase('w500')}${item.poster_path}`);
  if (item?.backdrop_path) return sanitizeHttpUrl(`${getTmdbImageBase('w780')}${item.backdrop_path}`);
  return '';
}

export function getCountryLabel(item: Partial<MediaItem> | null | undefined): string {
  const countryMap: Record<string, string> = {
    US: 'EE. UU.',
    JP: 'Japón',
    ES: 'España',
    MX: 'México',
    KR: 'Corea del Sur',
    GB: 'Reino Unido',
    FR: 'Francia',
  };
  const country = Array.isArray(item?.origin_country) && item.origin_country[0];
  if (country && countryMap[country]) return countryMap[country];
  const lang = item?.original_language;
  if (lang === 'ja') return 'Japón';
  if (lang === 'es') return 'Español';
  if (lang === 'ko') return 'Corea del Sur';
  if (lang === 'en') return 'EE. UU.';
  return 'Internacional';
}

export async function tmdbFetch<T = Record<string, unknown>>(
  path: string,
  params: Record<string, string | number | undefined> = {},
  apiKey = getDefaultTmdbKey(),
  language = 'es-ES'
): Promise<T> {
  const base = getTmdbBase();
  const url = new URL(`${base}${path}`);
  const worker = getWorkerProxyBase();
  if (!worker) {
    url.searchParams.set('api_key', apiKey || getDefaultTmdbKey());
  }
  if (!params.language) {
    url.searchParams.set('language', language);
  }
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  });
  const res = await fetch(url.toString());
  if (!res.ok) {
    throw new Error(`TMDB HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export async function resolveImdbId(
  tipo: MediaType,
  id: number,
  apiKey: string,
  language: string
): Promise<string> {
  try {
    const data = await tmdbFetch<{ imdb_id?: string }>(`/${tipo}/${id}/external_ids`, {}, apiKey, language);
    return data?.imdb_id || '';
  } catch {
    return '';
  }
}
