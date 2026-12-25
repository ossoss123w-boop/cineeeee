import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  Keyboard,
  MessageSquare,
  Search,
  Send,
  Tv,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useTvNavigation } from '../context/TvNavigationContext';
import {
  checkOrInitPrivateChat,
  removeFriendOrCancelRequest,
  respondToFriendRequest,
  searchPublicProfiles,
  sendFriendRequest,
  sendPrivateChatMessage,
  subscribePrivateChatMessages,
  updateUserProfile,
} from '../services/firestoreService';
import type {
  FriendRequestDoc,
  MediaItem,
  MediaType,
  PrivateChatMessage,
  PublicProfile,
  UserProfile,
} from '../types/app';
import { getPosterUrl, getTitle } from '../config/tmdb';
import { sanitizeHttpUrl, sortedPairId, translateFirebaseError } from '../utils/security';
import { AvatarImage } from './DefaultAvatar';

interface FriendsProfileViewProps {
  user: User | null;
  profile: UserProfile | null;
  friendRequests: FriendRequestDoc[];
  activeWatchRoomId: string | null;
  activeWatchTitle?: string;
  recentMediaPool: MediaItem[];
  onProfileUpdated: (next: UserProfile) => void;
  onOpenAuth: () => void;
  onJoinWatchRoom: (roomId: string) => void;
  onCreateInviteRoom: (movie?: MediaItem) => Promise<{
    roomId: string;
    title: string;
    mediaType: MediaType;
    tmdbId: number;
    posterPath: string;
  } | null>;
  onNotify: (msg: string, tone?: 'default' | 'warning' | 'success') => void;
}

