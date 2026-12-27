import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import {
  Check,
  Copy,
  Crown,
  Eye,
  EyeOff,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  createVipCode,
  formatVipDurationLabel,
  formatVipExpiry,
  formatVipPlanLabel,
  isMembershipActive,
  isOwnerAccount,
  normalizeVipCode,
  redeemVipCode,
  setVipCodeActive,
  subscribeVipCodes,
} from '../services/vipService';
import type { VipCodeDoc, VipDurationDays, VipMembershipDoc, VipPlan } from '../types/app';

interface PremiumModalProps {
  isOpen: boolean;
  user: User | null;
  membership: VipMembershipDoc | null;
  ownerFreePreview: boolean;
  onToggleOwnerFreePreview: (enabled: boolean) => void;
  onClose: () => void;
  onOpenAuth: () => void;
  onNotify: (msg: string, tone?: 'default' | 'warning' | 'success') => void;
}

export function PremiumModal({
  isOpen,
  user,
  membership,
  ownerFreePreview,
  onToggleOwnerFreePreview,
  onClose,
  onOpenAuth,
  onNotify,
}: PremiumModalProps) {
  const isOwner = isOwnerAccount(user);
  const activeVip = isMembershipActive(membership);

  // Owner generator controls
  const [noteInput, setNoteInput] = useState('');
  const [planChoice, setPlanChoice] = useState<VipPlan>('fan');
  const [durationChoice, setDurationChoice] = useState<VipDurationDays>(30);
  const [maxUsesChoice, setMaxUsesChoice] = useState<number>(1);
  const [creatingCode, setCreatingCode] = useState(false);
  const [codes, setCodes] = useState<VipCodeDoc[]>([]);
  const [loadingCodes, setLoadingCodes] = useState(false);
  const [copiedCode, setCopiedCode] = useState('');
  const [togglingCode, setTogglingCode] = useState('');

  // Redeem controls
  const [redeemInput, setRedeemInput] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [redeemError, setRedeemError] = useState('');
  const redeemInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen || !isOwner) {
      setCodes([]);
      return;
    }
    setLoadingCodes(true);
    const unsub = subscribeVipCodes(
      (list) => {
        setCodes(list);
        setLoadingCodes(false);
      },
      () => {
        setLoadingCodes(false);
      }
    );
    return () => unsub();
  }, [isOpen, isOwner]);

  if (!isOpen) return null;

  const focusRedeem = () => {
    if (redeemInputRef.current) {
      redeemInputRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
      redeemInputRef.current.focus();
    }
  };

  const handleGenerateCode = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !isOwner) return;
    setCreatingCode(true);
    try {
      const created = await createVipCode(user, {
        plan: planChoice,
        durationDays: durationChoice,
        note: noteInput,
        maxUses: maxUsesChoice,
      });
      setNoteInput('');
      onNotify(
        `Código VIP generado: ${created.code} (${formatVipDurationLabel(created.durationDays)})`,
        'success'
      );
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(created.code).catch(() => {});
        setCopiedCode(created.code);
        window.setTimeout(() => setCopiedCode(''), 2200);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'No se pudo generar el código.', 'warning');
    } finally {
      setCreatingCode(false);
    }
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      onNotify(`Copiado: ${code}`, 'success');
      window.setTimeout(() => setCopiedCode(''), 2000);
    } catch {
      onNotify('Copia manualmente el código seleccionado.', 'warning');
    }
  };

  const handleToggleCodeActive = async (item: VipCodeDoc) => {
    if (!user || !isOwner) return;
    setTogglingCode(item.code);
    try {
      await setVipCodeActive(user, item.code, !item.active);
      onNotify(
        item.active ? `Código ${item.code} desactivado.` : `Código ${item.code} reactivado.`,
        item.active ? 'default' : 'success'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'No se pudo actualizar el código.',
        'warning'
      );
    } finally {
      setTogglingCode('');
    }
  };

  const handleRedeem = async (e: FormEvent) => {
    e.preventDefault();
    setRedeemError('');
    if (!user) {
      onOpenAuth();
      onNotify('Inicia sesión para canjear tu código VIP y guardarlo en tu cuenta.', 'warning');
      return;
    }
    if (!user.emailVerified) {
      setRedeemError('Verifica tu correo electrónico antes de canjear el código.');
      return;
    }
    const normalized = normalizeVipCode(redeemInput);
    if (!normalized) {
      setRedeemError('Introduce tu código de activación (ej. MONTA-XXXX-XXXX).');
      return;
    }
    setRedeeming(true);
    try {
      const updated = await redeemVipCode(user, normalized);
      setRedeemInput('');
      onNotify(
        `¡Acceso ${formatVipPlanLabel(updated.plan)} activado! (${formatVipExpiry(updated)})`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo canjear el código.';
      setRedeemError(msg);
      onNotify(msg, 'warning');
    } finally {
      setRedeeming(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Planes Premium y códigos de activación VIP"
      className="fixed inset-0 z-[85] bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
    >
      <div className="relative w-full max-w-3xl my-auto rounded-2xl bg-[#101219] border border-white/10 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-5 sm:px-6 py-4 border-b border-white/10 bg-[#141720]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Crown className="w-5 h-5 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-white truncate">
                Planes BY_MONTA Premium
              </h2>
              <p className="text-xs text-zinc-400 truncate">
                Activa tu cuenta con un código VIP para desbloquear todos los servidores y salas
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana Premium"
            className="w-9 h-9 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-white/10 flex items-center justify-center text-zinc-300 hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {/* Active Membership Banner */}
          {activeVip && membership && !ownerFreePreview && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
                <div>
                  <p className="text-xs sm:text-sm font-bold text-emerald-200">
                    {formatVipPlanLabel(membership.plan)} activo
                  </p>
                  <p className="text-[11px] text-emerald-300/80 font-mono-nums">
                    {formatVipExpiry(membership)} · Código: {membership.codeUsed}
                  </p>
                </div>
              </div>
              <span className="text-xs font-semibold text-emerald-300">
                Reproducción desbloqueada
              </span>
            </div>
          )}

          {/* OWNER-ONLY ADMIN PANEL (ossoss123w@gmail.com ONLY) */}
          {isOwner && (
            <section
              aria-label="Panel de Propietario"
              className="rounded-xl border border-emerald-500/50 bg-[#0d1613] p-4 sm:p-5 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-emerald-400">
                    Panel de Propietario
                  </h3>
                  <p className="text-xs text-zinc-300 mt-0.5">
                    Genera códigos VIP para tus usuarios o prueba la vista bloqueada.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onToggleOwnerFreePreview(!ownerFreePreview)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    ownerFreePreview
                      ? 'bg-emerald-500 text-black border-emerald-300 hover:bg-emerald-400'
                      : 'bg-zinc-900 hover:bg-zinc-800 border-white/15 text-zinc-100'
                  }`}
                >
                  {ownerFreePreview ? (
                    <>
                      <Eye className="w-3.5 h-3.5" />
                      <span>Restaurar Propietario Ilimitado</span>
                    </>
                  ) : (
                    <>
                      <EyeOff className="w-3.5 h-3.5" />
                      <span>Probar vista bloqueada</span>
                    </>
                  )}
                </button>
              </div>

              <form onSubmit={handleGenerateCode} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <input
                  type="text"
                  maxLength={80}
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Nota (ej. Para Carlos)"
                  aria-label="Nota para el código VIP"
                  className="sm:col-span-4 px-3 py-2 rounded-lg bg-[#0b0e11] border border-white/15 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-emerald-400/60"
                />
                <select
                  value={planChoice}
                  onChange={(e) => setPlanChoice(e.target.value as VipPlan)}
                  aria-label="Plan del código"
                  className="sm:col-span-2 px-2.5 py-2 rounded-lg bg-[#0b0e11] border border-white/15 text-xs text-white focus:outline-none focus:border-emerald-400/60"
                >
                  <option value="fan">Plan Fan</option>
                  <option value="mega">Mega VIP</option>
                </select>
                <select
                  value={durationChoice}
                  onChange={(e) => setDurationChoice(Number(e.target.value) as VipDurationDays)}
                  aria-label="Duración del código VIP"
                  className="sm:col-span-2 px-2.5 py-2 rounded-lg bg-[#0b0e11] border border-white/15 text-xs text-white focus:outline-none focus:border-emerald-400/60"
                >
                  <option value={30}>30 días</option>
                  <option value={365}>1 año</option>
                  <option value={0}>Permanente</option>
                </select>
                <select
                  value={maxUsesChoice}
                  onChange={(e) => setMaxUsesChoice(Number(e.target.value))}
                  aria-label="Límite de usos"
                  className="sm:col-span-4 px-2.5 py-2 rounded-lg bg-[#0b0e11] border border-white/15 text-xs text-white focus:outline-none focus:border-emerald-400/60"
                >
                  <option value={1}>1 uso (1 cuenta)</option>
                  <option value={3}>3 usos (3 cuentas)</option>
                  <option value={5}>5 usos (5 cuentas)</option>
                  <option value={10}>10 usos (10 cuentas)</option>
                  <option value={25}>25 usos (25 cuentas)</option>
                  <option value={100}>100 usos</option>
                </select>
                <button
                  type="submit"
                  disabled={creatingCode}
                  className="sm:col-span-12 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-xs font-extrabold tracking-wide transition-colors disabled:opacity-60"
                >
                  {creatingCode ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Crown className="w-4 h-4" />
                  )}
                  <span>GENERAR CÓDIGO VIP</span>
                </button>
              </form>

              <div className="space-y-2 max-h-60 overflow-y-auto pr-0.5">
                {loadingCodes ? (
                  <div className="flex items-center justify-center py-6 text-xs text-zinc-400 gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Cargando códigos generados...</span>
                  </div>
                ) : codes.length === 0 ? (
                  <p className="text-center text-xs text-zinc-400 py-5">
                    Todavía no has generado ningún código VIP. Crea el primero arriba.
                  </p>
                ) : (
                  codes.map((item) => {
                    const exhausted = item.usedCount >= item.maxUses;
                    return (
                      <div
                        key={item.code}
                        className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 rounded-lg border bg-[#0b100e] ${
                          !item.active || exhausted ? 'border-white/10 opacity-75' : 'border-emerald-500/25'
                        }`}
                      >
                        <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className="font-mono-nums font-bold text-amber-400 tracking-wide">
                            {item.code}
                          </span>
                          <span className="text-zinc-500">·</span>
                          <span className="text-zinc-200 font-medium">
                            {formatVipPlanLabel(item.plan)}
                          </span>
                          <span className="text-zinc-500">·</span>
                          <span className="text-emerald-300 font-medium">
                            {formatVipDurationLabel(item.durationDays)}
                          </span>
                          <span className="text-zinc-500">·</span>
                          <span className="font-mono-nums text-zinc-300">
                            Usos: {item.usedCount}/{item.maxUses}
                          </span>
                          {item.note && (
                            <>
                              <span className="text-zinc-500">·</span>
                              <span className="text-zinc-400 truncate max-w-[160px]">
                                {item.note}
                              </span>
                            </>
                          )}
                          {!item.active && (
                            <span className="text-red-300 font-semibold">· Desactivado</span>
                          )}
                          {item.active && exhausted && (
                            <span className="text-amber-300 font-semibold">· Agotado</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleCopyCode(item.code)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-xs font-semibold text-zinc-100"
                          >
                            {copiedCode === item.code ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                                <span>Copiado</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copiar</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={togglingCode === item.code}
                            onClick={() => void handleToggleCodeActive(item)}
                            className={`px-2.5 py-1 rounded-md border text-xs font-semibold transition-colors disabled:opacity-50 ${
                              item.active
                                ? 'bg-zinc-900 hover:bg-red-950/70 border-white/15 hover:border-red-400/40 text-zinc-200 hover:text-red-200'
                                : 'bg-emerald-950/70 hover:bg-emerald-900/70 border-emerald-500/35 text-emerald-200'
                            }`}
                          >
                            {item.active ? 'Desactivar' : 'Reactivar'}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          )}

          {/* Plan Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-white/10 bg-[#141720] p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <span className="text-[11px] font-bold tracking-wider text-orange-400 uppercase">
                  POPULAR
                </span>
                <div>
                  <h3 className="text-lg font-bold text-white">Plan Fan</h3>
                  <div className="flex items-baseline gap-1 mt-1 font-mono-nums">
                    <span className="text-3xl font-extrabold text-white">4,99 €</span>
                    <span className="text-xs text-zinc-400">/ mes</span>
                  </div>
                </div>
                <ul className="space-y-2 text-xs text-zinc-300 pt-1">
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span>Acceso total a servidores ES, AR y 1080p/4K HD</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span>Películas y series ilimitadas sin esperas ni anuncios</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span>Membresía vinculada en tu cuenta Firebase</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span>Favoritos y continuar viendo sincronizados</span>
                  </li>
                </ul>
              </div>
              <button
                type="button"
                onClick={focusRedeem}
                className="w-full py-2.5 px-4 rounded-lg bg-[#f97316] hover:bg-[#ea580c] text-black text-xs font-extrabold tracking-wide transition-colors"
              >
                ACTIVAR CON CÓDIGO
              </button>
            </div>

            <div className="rounded-xl border border-amber-400/50 bg-[#171510] p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <span className="text-[11px] font-bold tracking-wider text-amber-400 uppercase">
                  MEJOR VALOR
                </span>
                <div>
                  <h3 className="text-lg font-bold text-white">Mega Fan VIP</h3>
                  <div className="flex items-baseline gap-1 mt-1 font-mono-nums">
                    <span className="text-3xl font-extrabold text-white">6,99 €</span>
                    <span className="text-xs text-zinc-400">/ mes</span>
                  </div>
                </div>
                <ul className="space-y-2 text-xs text-zinc-300 pt-1">
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span>Todo lo incluido en Plan Fan sin restricciones</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span>Salas Watch2Together ilimitadas con amigos</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span>Sincronización en todos tus dispositivos</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span>Soporte completo Smart TV y mando PS4</span>
                  </li>
                </ul>
              </div>
              <button
                type="button"
                onClick={focusRedeem}
                className="w-full py-2.5 px-4 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-xs font-extrabold tracking-wide transition-colors"
              >
                ACTIVAR CON CÓDIGO
              </button>
            </div>
          </div>

          {/* Redeem Code Section */}
          <section className="rounded-xl border border-amber-400/45 bg-[#121319] p-4 sm:p-5 space-y-3">
            <div>
              <h3 className="text-sm font-bold text-amber-400">
                ¿Tienes un código de propietario o pase VIP?
              </h3>
              <p className="text-xs text-zinc-300 mt-1">
                Introduce tu código para desbloquear todos los servidores (ES, AR y 1080p/4K HD).
                Debes iniciar sesión para que el VIP quede guardado en tu cuenta Firebase.
              </p>
            </div>

            <form onSubmit={handleRedeem} className="flex flex-col sm:flex-row gap-2.5">
              <input
                ref={redeemInputRef}
                type="text"
                maxLength={24}
                value={redeemInput}
                onChange={(e) => {
                  setRedeemInput(e.target.value.toUpperCase());
                  if (redeemError) setRedeemError('');
                }}
                placeholder="Ej. MONTA-XXXX-XXXX"
                aria-label="Código de activación VIP"
                className="flex-1 min-w-0 px-3.5 py-2.5 rounded-lg bg-[#0a0c10] border border-white/15 text-xs sm:text-sm font-mono-nums text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400/60"
              />
              {user ? (
                <button
                  type="submit"
                  disabled={redeeming}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-xs font-extrabold tracking-wide transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  {redeeming && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>CANJEAR CÓDIGO</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-xs font-extrabold tracking-wide transition-colors whitespace-nowrap shrink-0"
                >
                  <span>INICIAR SESIÓN PARA CANJEAR</span>
                </button>
              )}
            </form>

            {redeemError && (
              <p className="text-xs text-red-300 font-medium">{redeemError}</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
