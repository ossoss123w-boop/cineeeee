import type { MediaType, ProviderConfig, ServerGroup } from '../types/app';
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
  vidlink: [33, 36, 35, 46, 22, 86, 92, 85, 247, 225, 235, 250, 244, 202, 192, 156, 201, 178, 168, 225],
  vidnest: [33, 36, 35, 46, 22, 86, 92, 85, 247, 225, 235, 248, 248, 215, 223, 156, 223, 181, 169, 225],
  vidrock: [33, 36, 35, 46, 22, 86, 92, 85, 247, 225, 235, 228, 242, 199, 192, 156, 215, 165, 179, 225],
  vidsrc: [33, 36, 35, 46, 22, 86, 92, 85, 247, 225, 235, 229, 239, 199, 133, 193, 209, 239, 162, 163, 183, 185, 135, 197],
  vidprime: [33, 36, 35, 46, 22, 86, 92, 85, 247, 225, 235, 230, 239, 205, 198, 215, 151, 180, 168, 190, 250],
  viduki: [33, 36, 35, 46, 22, 86, 92, 85, 246, 255, 248, 184, 235, 205, 207, 199, 210, 169, 233, 160, 176, 168, 204, 219, 222],
  twoembed: [33, 36, 35, 46, 22, 86, 92, 85, 246, 255, 248, 184, 175, 193, 198, 208, 220, 164, 233, 173, 182, 243],
} as const;

export function getWorkerProxyBase(): string {
  const envVal = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_WORKER_PROXY_URL;
  return sanitizeHttpUrl(envVal || '');
}

export const PROVEEDORES: ProviderConfig[] = [
  // IZQUIERDA — Servidores Doblados (ES / LAT) y Multi-Audio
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
    id: 'vidlink-es',
    nombre: 'VidLink · Multi-Audio',
    category: 'dub',
    langTag: 'ES / LAT',
    getUrl: (tipo: MediaType, id: number, t = 1, e = 1) => {
      const base = decodeEndpoint(EP.vidlink);
      const raw =
        tipo === 'tv'
          ? `${base}tv/${id}/${t}/${e}?primaryColor=e11d48&autoplay=true`
          : `${base}movie/${id}?primaryColor=e11d48&autoplay=true`;
      return sanitizeHttpUrl(raw);
    },
  },
  {
    id: 'vidnest-es',
    nombre: 'VidNest · Audio ES',
    category: 'dub',
    langTag: 'ES / LAT',
    getUrl: (tipo: MediaType, id: number, t = 1, e = 1) => {
      const base = decodeEndpoint(EP.vidnest);
      const raw =
        tipo === 'tv'
          ? `${base}tv/${id}/${t}/${e}?lang=es`
          : `${base}movie/${id}?lang=es`;
      return sanitizeHttpUrl(raw);
    },
  },
  {
    id: 'vidrock-es',
    nombre: 'VidRock · HD Multi',
    category: 'dub',
    langTag: 'MULTI ES',
    getUrl: (tipo: MediaType, id: number, t = 1, e = 1) => {
      const base = decodeEndpoint(EP.vidrock);
      const raw = tipo === 'tv' ? `${base}tv/${id}/${t}/${e}` : `${base}movie/${id}`;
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

export const PROVEEDOR_DEFECTO = 'vidlink-es';

export function getProviderById(providerId: string): ProviderConfig {
  return PROVEEDORES.find((p) => p.id === providerId) || PROVEEDORES[1] || PROVEEDORES[0];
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