export function FriendsProfileView({
  user,
  profile,
  friendRequests,
  activeWatchRoomId,
  activeWatchTitle,
  recentMediaPool,
  onProfileUpdated,
  onOpenAuth,
  onJoinWatchRoom,
  onCreateInviteRoom,
  onNotify,
}: FriendsProfileViewProps) {
  // Editable profile state
  const [username, setUsername] = useState(profile?.username || '');
  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [photoUrl, setPhotoUrl] = useState(profile?.photoUrl || '');
  const [bio, setBio] = useState(profile?.bio || '');
  const [savingProfile, setSavingProfile] = useState(false);

  // User search state
  const [searchTerm, setSearchTerm] = useState('');
  const [profiles, setProfiles] = useState<PublicProfile[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(false);
  const [busyPairId, setBusyPairId] = useState<string | null>(null);

  // Private chat state
  const [selectedFriend, setSelectedFriend] = useState<PublicProfile | null>(null);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<PrivateChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [invitingWatch, setInvitingWatch] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const usernameRef = useRef<HTMLInputElement | null>(null);
  const displayNameRef = useRef<HTMLInputElement | null>(null);
  const photoUrlRef = useRef<HTMLInputElement | null>(null);
  const bioRef = useRef<HTMLTextAreaElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const chatInputRef = useRef<HTMLInputElement | null>(null);
  const { openVirtualKeyboardForElement } = useTvNavigation();

  useEffect(() => {
    if (profile) {
      setUsername(profile.username);
      setDisplayName(profile.displayName);
      setPhotoUrl(profile.photoUrl);
      setBio(profile.bio);
    }
  }, [profile]);

  const isVerified = Boolean(user && user.emailVerified);

  // Auto-load up to 20 public profiles when #amigos opens (and re-query on search)
  useEffect(() => {
    if (!isVerified) {
      setProfiles([]);
      return;
    }
    let active = true;
    const timer = window.setTimeout(async () => {
      setLoadingProfiles(true);
      try {
        const list = await searchPublicProfiles(searchTerm);
        if (active) setProfiles(list);
      } catch (err) {
        if (active) onNotify(translateFirebaseError(err), 'warning');
      } finally {
        if (active) setLoadingProfiles(false);
      }
    }, searchTerm ? 250 : 0);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isVerified, searchTerm]);

  // Relationship map keyed by other user's uid
  const relationByUid = useMemo(() => {
    const map = new Map<string, FriendRequestDoc>();
    if (!user) return map;
    for (const req of friendRequests) {
      const otherUid = req.fromUid === user.uid ? req.toUid : req.fromUid;
      map.set(otherUid, req);
    }
    return map;
  }, [friendRequests, user]);

  const incomingRequests = useMemo(
    () =>
      friendRequests.filter(
        (r) => user && r.status === 'pending' && r.toUid === user.uid
      ),
    [friendRequests, user]
  );

  const outgoingRequests = useMemo(
    () =>
      friendRequests.filter(
        (r) => user && r.status === 'pending' && r.fromUid === user.uid
      ),
    [friendRequests, user]
  );

  const acceptedFriends = useMemo(() => {
    if (!user) return [];
    return friendRequests
      .filter((r) => r.status === 'accepted')
      .map((r) => {
        const isSender = r.fromUid === user.uid;
        return {
          pairId: r.pairId,
          friend: {
            uid: isSender ? r.toUid : r.fromUid,
            username: isSender ? r.toUsername : r.fromUsername,
            usernameLower: (isSender ? r.toUsername : r.fromUsername).toLowerCase(),
            displayName: isSender ? r.toDisplayName : r.fromDisplayName,
            photoUrl: isSender ? r.toPhotoUrl : r.fromPhotoUrl,
            bio: '',
          } as PublicProfile,
        };
      });
  }, [friendRequests, user]);

  // Attach private chat listener ONLY when selectedFriend has an 'accepted' friendship
  useEffect(() => {
    if (!user || !isVerified || !selectedFriend) {
      setActiveChatId(null);
      setChatMessages([]);
      return;
    }
    const rel = relationByUid.get(selectedFriend.uid);
    if (!rel || rel.status !== 'accepted') {
      setActiveChatId(null);
      setChatMessages([]);
      return;
    }

    let unsub: (() => void) | null = null;
    let cancelled = false;

    const openChat = async () => {
      try {
        const chatId = await checkOrInitPrivateChat(user.uid, selectedFriend.uid);
        if (cancelled) return;
        setActiveChatId(chatId);
        unsub = subscribePrivateChatMessages(chatId, user.uid, (msgs) => {
          setChatMessages(msgs);
        });
      } catch (err) {
        if (!cancelled) onNotify(translateFirebaseError(err), 'warning');
      }
    };
    openChat();

    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [user, isVerified, selectedFriend, relationByUid]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chatMessages.length, selectedFriend?.uid]);

  if (!user) {
    return (
      <section className="pt-24 sm:pt-28 max-w-4xl mx-auto px-4 sm:px-6 py-12">
        <div className="rounded-2xl bg-[#141418] border border-white/10 p-8 text-center space-y-4">
          <Users className="w-10 h-10 text-[#e50914] mx-auto" />
          <h1 className="text-2xl font-bold text-white">Amigos y Perfil</h1>
          <p className="text-sm text-zinc-400 max-w-md mx-auto">
            Inicia sesión para editar tu perfil público (@usuario), buscar amigos, enviar solicitudes y chatear o invitar a Watch2Together.
          </p>
          <button
            type="button"
            data-tv-default="true"
            onClick={onOpenAuth}
            className="px-6 py-2.5 rounded-xl bg-[#e50914] hover:bg-red-600 text-white text-sm font-semibold transition-colors"
          >
            Iniciar sesión o crear cuenta
          </button>
        </div>
      </section>
    );
  }

  if (!user.emailVerified) {
    return (
      <section className="pt-24 sm:pt-28 max-w-4xl mx-auto px-4 sm:px-6 py-12">
        <div className="rounded-2xl bg-[#141418] border border-amber-400/25 p-8 text-center space-y-3">
          <h1 className="text-2xl font-bold text-white">Verifica tu correo electrónico</h1>
          <p className="text-sm text-zinc-400 max-w-lg mx-auto">
            Usa el aviso superior (&quot;Reenviar correo&quot; / &quot;Ya verifiqué mi correo&quot;) para activar tu perfil social, búsqueda de usuarios y chat privado.
          </p>
        </div>
      </section>
    );
  }

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSavingProfile(true);
    try {
      const updated = await updateUserProfile(user.uid, profile, {
        username,
        displayName,
        photoUrl,
        bio,
      });
      onProfileUpdated(updated);
      onNotify('Perfil actualizado correctamente.', 'success');
    } catch (err) {
      onNotify(err instanceof Error && !err.message.includes('{') ? err.message : translateFirebaseError(err), 'warning');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSendFriend = async (target: PublicProfile) => {
    if (!profile) return;
    const pid = sortedPairId(user.uid, target.uid);
    setBusyPairId(pid);
    try {
      await sendFriendRequest(profile, target);
      onNotify(`Solicitud enviada a @${target.username}.`, 'success');
    } catch (err) {
      onNotify(translateFirebaseError(err), 'warning');
    } finally {
      setBusyPairId(null);
    }
  };

  const handleRespond = async (pairId: string, status: 'accepted' | 'rejected') => {
    setBusyPairId(pairId);
    try {
      await respondToFriendRequest(pairId, status);
      onNotify(status === 'accepted' ? 'Solicitud aceptada. ¡Ya podéis chatear!' : 'Solicitud rechazada.', 'success');
    } catch (err) {
      onNotify(translateFirebaseError(err), 'warning');
    } finally {
      setBusyPairId(null);
    }
  };

  const handleCancelOrRemove = async (pairId: string, label: string) => {
    setBusyPairId(pairId);
    try {
      await removeFriendOrCancelRequest(pairId);
      if (selectedFriend && sortedPairId(user.uid, selectedFriend.uid) === pairId) {
        setSelectedFriend(null);
      }
      onNotify(label, 'default');
    } catch (err) {
      onNotify(translateFirebaseError(err), 'warning');
    } finally {
      setBusyPairId(null);
    }
  };

  const handleSendChat = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedFriend || !chatInput.trim() || !profile) return;
    setSendingMsg(true);
    try {
      await sendPrivateChatMessage(
        user.uid,
        selectedFriend.uid,
        profile.displayName || profile.username,
        {
          type: 'text',
          text: chatInput.trim(),
        }
      );
      setChatInput('');
    } catch (err) {
      onNotify(translateFirebaseError(err), 'warning');
    } finally {
      setSendingMsg(false);
    }
  };

  const handleSendWatchInvite = async () => {
    if (!selectedFriend || !profile) return;
    setInvitingWatch(true);
    try {
      let roomPayload: {
        roomId: string;
        title: string;
        mediaType: MediaType;
        tmdbId: number;
        posterPath: string;
      } | null = null;

      if (activeWatchRoomId) {
        roomPayload = {
          roomId: activeWatchRoomId,
          title: activeWatchTitle || 'Sala Watch2Together',
          mediaType: 'movie',
          tmdbId: 0,
          posterPath: '',
        };
      } else {
        roomPayload = await onCreateInviteRoom(recentMediaPool[0]);
      }

      if (!roomPayload) {
        onNotify('No se pudo crear la sala Watch2Together.', 'warning');
        return;
      }

      await sendPrivateChatMessage(
        user.uid,
        selectedFriend.uid,
        profile.displayName || profile.username,
        {
          type: 'watch_invite',
          text: `Te invito a ver "${roomPayload.title}" en Watch2Together`,
          roomId: roomPayload.roomId,
          movieTitle: roomPayload.title,
          mediaType: roomPayload.mediaType,
          tmdbId: roomPayload.tmdbId,
          posterPath: roomPayload.posterPath,
        }
      );
      onNotify('Invitación a Watch2Together enviada al chat.', 'success');
    } catch (err) {
      onNotify(translateFirebaseError(err), 'warning');
    } finally {
      setInvitingWatch(false);
    }
  };

  return (
    <section className="pt-24 sm:pt-28 max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-10 pb-16 space-y-8">
      <div className="border-b border-white/10 pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white">Amigos y Perfil</h1>
          <p className="text-sm text-zinc-400 mt-1">
            Edita tu ficha pública, busca otros usuarios, gestiona amistades y chatea en tiempo real.
          </p>
        </div>
        {profile && (
          <div className="flex items-center gap-2.5 text-xs text-zinc-300 font-mono-nums">
            <span>@{profile.username}</span>
            <span>·</span>
            <span>{acceptedFriends.length} amigos</span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Column 1: Mi Perfil Editable */}
        <div className="lg:col-span-4 rounded-2xl bg-[#141418] border border-white/10 p-5 space-y-5">
          <div className="flex items-center gap-3.5">
            <AvatarImage
              src={photoUrl}
              name={displayName || username || 'Mi perfil'}
              sizeClass="w-16 h-16"
            />
            <div className="min-w-0">
              <h2 className="text-base font-bold text-white truncate">
                {displayName || profile?.displayName || 'Mi perfil'}
              </h2>
              <p className="text-xs text-zinc-400 font-mono-nums truncate">
                @{username || profile?.username || 'usuario'}
              </p>
            </div>
          </div>

          <form onSubmit={handleSaveProfile} className="space-y-3.5">
            <div className="space-y-1">
              <label htmlFor="profile-username" className="block text-xs font-semibold text-zinc-300">
                Usuario único (@username)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  ref={usernameRef}
                  id="profile-username"
                  type="text"
                  required
                  maxLength={24}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="flex-1 min-w-0 px-3.5 py-2 rounded-xl bg-zinc-900 border border-white/15 text-sm text-white focus:outline-none focus:ring-2 focus:ring-[#e50914]/50"
                />
                <button
                  type="button"
                  onClick={() => usernameRef.current && openVirtualKeyboardForElement(usernameRef.current)}
                  aria-label="Teclado en pantalla para usuario"
                  title="Teclado en pantalla"
                  className="w-9 h-9 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-200 flex items-center justify-center shrink-0"
                >
                  <Keyboard className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="profile-displayname" className="block text-xs font-semibold text-zinc-300">
                Nombre visible
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  ref={displayNameRef}
                  id="profile-displayname"
                  type="text"
                  required
                  maxLength={50}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="flex-1 min-w-0 px-3.5 py-2 rounded-xl bg-zinc-900 border border-white/15 text-sm text-white focus:outline-none focus:ring-2 focus:ring-[#e50914]/50"
                />
                <button
                  type="button"
                  onClick={() => displayNameRef.current && openVirtualKeyboardForElement(displayNameRef.current)}
                  aria-label="Teclado en pantalla para nombre visible"
                  title="Teclado en pantalla"
                  className="w-9 h-9 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-200 flex items-center justify-center shrink-0"
                >
                  <Keyboard className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="profile-photourl" className="block text-xs font-semibold text-zinc-300">
                URL de foto de perfil (opcional)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  ref={photoUrlRef}
                  id="profile-photourl"
                  type="url"
                  maxLength={500}
                  value={photoUrl}
                  onChange={(e) => setPhotoUrl(e.target.value)}
                  placeholder="https://..."
                  className="flex-1 min-w-0 px-3.5 py-2 rounded-xl bg-zinc-900 border border-white/15 text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#e50914]/50"
                />
                <button
                  type="button"
                  onClick={() => photoUrlRef.current && openVirtualKeyboardForElement(photoUrlRef.current)}
                  aria-label="Teclado en pantalla para foto"
                  title="Teclado en pantalla"
                  className="w-9 h-9 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-200 flex items-center justify-center shrink-0"
                >
                  <Keyboard className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label htmlFor="profile-bio" className="block text-xs font-semibold text-zinc-300">
                Bio / estado
              </label>
              <div className="flex items-start gap-1.5">
                <textarea
                  ref={bioRef}
                  id="profile-bio"
                  rows={3}
                  maxLength={240}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="¿Qué película o serie estás viendo hoy?"
                  className="flex-1 min-w-0 px-3.5 py-2 rounded-xl bg-zinc-900 border border-white/15 text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#e50914]/50 resize-none"
                />
                <button
                  type="button"
                  onClick={() => bioRef.current && openVirtualKeyboardForElement(bioRef.current)}
                  aria-label="Teclado en pantalla para bio"
                  title="Teclado en pantalla"
                  className="w-9 h-9 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-200 flex items-center justify-center shrink-0"
                >
                  <Keyboard className="w-4 h-4" />
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={savingProfile || !profile}
              className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-zinc-200 text-black text-sm font-semibold transition-colors disabled:opacity-50"
            >
              {!profile ? 'Cargando perfil...' : savingProfile ? 'Guardando...' : 'Guardar perfil público'}
            </button>
          </form>

          {/* Pending Requests */}
          {(incomingRequests.length > 0 || outgoingRequests.length > 0) && (
            <div className="pt-4 border-t border-white/10 space-y-3">
              <h3 className="text-sm font-bold text-white">Solicitudes de amistad</h3>

              {incomingRequests.map((req) => (
                <div
                  key={req.pairId}
                  className="p-3 rounded-xl bg-zinc-900/90 border border-white/10 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <AvatarImage src={req.fromPhotoUrl} name={req.fromDisplayName} sizeClass="w-9 h-9" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">{req.fromDisplayName}</p>
                      <p className="text-[11px] text-zinc-400 truncate">@{req.fromUsername}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busyPairId === req.pairId}
                      onClick={() => handleRespond(req.pairId, 'accepted')}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/30 text-emerald-200 text-xs font-semibold"
                    >
                      Aceptar
                    </button>
                    <button
                      type="button"
                      disabled={busyPairId === req.pairId}
                      onClick={() => handleRespond(req.pairId, 'rejected')}
                      className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold"
                    >
                      Rechazar
                    </button>
                  </div>
                </div>
              ))}

              {outgoingRequests.map((req) => (
                <div
                  key={req.pairId}
                  className="p-3 rounded-xl bg-zinc-900/60 border border-white/10 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <AvatarImage src={req.toPhotoUrl} name={req.toDisplayName} sizeClass="w-9 h-9" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">{req.toDisplayName}</p>
                      <p className="text-[11px] text-zinc-400 truncate">@{req.toUsername} · Enviada</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyPairId === req.pairId}
                    onClick={() => handleCancelOrRemove(req.pairId, 'Solicitud cancelada.')}
                    className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold shrink-0"
                  >
                    Cancelar
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Column 2: Buscador de perfiles y Amigos */}
        <div className="lg:col-span-4 rounded-2xl bg-[#141418] border border-white/10 p-5 space-y-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-white">Buscar personas</h2>
            <p className="text-xs text-zinc-400">Busca por @usuario o nombre visible (hasta 20 perfiles).</p>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                data-tv-default="true"
                aria-label="Buscar usuario"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar @usuario o nombre..."
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-zinc-900 border border-white/15 text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-white/25"
              />
            </div>
            <button
              type="button"
              onClick={() => searchInputRef.current && openVirtualKeyboardForElement(searchInputRef.current)}
              aria-label="Teclado en pantalla para buscar personas"
              title="Teclado en pantalla"
              className="w-10 h-10 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-200 flex items-center justify-center shrink-0"
            >
              <Keyboard className="w-4 h-4" />
            </button>
          </div>

          {/* Accepted Friends Quick List */}
          {acceptedFriends.length > 0 && (
            <div className="space-y-2 pt-1">
              <h3 className="text-xs font-semibold text-zinc-400">Mis amigos</h3>
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {acceptedFriends.map(({ pairId, friend }) => {
                  const isSelected = selectedFriend?.uid === friend.uid;
                  return (
                    <div
                      key={pairId}
                      className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 transition-colors ${
                        isSelected
                          ? 'bg-white/10 border-white/30'
                          : 'bg-zinc-900/75 border-white/10'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AvatarImage src={friend.photoUrl} name={friend.displayName} sizeClass="w-9 h-9" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white truncate">{friend.displayName}</p>
                          <p className="text-[11px] text-zinc-400 truncate">@{friend.username}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setSelectedFriend(friend)}
                          className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-zinc-200 text-black text-xs font-semibold inline-flex items-center gap-1"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>Chat</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyPairId === pairId}
                          onClick={() => handleCancelOrRemove(pairId, 'Amigo eliminado.')}
                          aria-label={`Eliminar amigo ${friend.displayName}`}
                          title="Eliminar amigo"
                          className="w-8 h-8 rounded-lg bg-zinc-800 hover:bg-red-950/70 text-zinc-300 hover:text-red-200 flex items-center justify-center"
                        >
                          <UserMinus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Public Directory */}
          <div className="space-y-2 pt-2 border-t border-white/10">
            <h3 className="text-xs font-semibold text-zinc-400">Directorio público</h3>
            {loadingProfiles ? (
              <p className="text-xs text-zinc-400 py-6 text-center">Cargando perfiles...</p>
            ) : profiles.filter((p) => p.uid !== user.uid).length === 0 ? (
              <p className="text-xs text-zinc-500 py-6 text-center">
                No hay otros perfiles que coincidan con tu búsqueda.
              </p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {profiles
                  .filter((p) => p.uid !== user.uid)
                  .map((person) => {
                    const rel = relationByUid.get(person.uid);
                    const pid = sortedPairId(user.uid, person.uid);
                    const busy = busyPairId === pid;

                    return (
                      <div
                        key={person.uid}
                        className="p-3 rounded-xl bg-zinc-900/75 border border-white/10 flex items-center justify-between gap-2.5"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <AvatarImage src={person.photoUrl} name={person.displayName} sizeClass="w-10 h-10" />
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-white truncate">{person.displayName}</p>
                            <p className="text-xs text-zinc-400 truncate">@{person.username}</p>
                            {person.bio && (
                              <p className="text-[11px] text-zinc-500 truncate mt-0.5">{person.bio}</p>
                            )}
                          </div>
                        </div>

                        <div className="shrink-0">
                          {!rel || rel.status === 'rejected' ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleSendFriend(person)}
                              className="px-3 py-1.5 rounded-lg bg-[#e50914] hover:bg-red-600 text-white text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <UserPlus className="w-3.5 h-3.5" />
                              <span>Agregar amigo</span>
                            </button>
                          ) : rel.status === 'accepted' ? (
                            <button
                              type="button"
                              onClick={() => setSelectedFriend(person)}
                              className="px-3 py-1.5 rounded-lg bg-white text-black text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span>Chat</span>
                            </button>
                          ) : rel.fromUid === user.uid ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleCancelOrRemove(pid, 'Solicitud cancelada.')}
                              className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold"
                            >
                              Cancelar
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleRespond(pid, 'accepted')}
                              className="px-3 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Aceptar</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        </div>

        {/* Column 3: Chat Privado en Tiempo Real */}
        <div className="lg:col-span-4 rounded-2xl bg-[#141418] border border-white/10 flex flex-col h-[560px] overflow-hidden">
          {!selectedFriend ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
              <MessageSquare className="w-9 h-9 text-zinc-500" />
              <h2 className="text-base font-bold text-white">Chat privado</h2>
              <p className="text-xs text-zinc-400 max-w-xs">
                Selecciona a uno de tus amigos aceptados para conversar en tiempo real o enviarle una invitación directa a Watch2Together.
              </p>
            </div>
          ) : (
            <>
              <div className="p-4 border-b border-white/10 flex items-center justify-between gap-2 bg-zinc-900/60">
                <div className="flex items-center gap-2.5 min-w-0">
                  <AvatarImage
                    src={selectedFriend.photoUrl}
                    name={selectedFriend.displayName}
                    sizeClass="w-9 h-9"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">{selectedFriend.displayName}</p>
                    <p className="text-[11px] text-zinc-400 truncate">@{selectedFriend.username}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={invitingWatch || !activeChatId}
                    onClick={handleSendWatchInvite}
                    className="px-3 py-1.5 rounded-lg bg-[#e50914] hover:bg-red-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Tv className="w-3.5 h-3.5" />
                    <span>Invitar a Watch2Together</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedFriend(null)}
                    aria-label="Cerrar chat"
                    className="w-8 h-8 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {chatMessages.length === 0 ? (
                  <p className="text-center text-xs text-zinc-500 py-10">
                    Aún no hay mensajes. ¡Envía el primero o invita a Watch2Together!
                  </p>
                ) : (
                  chatMessages.map((m) => {
                    const isMine = m.senderUid === user.uid;
                    const invitePoster = m.posterPath
                      ? getPosterUrl({ poster_path: m.posterPath })
                      : '';
                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                      >
                        {m.type === 'watch_invite' && m.roomId ? (
                          <button
                            type="button"
                            onClick={() => onJoinWatchRoom(m.roomId)}
                            className="max-w-[85%] text-left rounded-xl bg-gradient-to-br from-[#231015] to-[#161822] border border-[#e50914]/40 hover:border-[#e50914] p-3 space-y-2 transition-colors"
                          >
                            <div className="flex items-center gap-2.5">
                              {invitePoster && (
                                <img
                                  src={sanitizeHttpUrl(invitePoster)}
                                  alt={m.movieTitle || 'Sala'}
                                  referrerPolicy="no-referrer"
                                  className="w-10 h-14 rounded object-cover shrink-0"
                                />
                              )}
                              <div className="min-w-0">
                                <p className="text-[11px] font-semibold text-red-300">
                                  Invitación a Watch2Together
                                </p>
                                <p className="text-xs font-bold text-white truncate">
                                  {m.movieTitle || getTitle({ title: m.movieTitle })}
                                </p>
                                <p className="text-[11px] text-zinc-400 font-mono-nums">
                                  Sala: {m.roomId}
                                </p>
                              </div>
                            </div>
                            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#e50914] text-white text-xs font-semibold">
                              <Tv className="w-3.5 h-3.5" />
                              <span>Entrar a la sala</span>
                            </span>
                          </button>
                        ) : (
                          <div
                            className={`max-w-[82%] px-3.5 py-2 rounded-2xl text-xs sm:text-sm leading-relaxed ${
                              isMine
                                ? 'bg-[#e50914] text-white rounded-br-sm'
                                : 'bg-zinc-800 text-zinc-100 rounded-bl-sm'
                            }`}
                          >
                            {m.text}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
                <div ref={chatEndRef} />
              </div>

              <form onSubmit={handleSendChat} className="p-3 border-t border-white/10 flex items-center gap-2 bg-zinc-900/50">
                <input
                  ref={chatInputRef}
                  type="text"
                  aria-label="Mensaje privado"
                  maxLength={1000}
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Escribe un mensaje..."
                  className="flex-1 min-w-0 px-3.5 py-2 rounded-xl bg-zinc-900 border border-white/15 text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#e50914]/50"
                />
                <button
                  type="button"
                  onClick={() => chatInputRef.current && openVirtualKeyboardForElement(chatInputRef.current)}
                  aria-label="Teclado en pantalla para chat privado"
                  title="Teclado en pantalla"
                  className="w-10 h-10 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-200 flex items-center justify-center shrink-0"
                >
                  <Keyboard className="w-4 h-4" />
                </button>
                <button
                  type="submit"
                  disabled={sendingMsg || !chatInput.trim() || !activeChatId}
                  aria-label="Enviar mensaje"
                  className="w-10 h-10 rounded-xl bg-white hover:bg-zinc-200 text-black flex items-center justify-center disabled:opacity-40 transition-colors shrink-0"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
