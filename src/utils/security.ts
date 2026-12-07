/**
 * Strict URL sanitization: allows ONLY http: and https: protocols.
 * Explicitly blocks javascript:, data:, vbscript:, file:, blob:, etc. in links/embeds/avatars.
 */
export function sanitizeHttpUrl(rawUrl: string | null | undefined): string {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 1000) return '';

  // Reject control characters or embedded newlines
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return '';

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:') ||
    lower.startsWith('blob:')
  ) {
    return '';
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, '');
}

export function isValidUsername(raw: string): boolean {
  const clean = normalizeUsername(raw);
  return /^[a-zA-Z0-9_.-]{3,24}$/.test(clean);
}

export function sortedPairId(uidA: string, uidB: string): string {
  return [uidA, uidB].sort().join('_');
}

export function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = 'MONTA-';
  const array = new Uint32Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(array);
  } else {
    for (let i = 0; i < array.length; i++) array[i] = Math.floor(Math.random() * 100000);
  }
  for (let i = 0; i < 6; i++) {
    out += chars[array[i] % chars.length];
  }
  return out;
}

/**
 * Translates Firebase Auth & Firestore errors into friendly Spanish messages.
 * Never exposes raw JSON or internal stack traces in the UI.
 */
export function translateFirebaseError(error: unknown): string {
  const raw =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const msg = error instanceof Error ? error.message : String(error || '');
  const lower = `${raw} ${msg}`.toLowerCase();

  if (lower.includes('auth/invalid-credential') || lower.includes('auth/wrong-password') || lower.includes('auth/user-not-found')) {
    return 'Correo o contraseña incorrectos. Verifica tus datos e inténtalo de nuevo.';
  }
  if (lower.includes('auth/email-already-in-use')) {
    return 'Ese correo electrónico ya está registrado. Prueba a iniciar sesión.';
  }
  if (lower.includes('auth/weak-password')) {
    return 'La contraseña es muy débil. Usa al menos 6 caracteres.';
  }
  if (lower.includes('auth/invalid-email')) {
    return 'El formato del correo electrónico no es válido.';
  }
  if (lower.includes('auth/popup-closed-by-user') || lower.includes('auth/cancelled-popup-request')) {
    return 'Se cerró la ventana de Google antes de completar el acceso.';
  }
  if (lower.includes('auth/popup-blocked')) {
    return 'El navegador bloqueó la ventana emergente de Google. Permite ventanas emergentes e inténtalo otra vez.';
  }
  if (lower.includes('auth/operation-not-allowed')) {
    return 'El acceso con correo y contraseña aún no está activado. Usa «Continuar con Google» o actívalo en Authentication → Sign-in method.';
  }
  if (lower.includes('auth/unauthorized-domain')) {
    return 'Este dominio aún no está autorizado para iniciar sesión. Añádelo en Firebase Console → Authentication → Settings → Authorized domains.';
  }
  if (lower.includes('auth/too-many-requests')) {
    return 'Demasiados intentos seguidos. Espera unos minutos antes de volver a intentarlo.';
  }
  if (lower.includes('auth/network-request-failed')) {
    return 'Error de red al conectar con Firebase. Revisa tu conexión a internet.';
  }
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return 'No tienes permisos suficientes o tu correo aún no ha sido verificado.';
  }
  if (lower.includes('username-taken')) {
    return 'Ese nombre de usuario (@usuario) ya está ocupado. Elige otro distinto.';
  }
  if (lower.includes('room-full')) {
    return 'Esta sala Watch2Together está llena (máximo 10 personas).';
  }
  if (lower.includes('not-verified')) {
    return 'Debes verificar tu correo electrónico antes de continuar.';
  }
  if (lower.includes('firebase-not-configured')) {
    return 'El servicio de cuentas no está disponible en este momento.';
  }
  return 'Ocurrió un problema inesperado. Inténtalo de nuevo en unos segundos.';
}
