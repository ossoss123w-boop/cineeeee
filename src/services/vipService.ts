import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase/firebaseClient';
import type { VipCodeDoc, VipDurationDays, VipMembershipDoc, VipPlan } from '../types/app';

export const OWNER_EMAIL = 'ossoss123w@gmail.com';
export const VIP_CODE_REGEX = /^MONTA-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DAY_MS = 86_400_000;

function requireDb() {
  if (!db) {
    throw new Error('firebase-not-configured');
  }
  return db;
}

export function isOwnerAccount(user: User | null | undefined): boolean {
  if (!user || !user.emailVerified) return false;
  return (user.email || '').trim().toLowerCase() === OWNER_EMAIL;
}

export function normalizeVipCode(raw: string): string {
  const upper = raw.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (VIP_CODE_REGEX.test(upper)) return upper;
  const compact = upper.replace(/-/g, '').replace(/^MONTA/, '');
  if (compact.length === 8) {
    return `MONTA-${compact.slice(0, 4)}-${compact.slice(4, 8)}`;
  }
  return upper;
}

export function isValidVipCodeFormat(raw: string): boolean {
  return VIP_CODE_REGEX.test(normalizeVipCode(raw));
}

export function generateVipCodeString(): string {
  const bytes = new Uint32Array(8);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 1_000_000);
    }
  }
  const chunk = (start: number) =>
    Array.from({ length: 4 }, (_, idx) => CODE_ALPHABET[bytes[start + idx] % CODE_ALPHABET.length]).join('');
  return `MONTA-${chunk(0)}-${chunk(4)}`;
}

export function isMembershipActive(membership: VipMembershipDoc | null | undefined): boolean {
  if (!membership) return false;
  if (membership.isPermanent || membership.durationDays === 0) return true;
  return Number(membership.expiresAtMs || 0) > Date.now();
}

export function formatVipDurationLabel(days: VipDurationDays | number): string {
  if (days === 0) return 'Permanente';
  if (days === 365) return '1 año';
  return '30 días';
}

export function formatVipPlanLabel(plan: VipPlan): string {
  return plan === 'mega' ? 'Mega Fan VIP' : 'Plan Fan';
}

export function formatVipExpiry(membership: VipMembershipDoc): string {
  if (membership.isPermanent || membership.durationDays === 0) return 'Acceso permanente';
  const exp = Number(membership.expiresAtMs || 0);
  if (!exp) return 'Sin fecha';
  try {
    return new Intl.DateTimeFormat('es-ES', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(new Date(exp));
  } catch {
    return new Date(exp).toLocaleDateString('es-ES');
  }
}

export function subscribeVipMembership(
  uid: string,
  onChange: (membership: VipMembershipDoc | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const firestore = requireDb();
  const ref = doc(firestore, 'vipMemberships', uid);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onChange(null);
        return;
      }
      onChange(snap.data() as VipMembershipDoc);
    },
    (err) => {
      if (onError) onError(err);
      else console.error('VIP membership listener error:', err);
      onChange(null);
    }
  );
}

export function subscribeVipCodes(
  onChange: (codes: VipCodeDoc[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const firestore = requireDb();
  const q = query(
    collection(firestore, 'vipCodes'),
    orderBy('createdAt', 'desc'),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      onChange(snap.docs.map((d) => d.data() as VipCodeDoc));
    },
    (err) => {
      if (onError) onError(err);
      else console.error('VIP codes listener error:', err);
    }
  );
}

export async function createVipCode(
  ownerUser: User,
  opts: {
    plan: VipPlan;
    durationDays: VipDurationDays;
    note: string;
    maxUses: number;
  }
): Promise<VipCodeDoc> {
  if (!isOwnerAccount(ownerUser)) {
    throw new Error('Solo el propietario autorizado puede generar códigos VIP.');
  }
  const firestore = requireDb();
  const code = generateVipCodeString();
  const safeMaxUses = Math.max(1, Math.min(500, Math.floor(Number(opts.maxUses) || 1)));
  const safeNote = (opts.note || '').trim().slice(0, 80);
  const durationDays: VipDurationDays =
    opts.durationDays === 30 || opts.durationDays === 365 ? opts.durationDays : 0;
  const plan: VipPlan = opts.plan === 'mega' ? 'mega' : 'fan';

  const payload = {
    code,
    plan,
    durationDays,
    note: safeNote,
    maxUses: safeMaxUses,
    usedCount: 0,
    active: true,
    createdByUid: ownerUser.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(firestore, 'vipCodes', code), payload);
    return {
      ...payload,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `vipCodes/${code}`);
  }
}

