import type { MediaItem } from '../types/app';

export function sanitizeSearchQuery(raw: string): string {
  return String(raw || '')
    .replace(/[,.;:!?/\\|()[\]{}"_~*=<>]+/g, ' ')
    .replace(/\s+-\s+|\s+-|-\s+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isSupportedTmdbSearchItem(item: MediaItem): boolean {
  return item.media_type === 'movie' || item.media_type === 'tv';
}

function getArtworkTier(item: MediaItem): number {
  if (item.poster_path) return 2;
  if (item.backdrop_path) return 1;
  return 0;
}

export function mergeBilingualSearchResults(
  primaryResults: MediaItem[],
  secondaryResults: MediaItem[]
): MediaItem[] {
  const byKey = new Map<string, MediaItem>();

  for (const item of primaryResults) {
    if (!item?.id || !isSupportedTmdbSearchItem(item)) continue;
    const key = `${item.media_type}_${item.id}`;
    if (!byKey.has(key)) {
      byKey.set(key, { ...item });
    }
  }

  for (const sec of secondaryResults) {
    if (!sec?.id || !isSupportedTmdbSearchItem(sec)) continue;
    const key = `${sec.media_type}_${sec.id}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...sec });
      continue;
    }
    byKey.set(key, {
      ...existing,
      poster_path: existing.poster_path || sec.poster_path || null,
      backdrop_path: existing.backdrop_path || sec.backdrop_path || null,
      overview: existing.overview || sec.overview || '',
      popularity: Math.max(Number(existing.popularity || 0), Number(sec.popularity || 0)),
      vote_count: Math.max(Number(existing.vote_count || 0), Number(sec.vote_count || 0)),
      vote_average:
        Number(existing.vote_average || 0) > 0
          ? existing.vote_average
          : sec.vote_average,
    });
  }

  return Array.from(byKey.values()).sort((a, b) => {
    const artDiff = getArtworkTier(b) - getArtworkTier(a);
    if (artDiff !== 0) return artDiff;

    const popDiff = Number(b.popularity || 0) - Number(a.popularity || 0);
    if (Math.abs(popDiff) > 0.01) return popDiff;

    const votesDiff = Number(b.vote_count || 0) - Number(a.vote_count || 0);
    if (votesDiff !== 0) return votesDiff;

    return Number(b.vote_average || 0) - Number(a.vote_average || 0);
  });
}
