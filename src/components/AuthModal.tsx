import { useRef, useState, type FormEvent } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { Keyboard, X } from 'lucide-react';
import { useTvNavigation } from '../context/TvNavigationContext';
import {
  auth,
  googleProvider,
  refreshVerifiedToken,
} from '../firebase/firebaseClient';
import { isValidUsername, normalizeUsername, translateFirebaseError } from '../utils/security';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthSuccess: (preferredUsername?: string) => Promise<void>;
  onNotify: (msg: string, tone?: 'default' | 'warning' | 'success') => void;
}

export function AuthModal({ isOpen, onClose, onAuthSuccess, onNotify }: AuthModalProps) {
  const { openVirtualKeyboardForElement } = useTvNavigation();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const usernameRef = useRef<HTMLInputElement | null>(null);
  const emailRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const handleGoogleSignIn = async () => {
    if (!auth || !googleProvider) {
      setErrorMsg('El servicio de cuentas no está disponible en este momento.');
      return;
    }
    setErrorMsg('');
    setLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      await refreshVerifiedToken(cred.user);
      await onAuthSuccess();
      onNotify('Sesión iniciada con Google.', 'success');
      onClose();
    } catch (err) {
      setErrorMsg(translateFirebaseError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!auth) {
      setErrorMsg('El servicio de cuentas no está disponible en este momento.');
      return;
    }
    setErrorMsg('');

    const cleanEmail = email.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setErrorMsg('Introduce un correo electrónico válido.');
      return;
    }
    if (password.length < 6) {
      setErrorMsg('La contraseña debe tener al menos 6 caracteres.');
      return;
    }

    if (mode === 'register') {
      const cleanUser = normalizeUsername(username);
      if (!isValidUsername(cleanUser)) {
        setErrorMsg('El nombre de usuario (@único) debe tener 3-24 caracteres válidos (letras, números, ".", "_" o "-").');
        return;
      }

      setLoading(true);
      try {
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        await updateProfile(cred.user, { displayName: cleanUser });
        await sendEmailVerification(cred.user);
        await refreshVerifiedToken(cred.user);
        await onAuthSuccess(cleanUser);
        onNotify('Cuenta creada. Te enviamos un correo para verificar tu dirección.', 'success');
        onClose();
      } catch (err) {
        setErrorMsg(translateFirebaseError(err));
      } finally {
        setLoading(false);
      }
    } else {
      setLoading(true);
      try {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
        const verified = await refreshVerifiedToken(cred.user);
        await onAuthSuccess();
        if (verified) {
          onNotify('Sesión iniciada correctamente.', 'success');
        } else {
          onNotify('Sesión iniciada. Verifica tu correo desde el aviso superior para activar todas las funciones.', 'warning');
        }
        onClose();
      } catch (err) {
        setErrorMsg(translateFirebaseError(err));
      } finally {
        setLoading(false);
      }
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-xl flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#141418] border border-white/10 p-6 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <div>
            <h2 id="auth-modal-title" className="text-xl font-bold text-white">
              {mode === 'login' ? 'Iniciar sesión en BY_MONTA' : 'Crear cuenta nueva'}
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Sincroniza favoritos, historial exacto, amigos y Watch2Together.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar acceso"
            className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 p-1 rounded-xl bg-zinc-900 border border-white/10">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setErrorMsg('');
            }}
            className={`py-2 rounded-lg text-xs font-semibold transition-colors ${
              mode === 'login' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Iniciar sesión
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setErrorMsg('');
            }}
            className={`py-2 rounded-lg text-xs font-semibold transition-colors ${
              mode === 'register' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Crear cuenta
          </button>
        </div>

        <button
          type="button"
          data-tv-default="true"
          disabled={loading}
          onClick={handleGoogleSignIn}
          className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-zinc-200 text-black text-sm font-semibold flex items-center justify-center gap-2.5 transition-colors disabled:opacity-50"
        >
          <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
            />
            <path
              fill="#FBBC05"
              d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
            />
          </svg>
          <span>Continuar con Google</span>
        </button>

        <div className="flex items-center gap-3">
          <span className="h-px flex-1 bg-white/10" />
          <span className="text-xs text-zinc-500">o con correo (pulsa ✕ para teclado)</span>
          <span className="h-px flex-1 bg-white/10" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'register' && (
            <div className="space-y-1">
              <label htmlFor="auth-username" className="block text-xs font-semibold text-zinc-300">
                Nombre de usuario (@único)
              </label>
              <div className="flex gap-2">
                <input
                  ref={usernameRef}
                  id="auth-username"
                  type="text"
                  required
                  maxLength={24}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="@tu_usuario"
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-white/15 text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#e50914]/60"
                />
                <button
                  type="button"
                  aria-label="Abrir teclado virtual para usuario"
                  onClick={() => usernameRef.current && openVirtualKeyboardForElement(usernameRef.current)}
                  className="px-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-200 flex items-center justify-center shrink-0"
                >
                  <Keyboard className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor="auth-email" className="block text-xs font-semibold text-zinc-300">
              Correo electrónico
            </label>
            <div className="flex gap-2">
              <input
                ref={emailRef}
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="correo@ejemplo.com"
                className="flex-1 px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-white/15 text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#e50914]/60"
              />
              <button
                type="button"
                aria-label="Abrir teclado virtual para correo"
                onClick={() => emailRef.current && openVirtualKeyboardForElement(emailRef.current)}
                className="px-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-200 flex items-center justify-center shrink-0"
              >
                <Keyboard className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="auth-password" className="block text-xs font-semibold text-zinc-300">
              Contraseña
            </label>
            <div className="flex gap-2">
              <input
                ref={passwordRef}
                id="auth-password"
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="flex-1 px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-white/15 text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#e50914]/60"
              />
              <button
                type="button"
                aria-label="Abrir teclado virtual para contraseña"
                onClick={() => passwordRef.current && openVirtualKeyboardForElement(passwordRef.current)}
                className="px-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-zinc-200 flex items-center justify-center shrink-0"
              >
                <Keyboard className="w-4 h-4" />
              </button>
            </div>
          </div>

          {errorMsg && (
            <p className="text-xs text-red-300 bg-red-950/50 border border-red-500/30 rounded-xl px-3 py-2">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 rounded-xl bg-[#e50914] hover:bg-red-600 text-white text-sm font-semibold transition-colors disabled:opacity-50"
          >
            {loading
              ? 'Procesando...'
              : mode === 'login'
                ? 'Entrar'
                : 'Crear cuenta y enviar verificación'}
          </button>
        </form>
      </div>
    </div>
  );
}