export async function setVipCodeActive(
  ownerUser: User,
  code: string,
  active: boolean
): Promise<void> {
  if (!isOwnerAccount(ownerUser)) {
    throw new Error('Solo el propietario autorizado puede modificar códigos VIP.');
  }
  const firestore = requireDb();
  const cleanCode = normalizeVipCode(code);
  try {
    await updateDoc(doc(firestore, 'vipCodes', cleanCode), {
      active: Boolean(active),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `vipCodes/${cleanCode}`);
  }
}

export async function redeemVipCode(
  user: User,
  rawCode: string
): Promise<VipMembershipDoc> {
  if (!user.emailVerified) {
    throw new Error('Debes verificar tu correo electrónico antes de canjear un código VIP.');
  }
  const code = normalizeVipCode(rawCode);
  if (!isValidVipCodeFormat(code)) {
    throw new Error('Formato inválido. Usa el formato MONTA-XXXX-XXXX.');
  }

  const firestore = requireDb();
  const codeRef = doc(firestore, 'vipCodes', code);
  const redemptionId = `${code}__${user.uid}`;
  const redemptionRef = doc(firestore, 'vipRedemptions', redemptionId);
  const membershipRef = doc(firestore, 'vipMemberships', user.uid);

  try {
    const result = await runTransaction(firestore, async (tx) => {
      const existingRedemption = await tx.get(redemptionRef);
      if (existingRedemption.exists()) {
        throw new Error('vip-already-redeemed');
      }

      const codeSnap = await tx.get(codeRef);
      if (!codeSnap.exists()) {
        throw new Error('vip-code-not-found');
      }
      const codeData = codeSnap.data() as VipCodeDoc;
      if (!codeData.active) {
        throw new Error('vip-code-disabled');
      }
      if (codeData.usedCount >= codeData.maxUses) {
        throw new Error('vip-code-exhausted');
      }

      const existingMembership = await tx.get(membershipRef);
      const durationDays: VipDurationDays =
        codeData.durationDays === 30 || codeData.durationDays === 365 ? codeData.durationDays : 0;
      const isPermanent = durationDays === 0;
      const expiresAtMs = isPermanent ? 0 : Date.now() + durationDays * DAY_MS;

      tx.update(codeRef, {
        usedCount: codeData.usedCount + 1,
        updatedAt: serverTimestamp(),
      });

      tx.set(redemptionRef, {
        code,
        uid: user.uid,
        plan: codeData.plan,
        durationDays,
        redeemedAt: serverTimestamp(),
      });

      const membershipPayload = {
        uid: user.uid,
        plan: codeData.plan,
        codeUsed: code,
        durationDays,
        isPermanent,
        expiresAtMs,
        activatedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (existingMembership.exists()) {
        tx.update(membershipRef, {
          plan: membershipPayload.plan,
          codeUsed: membershipPayload.codeUsed,
          durationDays: membershipPayload.durationDays,
          isPermanent: membershipPayload.isPermanent,
          expiresAtMs: membershipPayload.expiresAtMs,
          activatedAt: membershipPayload.activatedAt,
          updatedAt: membershipPayload.updatedAt,
        });
      } else {
        tx.set(membershipRef, membershipPayload);
      }

      return {
        ...membershipPayload,
        activatedAt: new Date(),
        updatedAt: new Date(),
      } as VipMembershipDoc;
    });

    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    if (msg.includes('vip-already-redeemed')) {
      throw new Error('Ya canjeaste este código en tu cuenta.');
    }
    if (msg.includes('vip-code-not-found')) {
      throw new Error('Código no encontrado. Verifica que esté bien escrito.');
    }
    if (msg.includes('vip-code-disabled')) {
      throw new Error('Este código fue desactivado por el administrador.');
    }
    if (msg.includes('vip-code-exhausted')) {
      throw new Error('Este código ya alcanzó su límite máximo de usos.');
    }
    if (msg.toLowerCase().includes('permission-denied') || msg.toLowerCase().includes('insufficient permissions')) {
      throw new Error('Código inválido, desactivado o ya no disponible para canje.');
    }
    throw err;
  }
}
