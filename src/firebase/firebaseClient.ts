import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  type Firestore,
} from 'firebase/firestore';
import appletConfig from '../../firebase-applet-config.json';
import rawConfig from './firebase-config.json';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

interface EnvLike {
  VITE_FIREBASE_API_KEY?: string;
  VITE_FIREBASE_AUTH_DOMAIN?: string;
  VITE_FIREBASE_PROJECT_ID?: string;
  VITE_FIREBASE_STORAGE_BUCKET?: string;
  VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
  VITE_FIREBASE_APP_ID?: string;
  VITE_FIREBASE_DATABASE_ID?: string;
}

const env = ((import.meta as unknown as { env?: EnvLike }).env || {}) as EnvLike;

function cleanProjectId(val: string | undefined): string {
  if (!val || val.includes('remixed-project-id')) return '';
  return val;
}

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || rawConfig.apiKey || appletConfig.apiKey || '',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || rawConfig.authDomain || appletConfig.authDomain || '',
  projectId:
    cleanProjectId(env.VITE_FIREBASE_PROJECT_ID) ||
    cleanProjectId(rawConfig.projectId) ||
    cleanProjectId(appletConfig.projectId) ||
    '',
  storageBucket:
    env.VITE_FIREBASE_STORAGE_BUCKET || rawConfig.storageBucket || appletConfig.storageBucket || '',
  messagingSenderId:
    env.VITE_FIREBASE_MESSAGING_SENDER_ID ||
    rawConfig.messagingSenderId ||
    appletConfig.messagingSenderId ||
    '',
  appId: env.VITE_FIREBASE_APP_ID || rawConfig.appId || appletConfig.appId || '',
  firestoreDatabaseId:
    env.VITE_FIREBASE_DATABASE_ID ||
    (rawConfig.firestoreDatabaseId && rawConfig.firestoreDatabaseId !== '(default)'
      ? rawConfig.firestoreDatabaseId
      : '') ||
    appletConfig.firestoreDatabaseId ||
    '(default)',
};

export function isFirebaseConfigured(): boolean {
  return Boolean(
    firebaseConfig.apiKey &&
      firebaseConfig.authDomain &&
      firebaseConfig.projectId &&
      firebaseConfig.appId
  );
}

let app: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;
let googleProviderInstance: GoogleAuthProvider | null = null;

if (isFirebaseConfigured()) {
  app = initializeApp({
    apiKey: firebaseConfig.apiKey,
    authDomain: firebaseConfig.authDomain,
    projectId: firebaseConfig.projectId,
    storageBucket: firebaseConfig.storageBucket,
    messagingSenderId: firebaseConfig.messagingSenderId,
    appId: firebaseConfig.appId,
  });
  authInstance = getAuth(app);
  dbInstance = getFirestore(app, firebaseConfig.firestoreDatabaseId || '(default)');
  googleProviderInstance = new GoogleAuthProvider();
  googleProviderInstance.setCustomParameters({ prompt: 'select_account' });
}

export const auth = authInstance;
export const db = dbInstance;
export const googleProvider = googleProviderInstance;

export async function testFirestoreConnection(): Promise<boolean> {
  if (!dbInstance) return false;
  try {
    await getDocFromServer(doc(dbInstance, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firebase connection offline. Verify your Firebase configuration.');
    }
    return false;
  }
}

/**
 * Forces a fresh ID token so request.auth.token.email_verified is updated
 * immediately after login or email verification before any Firestore read/write.
 */
export async function refreshVerifiedToken(user: User | null): Promise<boolean> {
  if (!user) return false;
  try {
    await user.reload();
  } catch {
    // Ignore reload errors when offline; still force token refresh if possible
  }
  await user.getIdToken(true);
  return Boolean(authInstance?.currentUser?.emailVerified ?? user.emailVerified);
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = authInstance?.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
