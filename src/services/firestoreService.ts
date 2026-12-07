import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  endAt,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAt,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase/firebaseClient';
import type {
  FriendRequestDoc,
  MediaItem,
  MediaType,
  PrivateChatMessage,
  PublicProfile,
  SavedMediaItem,
  UserProfile,
  WatchHistoryItem,
  WatchRoomDoc,
  WatchRoomMessage,
  WatchRoomParticipant,
} from '../types/app';
import { isValidUsername, normalizeUsername, sanitizeHttpUrl, sortedPairId } from '../utils/security';

function requireDb() {
  if (!db) {
    throw new Error('firebase-not-configured');
  }
  return db;
}

export function mediaItemKey(mediaType: MediaType, id: number): string {
  return `${mediaType}_${id}`;
}

function clampString(val: unknown, max: number): string {
  return typeof val === 'string' ? val.trim().slice(0, max) : '';
}

function clampNum(val: unknown, min: number, max: number, fallback = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function buildDefaultUsername(user: User, preferred?: string): string {
  const candidate = normalizeUsername(preferred || user.displayName || '');
  if (isValidUsername(candidate)) return candidate;
  const emailBase = (user.email || 'usuario').split('@')[0].replace(/[^a-zA-Z0-9_.-]/g, '');
  const base = (emailBase || 'usuario').slice(0, 14);
  const suffix = user.uid.slice(0, 5).toLowerCase();
  const composed = `${base}_${suffix}`;
  return composed.length >= 3 ? composed.slice(0, 24) : `user_${user.uid.slice(0, 6)}`;
}

export async function ensureUserProfile(user: User, preferredUsername?: string): Promise<UserProfile> {
  const firestore = requireDb();
  const userRef = doc(firestore, 'users', user.uid);
  const publicRef = doc(firestore, 'publicProfiles', user.uid);

  let existingSnap;
  try {
    existingSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
  }

  if (existingSnap.exists()) {
    const data = existingSnap.data() as UserProfile;
    // Ensure publicProfile exists and is synced
    try {
      const pubSnap = await getDoc(publicRef);
      if (!pubSnap.exists()) {
        await setDoc(publicRef, {
          uid: data.uid,
          username: data.username,
          usernameLower: data.usernameLower,
          displayName: data.displayName,
          photoUrl: sanitizeHttpUrl(data.photoUrl),
          bio: clampString(data.bio, 240),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `publicProfiles/${user.uid}`);
    }
    return data;
  }

  // Reserve a unique username
  let username = buildDefaultUsername(user, preferredUsername);
  let usernameLower = username.toLowerCase();
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      const claimSnap = await getDoc(doc(firestore, 'usernames', usernameLower));
      if (!claimSnap.exists() || claimSnap.data()?.uid === user.uid) {
        break;
      }
      username = `${username.slice(0, 18)}_${Math.floor(100 + Math.random() * 900)}`;
      usernameLower = username.toLowerCase();
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `usernames/${usernameLower}`);
    }
  }

  const displayName = clampString(user.displayName || username, 50) || username;
  const photoUrl = sanitizeHttpUrl(user.photoURL || '');
  const email = clampString(user.email || `${user.uid}@user.local`, 254);

  const batch = writeBatch(firestore);
  batch.set(doc(firestore, 'usernames', usernameLower), {
    uid: user.uid,
    username,
    createdAt: serverTimestamp(),
  });
  batch.set(userRef, {
    uid: user.uid,
    email,
    username,
    usernameLower,
    displayName,
    photoUrl,
    bio: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(publicRef, {
    uid: user.uid,
    username,
    usernameLower,
    displayName,
    photoUrl,
    bio: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
  }

  return {
    uid: user.uid,
    email,
    username,
    usernameLower,
    displayName,
    photoUrl,
    bio: '',
  };
}

export async function updateUserProfile(
  uid: string,
  currentProfile: UserProfile,
  updates: {
    username: string;
    displayName: string;
    photoUrl: string;
    bio: string;
  }
): Promise<UserProfile> {
  const firestore = requireDb();
  const cleanUsername = normalizeUsername(updates.username);
  if (!isValidUsername(cleanUsername)) {
    throw new Error('El usuario debe tener entre 3 y 24 caracteres (letras, números, ".", "_" o "-").');
  }
  const newLower = cleanUsername.toLowerCase();
  const oldLower = currentProfile.usernameLower.toLowerCase();
  const displayName = clampString(updates.displayName || cleanUsername, 50) || cleanUsername;
  const photoUrl = sanitizeHttpUrl(updates.photoUrl || '');
  const bio = clampString(updates.bio || '', 240);

  if (updates.photoUrl.trim() && !photoUrl) {
    throw new Error('La URL de la foto de perfil debe empezar con http:// o https://.');
  }

  if (newLower !== oldLower) {
    let existingClaim;
    try {
      existingClaim = await getDoc(doc(firestore, 'usernames', newLower));
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `usernames/${newLower}`);
    }
    if (existingClaim.exists() && existingClaim.data()?.uid !== uid) {
      throw new Error('username-taken');
    }
  }

  const batch = writeBatch(firestore);
  if (newLower !== oldLower) {
    if (oldLower) {
      batch.delete(doc(firestore, 'usernames', oldLower));
    }
    batch.set(doc(firestore, 'usernames', newLower), {
      uid,
      username: cleanUsername,
      createdAt: serverTimestamp(),
    });
  }

  batch.update(doc(firestore, 'users', uid), {
    username: cleanUsername,
    usernameLower: newLower,
    displayName,
    photoUrl,
    bio,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(firestore, 'publicProfiles', uid), {
    username: cleanUsername,
    usernameLower: newLower,
    displayName,
    photoUrl,
    bio,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }

  return {
    ...currentProfile,
    username: cleanUsername,
    usernameLower: newLower,
    displayName,
    photoUrl,
    bio,
  };
}

// ============================================================
// Favorites / My List / Watchlist / Watch History
// ============================================================

export function subscribeSavedCollection(
  uid: string,
  colName: 'favorites' | 'mylist' | 'watchlist',
  onUpdate: (items: SavedMediaItem[]) => void
): Unsubscribe {
  const firestore = requireDb();
  const path = `users/${uid}/${colName}`;
  const q = query(
    collection(firestore, 'users', uid, colName),
    orderBy('addedAt', 'desc'),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => d.data() as SavedMediaItem);
      onUpdate(items);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export async function setSavedMediaItem(
  uid: string,
  colName: 'favorites' | 'mylist' | 'watchlist',
  item: MediaItem,
  mediaType: MediaType,
  shouldSave: boolean
): Promise<void> {
  const firestore = requireDb();
  const itemKey = mediaItemKey(mediaType, item.id);
  const path = `users/${uid}/${colName}/${itemKey}`;
  const ref = doc(firestore, 'users', uid, colName, itemKey);

  try {
    if (!shouldSave) {
      await deleteDoc(ref);
      return;
    }
    const payload = {
      uid,
      id: clampNum(item.id, 1, 999999999, 1),
      media_type: mediaType,
      title: clampString(item.title || item.name || item.original_title || 'Sin título', 200) || 'Sin título',
      poster_path: clampString(item.poster_path || '', 300),
      backdrop_path: clampString(item.backdrop_path || '', 300),
      vote_average: clampNum(item.vote_average, 0, 10, 0),
      release_date: clampString(item.release_date || item.first_air_date || '', 30),
      overview: clampString(item.overview || '', 1200),
      original_language: clampString(item.original_language || '', 16),
      addedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
  } catch (err) {
    handleFirestoreError(err, shouldSave ? OperationType.WRITE : OperationType.DELETE, path);
  }
}

export function subscribeWatchHistory(
  uid: string,
  onUpdate: (items: WatchHistoryItem[]) => void
): Unsubscribe {
  const firestore = requireDb();
  const path = `users/${uid}/history`;
  const q = query(
    collection(firestore, 'users', uid, 'history'),
    orderBy('updatedAt', 'desc'),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => {
        const data = d.data() as WatchHistoryItem;
        return data;
      });
      onUpdate(items);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export async function upsertWatchHistory(
  uid: string,
  entry: {
    id: number;
    media_type: MediaType;
    title: string;
    poster_path?: string | null;
    backdrop_path?: string | null;
    vote_average?: number;
    release_date?: string;
    lastSeason: number;
    lastEpisode: number;
    positionSeconds: number;
    durationSeconds: number;
    serverId: string;
  }
): Promise<void> {
  const firestore = requireDb();
  const itemKey = mediaItemKey(entry.media_type, entry.id);
  const path = `users/${uid}/history/${itemKey}`;
  const ref = doc(firestore, 'users', uid, 'history', itemKey);

  const pos = Math.floor(clampNum(entry.positionSeconds, 0, 86400, 0));
  const dur = Math.floor(clampNum(entry.durationSeconds, 0, 86400, 0));
  const pct = dur > 0 ? Math.min(100, Math.max(0, Math.round((pos / dur) * 100))) : 0;

  try {
    await setDoc(ref, {
      uid,
      id: clampNum(entry.id, 1, 999999999, 1),
      media_type: entry.media_type,
      title: clampString(entry.title || 'Sin título', 200) || 'Sin título',
      poster_path: clampString(entry.poster_path || '', 300),
      backdrop_path: clampString(entry.backdrop_path || '', 300),
      vote_average: clampNum(entry.vote_average, 0, 10, 0),
      release_date: clampString(entry.release_date || '', 30),
      lastSeason: Math.floor(clampNum(entry.lastSeason, 1, 200, 1)),
      lastEpisode: Math.floor(clampNum(entry.lastEpisode, 1, 5000, 1)),
      positionSeconds: pos,
      durationSeconds: dur,
      progressPercent: pct,
      serverId: clampString(entry.serverId || '', 64),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteWatchHistoryItem(uid: string, mediaType: MediaType, id: number): Promise<void> {
  const firestore = requireDb();
  const itemKey = mediaItemKey(mediaType, id);
  const path = `users/${uid}/history/${itemKey}`;
  try {
    await deleteDoc(doc(firestore, 'users', uid, 'history', itemKey));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ============================================================
// Public Profiles Search & Friend Requests
// ============================================================

export async function searchPublicProfiles(searchTerm = ''): Promise<PublicProfile[]> {
  const firestore = requireDb();
  const clean = normalizeUsername(searchTerm).toLowerCase();

  try {
    const baseQuery = query(
      collection(firestore, 'publicProfiles'),
      orderBy('usernameLower'),
      limit(20)
    );
    const baseSnap = await getDocs(baseQuery);
    const baseProfiles = baseSnap.docs.map((d) => d.data() as PublicProfile);

    if (!clean) {
      return baseProfiles;
    }

    // Prefix query on usernameLower with limit(20)
    const prefixQuery = query(
      collection(firestore, 'publicProfiles'),
      orderBy('usernameLower'),
      startAt(clean),
      endAt(`${clean}\uf8ff`),
      limit(20)
    );
    const prefixSnap = await getDocs(prefixQuery);
    const byMap = new Map<string, PublicProfile>();
    prefixSnap.docs.forEach((d) => {
      const p = d.data() as PublicProfile;
      byMap.set(p.uid, p);
    });

    // Also include displayName matches from the 20 fetched profiles
    baseProfiles.forEach((p) => {
      if (
        p.usernameLower.includes(clean) ||
        p.displayName.toLowerCase().includes(clean)
      ) {
        byMap.set(p.uid, p);
      }
    });

    return Array.from(byMap.values()).slice(0, 20);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'publicProfiles');
  }
}

export function subscribeFriendRequests(
  uid: string,
  onUpdate: (items: FriendRequestDoc[]) => void
): Unsubscribe {
  const firestore = requireDb();
  const q = query(
    collection(firestore, 'friendRequests'),
    where('participants', 'array-contains', uid),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      onUpdate(snap.docs.map((d) => d.data() as FriendRequestDoc));
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'friendRequests');
    }
  );
}

export async function sendFriendRequest(
  myProfile: UserProfile,
  targetProfile: PublicProfile
): Promise<void> {
  const firestore = requireDb();
  const pairId = sortedPairId(myProfile.uid, targetProfile.uid);
  const ref = doc(firestore, 'friendRequests', pairId);

  let existing;
  try {
    existing = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `friendRequests/${pairId}`);
  }

  if (existing.exists()) {
    const data = existing.data() as FriendRequestDoc;
    if (data.status === 'rejected') {
      // Remove rejected record first so a clean new pending request can be sent
      await deleteDoc(ref);
    } else {
      return;
    }
  }

  const participants = [myProfile.uid, targetProfile.uid].sort() as [string, string];
  try {
    await setDoc(ref, {
      pairId,
      participants,
      fromUid: myProfile.uid,
      toUid: targetProfile.uid,
      fromUsername: clampString(myProfile.username, 24),
      fromDisplayName: clampString(myProfile.displayName, 50),
      fromPhotoUrl: sanitizeHttpUrl(myProfile.photoUrl),
      toUsername: clampString(targetProfile.username, 24),
      toDisplayName: clampString(targetProfile.displayName, 50),
      toPhotoUrl: sanitizeHttpUrl(targetProfile.photoUrl),
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `friendRequests/${pairId}`);
  }
}

export async function respondToFriendRequest(
  pairId: string,
  status: 'accepted' | 'rejected'
): Promise<void> {
  const firestore = requireDb();
  try {
    await updateDoc(doc(firestore, 'friendRequests', pairId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `friendRequests/${pairId}`);
  }
}

export async function removeFriendOrCancelRequest(pairId: string): Promise<void> {
  const firestore = requireDb();
  try {
    await deleteDoc(doc(firestore, 'friendRequests', pairId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `friendRequests/${pairId}`);
  }
}

// ============================================================
// Private Chat (Accepted Friends Only)
// ============================================================

export async function checkOrInitPrivateChat(
  myUid: string,
  friendUid: string
): Promise<string> {
  const firestore = requireDb();
  const chatId = sortedPairId(myUid, friendUid);

  // Verify friendship is accepted first
  let friendSnap;
  try {
    friendSnap = await getDoc(doc(firestore, 'friendRequests', chatId));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `friendRequests/${chatId}`);
  }
  if (!friendSnap.exists() || friendSnap.data()?.status !== 'accepted') {
    throw new Error('Solo puedes chatear con amigos que hayan aceptado tu solicitud.');
  }

  // Check if chat exists (safe thanks to resource == null rule)
  const chatRef = doc(firestore, 'chats', chatId);
  let chatSnap;
  try {
    chatSnap = await getDoc(chatRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `chats/${chatId}`);
  }

  if (!chatSnap.exists()) {
    const participants = [myUid, friendUid].sort() as [string, string];
    try {
      await setDoc(chatRef, {
        chatId,
        participants,
        lastMessageText: '',
        lastMessageAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `chats/${chatId}`);
    }
  }

  return chatId;
}

export function subscribePrivateChatMessages(
  chatId: string,
  myUid: string,
  onUpdate: (messages: PrivateChatMessage[]) => void
): Unsubscribe {
  const firestore = requireDb();
  const q = query(
    collection(firestore, 'chats', chatId, 'messages'),
    where('participants', 'array-contains', myUid),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const msgs = snap.docs.map((d) => ({
        ...(d.data() as Omit<PrivateChatMessage, 'id'>),
        id: d.id,
      }));
      msgs.sort((a, b) => {
        const ta = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
        const tb = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
        return ta - tb;
      });
      onUpdate(msgs);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, `chats/${chatId}/messages`);
    }
  );
}

export async function sendPrivateChatMessage(
  myUid: string,
  friendUid: string,
  senderName: string,
  payload: {
    type: 'text' | 'watch_invite';
    text: string;
    roomId?: string;
    movieTitle?: string;
    mediaType?: MediaType | '';
    tmdbId?: number;
    posterPath?: string;
  }
): Promise<void> {
  const firestore = requireDb();
  const chatId = sortedPairId(myUid, friendUid);
  const participants = [myUid, friendUid].sort() as [string, string];
  const chatRef = doc(firestore, 'chats', chatId);

  let chatSnap;
  try {
    chatSnap = await getDoc(chatRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `chats/${chatId}`);
  }

  const batch = writeBatch(firestore);
  const cleanText = clampString(payload.text, 1000);
  if (!cleanText) return;

  if (!chatSnap.exists()) {
    batch.set(chatRef, {
      chatId,
      participants,
      lastMessageText: clampString(cleanText, 400),
      lastMessageAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.update(chatRef, {
      lastMessageText: clampString(cleanText, 400),
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const msgRef = doc(collection(firestore, 'chats', chatId, 'messages'));
  batch.set(msgRef, {
    chatId,
    participants,
    senderUid: myUid,
    senderName: clampString(senderName || 'Usuario', 50),
    type: payload.type,
    text: cleanText,
    roomId: clampString(payload.roomId || '', 64),
    movieTitle: clampString(payload.movieTitle || '', 200),
    mediaType: payload.mediaType || '',
    tmdbId: Number(payload.tmdbId || 0),
    posterPath: clampString(payload.posterPath || '', 300),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `chats/${chatId}/messages`);
  }
}

// ============================================================
// Watch2Together Rooms
// ============================================================

export const MAX_WATCH_ROOM_PARTICIPANTS = 10;

export async function createWatchRoom(input: {
  roomId: string;
  hostUid: string;
  hostName: string;
  title: string;
  mediaType: MediaType;
  tmdbId: number;
  imdbId: string;
  posterPath: string;
  season: number;
  episode: number;
  serverGroup: 'dub' | 'sub' | 'direct';
  serverIdx: number;
  serverLabel: string;
  serverUrl: string;
  subtitleUrl?: string;
  positionSeconds: number;
  durationSeconds: number;
}): Promise<void> {
  const firestore = requireDb();
  const path = `watchRooms/${input.roomId}`;
  try {
    await setDoc(doc(firestore, 'watchRooms', input.roomId), {
      roomId: input.roomId,
      hostUid: input.hostUid,
      hostName: clampString(input.hostName, 50) || 'Anfitrión',
      title: clampString(input.title, 200) || 'Sala Watch2Together',
      mediaType: input.mediaType,
      tmdbId: Math.floor(clampNum(input.tmdbId, 0, 999999999, 0)),
      imdbId: clampString(input.imdbId, 32),
      posterPath: clampString(input.posterPath, 300),
      season: Math.floor(clampNum(input.season, 1, 200, 1)),
      episode: Math.floor(clampNum(input.episode, 1, 5000, 1)),
      serverGroup: input.serverGroup,
      serverIdx: Math.floor(clampNum(input.serverIdx, 0, 50, 0)),
      serverLabel: clampString(input.serverLabel, 80) || 'HTML5 · Subtítulos Español',
      serverUrl: sanitizeHttpUrl(input.serverUrl),
      subtitleUrl: sanitizeHttpUrl(input.subtitleUrl || ''),
      isPlaying: false,
      positionSeconds: clampNum(input.positionSeconds, 0, 86400, 0),
      durationSeconds: clampNum(input.durationSeconds, 0, 86400, 0),
      playbackUpdatedAtMs: Date.now(),
      syncSeq: 1,
      lastUpdatedByUid: input.hostUid,
      lastUpdatedByName: clampString(input.hostName, 50) || 'Anfitrión',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function getWatchRoom(roomId: string): Promise<WatchRoomDoc | null> {
  const firestore = requireDb();
  try {
    const snap = await getDoc(doc(firestore, 'watchRooms', roomId));
    return snap.exists() ? (snap.data() as WatchRoomDoc) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `watchRooms/${roomId}`);
  }
}

export function subscribeWatchRoom(
  roomId: string,
  onUpdate: (room: WatchRoomDoc | null) => void
): Unsubscribe {
  const firestore = requireDb();
  return onSnapshot(
    doc(firestore, 'watchRooms', roomId),
    (snap) => {
      onUpdate(snap.exists() ? (snap.data() as WatchRoomDoc) : null);
    },
    (err) => {
      handleFirestoreError(err, OperationType.GET, `watchRooms/${roomId}`);
    }
  );
}

export async function updateWatchRoomState(
  roomId: string,
  uid: string,
  userName: string,
  patch: Partial<
    Pick<
      WatchRoomDoc,
      | 'title'
      | 'mediaType'
      | 'tmdbId'
      | 'imdbId'
      | 'posterPath'
      | 'season'
      | 'episode'
      | 'serverGroup'
      | 'serverIdx'
      | 'serverLabel'
      | 'serverUrl'
      | 'subtitleUrl'
      | 'isPlaying'
      | 'positionSeconds'
      | 'durationSeconds'
      | 'playbackUpdatedAtMs'
      | 'syncSeq'
    >
  >
): Promise<void> {
  const firestore = requireDb();
  const safePatch: Record<string, unknown> = {
    lastUpdatedByUid: uid,
    lastUpdatedByName: clampString(userName, 50) || 'Usuario',
    updatedAt: serverTimestamp(),
  };

  if (patch.title !== undefined) safePatch.title = clampString(patch.title, 200) || 'Sala Watch2Together';
  if (patch.mediaType !== undefined) safePatch.mediaType = patch.mediaType;
  if (patch.tmdbId !== undefined) safePatch.tmdbId = Math.floor(clampNum(patch.tmdbId, 0, 999999999, 0));
  if (patch.imdbId !== undefined) safePatch.imdbId = clampString(patch.imdbId, 32);
  if (patch.posterPath !== undefined) safePatch.posterPath = clampString(patch.posterPath, 300);
  if (patch.season !== undefined) safePatch.season = Math.floor(clampNum(patch.season, 1, 200, 1));
  if (patch.episode !== undefined) safePatch.episode = Math.floor(clampNum(patch.episode, 1, 5000, 1));
  if (patch.serverGroup !== undefined) safePatch.serverGroup = patch.serverGroup;
  if (patch.serverIdx !== undefined) safePatch.serverIdx = Math.floor(clampNum(patch.serverIdx, 0, 50, 0));
  if (patch.serverLabel !== undefined) safePatch.serverLabel = clampString(patch.serverLabel, 80) || 'HTML5';
  if (patch.serverUrl !== undefined) safePatch.serverUrl = sanitizeHttpUrl(patch.serverUrl);
  if (patch.subtitleUrl !== undefined) safePatch.subtitleUrl = sanitizeHttpUrl(patch.subtitleUrl);
  if (patch.isPlaying !== undefined) safePatch.isPlaying = Boolean(patch.isPlaying);
  if (patch.positionSeconds !== undefined) {
    safePatch.positionSeconds = clampNum(patch.positionSeconds, 0, 86400, 0);
  }
  if (patch.durationSeconds !== undefined) {
    safePatch.durationSeconds = clampNum(patch.durationSeconds, 0, 86400, 0);
  }
  if (patch.playbackUpdatedAtMs !== undefined) {
    safePatch.playbackUpdatedAtMs = clampNum(patch.playbackUpdatedAtMs, 0, Number.MAX_SAFE_INTEGER, Date.now());
  }
  if (patch.syncSeq !== undefined) {
    safePatch.syncSeq = Math.floor(clampNum(patch.syncSeq, 0, 1000000000, 1));
  }

  try {
    await updateDoc(doc(firestore, 'watchRooms', roomId), safePatch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `watchRooms/${roomId}`);
  }
}

export async function upsertWatchParticipant(
  roomId: string,
  participant: {
    uid: string;
    username: string;
    displayName: string;
    photoUrl: string;
    peerId: string;
    micActive: boolean;
  }
): Promise<void> {
  const firestore = requireDb();
  const ref = doc(firestore, 'watchRooms', roomId, 'participants', participant.uid);
  const path = `watchRooms/${roomId}/participants/${participant.uid}`;

  let snap;
  try {
    snap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  if (!snap.exists()) {
    // Enforce max 10 active participants in Watch2Together
    try {
      const partSnap = await getDocs(
        query(
          collection(firestore, 'watchRooms', roomId, 'participants'),
          where('roomId', '==', roomId),
          limit(20)
        )
      );
      const nowMs = Date.now();
      const activeOthers = partSnap.docs.filter((d) => {
        if (d.id === participant.uid) return false;
        const data = d.data() as WatchRoomParticipant;
        const seenMs = (data.lastSeenAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
        return seenMs === 0 || nowMs - seenMs < 180000;
      });
      if (activeOthers.length >= MAX_WATCH_ROOM_PARTICIPANTS) {
        throw new Error('room-full');
      }
    } catch (err) {
      if (err instanceof Error && err.message === 'room-full') throw err;
      // Ignore query errors here and allow setDoc rules to guard
    }
  }

  try {
    if (!snap.exists()) {
      await setDoc(ref, {
        roomId,
        uid: participant.uid,
        username: clampString(participant.username, 24),
        displayName: clampString(participant.displayName, 50) || 'Usuario',
        photoUrl: sanitizeHttpUrl(participant.photoUrl),
        peerId: clampString(participant.peerId, 128),
        micActive: Boolean(participant.micActive),
        joinedAt: serverTimestamp(),
        lastSeenAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        username: clampString(participant.username, 24),
        displayName: clampString(participant.displayName, 50) || 'Usuario',
        photoUrl: sanitizeHttpUrl(participant.photoUrl),
        peerId: clampString(participant.peerId, 128),
        micActive: Boolean(participant.micActive),
        lastSeenAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function leaveWatchParticipant(roomId: string, uid: string): Promise<void> {
  if (!db) return;
  try {
    await deleteDoc(doc(db, 'watchRooms', roomId, 'participants', uid));
  } catch {
    // Ignore cleanup errors on unload
  }
}

export function subscribeWatchParticipants(
  roomId: string,
  onUpdate: (participants: WatchRoomParticipant[]) => void
): Unsubscribe {
  const firestore = requireDb();
  const q = query(
    collection(firestore, 'watchRooms', roomId, 'participants'),
    where('roomId', '==', roomId),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => {
      onUpdate(snap.docs.map((d) => d.data() as WatchRoomParticipant));
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, `watchRooms/${roomId}/participants`);
    }
  );
}

export async function sendWatchRoomMessage(
  roomId: string,
  msg: {
    senderUid: string;
    senderName: string;
    senderPhoto: string;
    text: string;
  }
): Promise<void> {
  const firestore = requireDb();
  const cleanText = clampString(msg.text, 1000);
  if (!cleanText) return;
  const ref = doc(collection(firestore, 'watchRooms', roomId, 'messages'));
  try {
    await setDoc(ref, {
      roomId,
      senderUid: msg.senderUid,
      senderName: clampString(msg.senderName, 50) || 'Usuario',
      senderPhoto: sanitizeHttpUrl(msg.senderPhoto),
      text: cleanText,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `watchRooms/${roomId}/messages`);
  }
}

export function subscribeWatchRoomMessages(
  roomId: string,
  onUpdate: (messages: WatchRoomMessage[]) => void
): Unsubscribe {
  const firestore = requireDb();
  const q = query(
    collection(firestore, 'watchRooms', roomId, 'messages'),
    where('roomId', '==', roomId),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const msgs = snap.docs.map((d) => ({
        ...(d.data() as Omit<WatchRoomMessage, 'id'>),
        id: d.id,
      }));
      msgs.sort((a, b) => {
        const ta = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
        const tb = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
        return ta - tb;
      });
      onUpdate(msgs);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, `watchRooms/${roomId}/messages`);
    }
  );
}
