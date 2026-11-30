import { useState } from 'react';
import type { User } from 'firebase/auth';
import { sendEmailVerification } from 'firebase/auth';
import { refreshVerifiedToken } from '../firebase/firebaseClient';
import { translateFirebaseError } from '../utils/security';

interface EmailVerificationBannerProps {
  user: User;
  onVerified: () => Promise<void> | void;
  onNotify: (msg: string, tone?: 'default' | 'warning' | 'success') => void;
}

export function EmailVerificationBanner({
  user,
  onVerified,
  onNotify,
}: EmailVerificationBannerProps) {
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);

  if (user.emailVerified) return null;

  const handleResend = async () => {
    setSending(true);
    try {
      await sendEmailVerification(user);
      onNotify('Correo de verificación reenviado. Revisa tu bandeja de entrada o spam.', 'success');
    } catch (err) {
      onNotify(translateFirebaseError(err), 'warning');
    } finally {
      setSending(false);
    }
  };

  const handleCheckVerified = async () => {
    setChecking(true);
    try {
      const verified = await refreshVerifiedToken(user);
      if (verified) {
        onNotify('¡Correo verificado correctamente! Sincronizando tu cuenta...', 'success');
        await onVerified();
      } else {
        onNotify('Tu correo aún aparece pendiente de verificación. Abre el enlace en tu email y vuelve a pulsar.', 'warning');
      }
    } catch (err) {
      onNotify(translateFirebaseError(err), 'warning');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      role="alert"
      className="sticky top-16 z-30 mx-4 sm:mx-6 lg:mx-10 mt-2 rounded-xl bg-amber-950/90 border border-amber-400/35 backdrop-blur-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xl"
    >
      <div className="space-y-0.5 min-w-0">
        <p className="text-sm font-semibold text-amber-100">
          Verifica tu correo electrónico ({user.email})
        </p>
        <p className="text-xs text-amber-200/85">
          Para proteger tu cuenta, debes verificar tu correo antes de guardar favoritos, historial, amigos, chat o salas Watch2Together.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <button
          type="button"
          disabled={sending}
          onClick={handleResend}
          className="px-3.5 py-2 rounded-lg bg-zinc-900/90 hover:bg-zinc-800 border border-amber-300/30 text-amber-100 text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
        >
          {sending ? 'Enviando...' : 'Reenviar correo'}
        </button>
        <button
          type="button"
          disabled={checking}
          onClick={handleCheckVerified}
          className="px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-xs font-bold transition-colors disabled:opacity-50 whitespace-nowrap"
        >
          {checking ? 'Comprobando...' : 'Ya verifiqué mi correo'}
        </button>
      </div>
    </div>
  );
}
