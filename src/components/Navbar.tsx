import { useState } from 'react';
import type { User } from 'firebase/auth';
import { Crown, LogOut, Menu, Search, Tv, Users, X } from 'lucide-react';
import spiderImgUrl from '../assets/images/by_monta_spider_icon_1795906724322.jpg';
import type { UserProfile, ViewName } from '../types/app';
import { AvatarImage } from './DefaultAvatar';

interface NavbarProps {
  activeView: ViewName;
  onNavigate: (view: ViewName) => void;
  onOpenSearch: () => void;
  onOpenAuth: () => void;
  onSignOut: () => void;
  onOpenWatchLobby: () => void;
  language: 'es-ES' | 'en-US';
  onChangeLanguage: (lang: 'es-ES' | 'en-US') => void;
  myListCount: number;
  pendingFriendsCount: number;
  user: User | null;
  profile: UserProfile | null;
  hasVipAccess: boolean;
  isOwner: boolean;
  onOpenPremium: () => void;
}

export function Navbar({
  activeView,
  onNavigate,
  onOpenSearch,
  onOpenAuth,
  onSignOut,
  onOpenWatchLobby,
  language,
  onChangeLanguage,
  myListCount,
  pendingFriendsCount,
  user,
  profile,
  hasVipAccess,
  isOwner,
  onOpenPremium,
}: NavbarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const isEnglish = language === 'en-US';

  const navItems: { id: ViewName; label: string }[] = [
    { id: 'home', label: 'Inicio' },
    { id: 'movies', label: 'Películas' },
    { id: 'tv', label: 'Series' },
    { id: 'anime', label: 'Anime' },
    { id: 'discover', label: 'Explorar' },
    { id: 'mylist', label: 'Mi Lista' },
    { id: 'amigos', label: 'Amigos y Perfil' },
  ];

  const handleSelectNav = (view: ViewName) => {
    setMobileOpen(false);
    onNavigate(view);
  };

  return (
    <header className="fixed top-0 inset-x-0 z-40 transition-colors duration-300 bg-gradient-to-b from-[#0b0b0d]/95 via-[#0b0b0d]/85 to-transparent backdrop-blur-md border-b border-white/5">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 h-16 flex items-center justify-between gap-4">
        {/* Brand */}
        <button
          type="button"
          onClick={() => handleSelectNav('home')}
          aria-label="Ir al inicio de BY_MONTA"
          className="inline-flex items-center gap-2.5 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 rounded-lg py-1 shrink-0"
        >
          <img
            src={spiderImgUrl}
            alt="BY_MONTA"
            className="w-7 h-7 rounded-md object-cover border border-white/15"
          />
          <span className="font-display text-2xl tracking-[0.12em] text-white group-hover:text-[#e50914] transition-colors whitespace-nowrap">
            BY_MONTA
          </span>
        </button>

        {/* Desktop Nav */}
        <nav aria-label="Navegación principal" className="hidden lg:flex items-center gap-0.5 xl:gap-1">
          {navItems.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectNav(item.id)}
                className={`px-2.5 xl:px-3 py-1.5 rounded-lg text-xs xl:text-sm font-medium transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                  isActive
                    ? 'bg-white text-black font-semibold'
                    : 'text-zinc-300 hover:text-white hover:bg-white/10'
                }`}
              >
                <span>{item.label}</span>
                {item.id === 'mylist' && myListCount > 0 && (
                  <span
                    className={`font-mono-nums text-[11px] font-semibold px-1.5 py-0.2 rounded ${
                      isActive ? 'bg-black/15 text-black' : 'bg-white/15 text-white'
                    }`}
                  >
                    {myListCount}
                  </span>
                )}
                {item.id === 'amigos' && pendingFriendsCount > 0 && (
                  <span className="font-mono-nums text-[11px] font-bold px-1.5 py-0.2 rounded bg-[#e50914] text-white">
                    {pendingFriendsCount}
                  </span>
                )}
              </button>
            );
          })}
          <button
            type="button"
            onClick={onOpenWatchLobby}
            className={`px-2.5 xl:px-3 py-1.5 rounded-lg text-xs xl:text-sm font-medium transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
              activeView === 'watch'
                ? 'bg-[#e50914] text-white font-semibold'
                : 'text-red-300 hover:text-white hover:bg-[#e50914]/20'
            }`}
          >
            <Tv className="w-3.5 h-3.5" />
            <span>Watch2Together</span>
          </button>
        </nav>

        {/* Right Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenPremium}
            aria-label="Abrir planes Premium y códigos VIP"
            className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold tracking-wide transition-colors whitespace-nowrap shrink-0 border ${
              hasVipAccess
                ? 'bg-amber-400/15 hover:bg-amber-400/25 border-amber-400/50 text-amber-300'
                : 'bg-amber-400 hover:bg-amber-300 border-amber-300 text-black'
            }`}
          >
            <Crown className="w-3.5 h-3.5 shrink-0" />
            <span>{isOwner ? 'ADMIN VIP' : hasVipAccess ? 'VIP ACTIVO' : 'PREMIUM'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Abrir buscador"
            title="Buscar (Q)"
            className="w-9 h-9 rounded-lg bg-zinc-900/80 border border-white/10 flex items-center justify-center text-zinc-300 hover:text-white hover:bg-zinc-800 transition-colors shrink-0"
          >
            <Search className="w-4 h-4" />
          </button>

          {/* ES / ING Language Toggle */}
          <div
            role="group"
            aria-label="Idioma de títulos y portadas ES o ING"
            className="inline-flex items-center p-0.5 rounded-lg bg-zinc-900/90 border border-white/10 shrink-0"
          >
            <button
              type="button"
              onClick={() => onChangeLanguage('es-ES')}
              aria-pressed={!isEnglish}
              title="Títulos y portadas en Español"
              className={`px-2 sm:px-2.5 py-1 rounded-md text-xs font-bold tracking-wide transition-colors whitespace-nowrap ${
                !isEnglish
                  ? 'bg-[#e50914] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              ES
            </button>
            <button
              type="button"
              onClick={() => onChangeLanguage('en-US')}
              aria-pressed={isEnglish}
              title="Titles & posters in English"
              className={`px-2 sm:px-2.5 py-1 rounded-md text-xs font-bold tracking-wide transition-colors whitespace-nowrap ${
                isEnglish
                  ? 'bg-[#e50914] text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              ING
            </button>
          </div>

          {/* Account CTA */}
          {user ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleSelectNav('amigos')}
                className="inline-flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-lg bg-zinc-900/90 hover:bg-zinc-800 border border-white/10 transition-colors max-w-[170px]"
              >
                <AvatarImage
                  src={profile?.photoUrl || user.photoURL}
                  name={profile?.displayName || user.displayName || 'Perfil'}
                  sizeClass="w-7 h-7"
                />
                <span className="text-xs font-semibold text-white truncate">
                  {profile?.username ? `@${profile.username}` : profile?.displayName || 'Mi perfil'}
                </span>
              </button>
              <button
                type="button"
                onClick={onSignOut}
                aria-label="Cerrar sesión"
                title="Cerrar sesión"
                className="w-9 h-9 rounded-lg bg-zinc-900/80 hover:bg-red-950/70 border border-white/10 hover:border-red-500/30 flex items-center justify-center text-zinc-300 hover:text-red-200 transition-colors shrink-0"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="px-3.5 py-2 rounded-lg bg-[#e50914] hover:bg-red-600 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              Iniciar sesión
            </button>
          )}

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label="Abrir menú"
            aria-expanded={mobileOpen}
            className="lg:hidden w-9 h-9 rounded-lg bg-zinc-900/80 border border-white/10 flex items-center justify-center text-zinc-200 hover:text-white shrink-0"
          >
            {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <nav
          aria-label="Navegación móvil"
          className="lg:hidden mx-4 mb-3 p-2.5 rounded-2xl bg-zinc-900/95 backdrop-blur-xl border border-white/10 shadow-2xl grid grid-cols-2 sm:grid-cols-4 gap-1.5"
        >
          {navItems.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectNav(item.id)}
                className={`px-3 py-2.5 rounded-xl text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                  isActive
                    ? 'bg-white text-black'
                    : 'text-zinc-300 hover:bg-white/10'
                }`}
              >
                {item.id === 'amigos' && <Users className="w-3.5 h-3.5" />}
                <span>{item.label}</span>
                {item.id === 'amigos' && pendingFriendsCount > 0 && (
                  <span className="font-mono-nums text-[10px] px-1.5 rounded bg-[#e50914] text-white">
                    {pendingFriendsCount}
                  </span>
                )}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              onOpenPremium();
            }}
            className={`px-3 py-2.5 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 border ${
              hasVipAccess
                ? 'bg-amber-400/15 border-amber-400/45 text-amber-300'
                : 'bg-amber-400 border-amber-300 text-black'
            }`}
          >
            <Crown className="w-3.5 h-3.5" />
            <span>{isOwner ? 'ADMIN VIP' : hasVipAccess ? 'VIP ACTIVO' : 'PREMIUM'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              onOpenWatchLobby();
            }}
            className="px-3 py-2.5 rounded-xl text-xs font-semibold bg-[#e50914]/20 border border-[#e50914]/30 text-red-200 hover:bg-[#e50914]/30 flex items-center justify-center gap-1.5"
          >
            <Tv className="w-3.5 h-3.5" />
            <span>Watch2Together</span>
          </button>
        </nav>
      )}
    </header>
  );
}
