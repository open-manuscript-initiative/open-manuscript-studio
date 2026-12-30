import { create } from 'zustand';

import {
  getUserDisplayName,
  type CreateUserInput,
  type UpdateUserProfileInput,
  type User,
  type UserId,
} from '../model/user';
import {
  consumeNativeOrcidHandoffFromLocation,
  consumeNativeOrcidHandoffFromUrl,
  getCurrentAccount,
  getStudioApiBaseUrl,
  loginAccount,
  loginWithPasskeyAccount,
  logoutAccount,
  registerAccount,
  updateCurrentAccount,
} from '../services/authApi';
import {
  consumeInstitutionAdminLoginPending,
  getInstitutionAdminContext,
  loginInstitutionAdminAccount,
} from '../services/institutionAdminApi';

export interface AuthSession {
  userId: UserId;
  createdAt: string;
  lastActivityAt: string;
}

export interface RegisterInput extends CreateUserInput {
  password: string;
  invitationToken?: string;
}

export interface LoginInput {
  email: string;
  password: string;
  institutionAdmin?: boolean;
}

export type LogoutPhase = 'saving' | 'unsaved' | 'lock-failed' | 'pending' | 'unconfirmed';

export interface AuthState {
  users: User[];
  credentials: never[];
  session: AuthSession | null;
  isLoading: boolean;
  isInitialized: boolean;
  error: string | null;
  initializeSession: () => Promise<void>;
  completeNativeOrcidHandoff: (url: string) => Promise<void>;
  register: (input: RegisterInput) => Promise<User>;
  login: (input: LoginInput) => Promise<User>;
  loginWithPasskey: () => Promise<User>;
  logoutPhase: LogoutPhase | null;
  logout: (choice?: 'discard') => Promise<void>;
  cancelLogout: () => void;
  updateCurrentUser: (
    input: UpdateUserProfileInput,
  ) => Promise<User>;
  touchSession: () => void;
  clearError: () => void;
  resetAuthStore: () => void;
}

const initialAuthState = {
  users: [] as User[],
  logoutPhase: null as LogoutPhase | null,
  credentials: [] as never[],
  session: null as AuthSession | null,
  isLoading: false,
  isInitialized: false,
  error: null as string | null,
};

type WorkspaceCheckpoint = () => Promise<() => void>;
let checkpoint: WorkspaceCheckpoint | undefined;
let authGeneration = 0;
const logoutKey = () => 'omi:logout-pending:' + encodeURIComponent(getStudioApiBaseUrl());

/** Register before React mounts. The marker contains no identity or token.
 * The storage event also locks windows without BroadcastChannel support. */
export function bindWorkspaceLogout(flush: WorkspaceCheckpoint): void {
  checkpoint = flush;
  const key = logoutKey();
  const reconcile = () => {
    const state = useAuthStore.getState();
    if (state.logoutPhase === 'pending') return;
    let locked: boolean;
    try { locked = localStorage.getItem(key) !== null; }
    catch {
      // No automatic session restore if the lock cannot be checked.
      if (!state.isInitialized) state.resetAuthStore();
      return;
    }
    if (locked) {
      authGeneration++;
      useAuthStore.setState({ ...initialAuthState, isInitialized: true, logoutPhase: 'unconfirmed' });
    } else if (state.logoutPhase === 'unconfirmed') {
      state.resetAuthStore();
    }
  };
  reconcile();
  window.addEventListener('storage', event => {
    if (event.key !== key && event.key !== null) return;
    // A fast 204 may already have removed the marker by the time this
    // window receives the first storage event.
    if (event.newValue && useAuthStore.getState().logoutPhase !== 'pending') {
      useAuthStore.getState().resetAuthStore();
    }
    reconcile();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) reconcile(); });
}

// A sign-out in another window can overtake an in-flight /me, profile
// change or sign-in. Never install a late result in a new auth generation.
function currentAuthWriter(write: (patch: Partial<AuthState>) => void) {
  const started = authGeneration;
  return (patch: Partial<AuthState>) => {
    if (started === authGeneration) write(patch);
  };
}

export const useAuthStore = create<AuthState>((write, get) => ({
  ...initialAuthState,

  initializeSession: async () => {
    const set = currentAuthWriter(write);
    if (get().isInitialized || get().isLoading) {
      return;
    }

    set({ isLoading: true, error: null });

    try {
      const nativeHandoffUser = await consumeNativeOrcidHandoffFromLocation();
      const candidate = nativeHandoffUser ?? await getCurrentAccount();
      const user = candidate ? await enforcePendingInstitutionAdminLogin(candidate) : null;

      if (!user) {
        set({
          users: [],
          session: null,
          isLoading: false,
          isInitialized: true,
          error: null,
        });
        return;
      }

      setAuthenticatedUser(set, user, true);
    } catch (error) {
      set({
        users: [],
        session: null,
        isLoading: false,
        isInitialized: true,
        error: getErrorMessage(error),
      });
    }
  },

  completeNativeOrcidHandoff: async (url) => {
    if (get().logoutPhase) return;
    const set = currentAuthWriter(write);
    set({ isLoading: true, error: null });

    try {
      const candidate = await consumeNativeOrcidHandoffFromUrl(url);
      if (!candidate) {
        set({ isLoading: false, isInitialized: true });
        return;
      }
      const user = await enforcePendingInstitutionAdminLogin(candidate);
      setAuthenticatedUser(set, user, true);
    } catch (error) {
      set({
        users: [],
        session: null,
        isLoading: false,
        isInitialized: true,
        error: getErrorMessage(error),
      });
    }
  },

  register: async (input) => {
    if (get().logoutPhase) throw new Error('LOGOUT_IN_PROGRESS');
    const set = currentAuthWriter(write);
    set({ isLoading: true, error: null });

    try {
      const user = await registerAccount({
        email: input.email,
        password: input.password,
        fullName: input.fullName,
        affiliation: input.affiliation,
        affiliationRorId: input.affiliationRorId,
        orcid: input.orcid,
        interfaceLanguage: input.interfaceLanguage,
        invitationToken: input.invitationToken,
      });

      setAuthenticatedUser(set, user, true);
      return user;
    } catch (error) {
      const message = getErrorMessage(error);
      set({ isLoading: false, isInitialized: true, error: message });
      throw error;
    }
  },

  login: async (input) => {
    if (get().logoutPhase) throw new Error('LOGOUT_IN_PROGRESS');
    const set = currentAuthWriter(write);
    set({ isLoading: true, error: null });

    try {
      const user = input.institutionAdmin
        ? await loginInstitutionAdminAccount({ email: input.email, password: input.password })
        : await loginAccount({ email: input.email, password: input.password });
      setAuthenticatedUser(set, user, true);
      return user;
    } catch (error) {
      const message = getErrorMessage(error);
      set({ isLoading: false, isInitialized: true, error: message });
      throw error;
    }
  },

  loginWithPasskey: async () => {
    if (get().logoutPhase) throw new Error('LOGOUT_IN_PROGRESS');
    const set = currentAuthWriter(write);
    set({ isLoading: true, error: null });
    try {
      const { startAuthentication } = await import('@simplewebauthn/browser');
      const { getPasskeyLoginOptions } = await import('../services/authApi');
      const options = await getPasskeyLoginOptions();
      const assertion = await startAuthentication({ optionsJSON: options as never });
      const user = await loginWithPasskeyAccount(String(options.challenge), assertion);
      const authorizedUser = await enforcePendingInstitutionAdminLogin(user);
      setAuthenticatedUser(set, authorizedUser, true);
      return authorizedUser;
    } catch (error) {
      const message = getErrorMessage(error);
      set({ isLoading: false, isInitialized: true, error: message });
      throw error;
    }
  },

  cancelLogout: () => {
    const phase = get().logoutPhase;
    if (phase === 'unsaved' || phase === 'lock-failed') write({ logoutPhase: null });
  },

  logout: async (choice) => {
    const { isLoading, logoutPhase, session } = get();
    if (isLoading || (!session && logoutPhase !== 'unconfirmed')) return;
    const generation = authGeneration;
    const retry = logoutPhase === 'unconfirmed';
    if (!retry && !(choice === 'discard' && logoutPhase === 'unsaved')) {
      write({ isLoading: true, logoutPhase: 'saving', error: null });
      try {
        if (!checkpoint) throw new Error('WORKSPACE_NOT_BOUND');
        const assertCurrent = await checkpoint();
        if (generation !== authGeneration) return;
        assertCurrent();
      } catch {
        if (generation === authGeneration) write({ isLoading: false, logoutPhase: 'unsaved' });
        return;
      }
    }

    // Persist the lock before sending the request. A reload during a slow
    // POST must not bootstrap the still-valid server cookie or native token.
    const key = logoutKey();
    let attempt: string;
    try {
      const current = localStorage.getItem(key);
      if (retry && current === null) {
        get().resetAuthStore();
        return;
      }
      attempt = current ?? crypto.randomUUID();
      if (!current) localStorage.setItem(key, attempt);
    } catch {
      write({ isLoading: false, logoutPhase: retry ? 'unconfirmed' : 'lock-failed' });
      return;
    }

    authGeneration++;
    write({ ...initialAuthState, isInitialized: true, isLoading: true, logoutPhase: 'pending' });
    try {
      await logoutAccount({ retryWhileLocked: true });
      if (localStorage.getItem(key) === attempt) localStorage.removeItem(key);
      write({ isLoading: false, logoutPhase: localStorage.getItem(key) === null ? null : 'unconfirmed' });
    } catch {
      // A retry in another window might already have succeeded.
      let confirmed = false;
      try { confirmed = localStorage.getItem(key) === null; } catch { /* Keep locked. */ }
      write({ isLoading: false, logoutPhase: confirmed ? null : 'unconfirmed' });
    }
  },

  updateCurrentUser: async (input) => {
    if (get().logoutPhase) throw new Error('LOGOUT_IN_PROGRESS');
    const set = currentAuthWriter(write);
    set({ isLoading: true, error: null });

    try {
      const user = await updateCurrentAccount(input);
      setAuthenticatedUser(set, user, true);
      return user;
    } catch (error) {
      const message = getErrorMessage(error);
      set({ isLoading: false, error: message });
      throw error;
    }
  },

  touchSession: () => {
    const session = get().session;
    if (!session) return;

    write({
      session: {
        ...session,
        lastActivityAt: new Date().toISOString(),
      },
    });
  },

  clearError: () => {
    write({ error: null });
  },

  resetAuthStore: () => {
    authGeneration++;
    write({ ...initialAuthState, isInitialized: true });
  },
}));

export function getCurrentUser(
  state: AuthState,
): User | undefined {
  if (!state.session) {
    return undefined;
  }

  return state.users.find(
    (user) => user.id === state.session?.userId,
  );
}

export function isAuthenticated(
  state: AuthState,
): boolean {
  return Boolean(getCurrentUser(state));
}

export function getCurrentUserDisplayName(
  state: AuthState,
): string | undefined {
  const user = getCurrentUser(state);
  return user ? getUserDisplayName(user) : undefined;
}

async function enforcePendingInstitutionAdminLogin(user: User): Promise<User> {
  if (!consumeInstitutionAdminLoginPending()) return user;

  const institutions = await getInstitutionAdminContext();
  if (institutions.length > 0) return user;

  await logoutAccount();
  throw new Error('This Studio account is not an administrator of an institution.');
}

function setAuthenticatedUser(
  set: (partial: Partial<AuthState>) => void,
  user: User,
  initialized: boolean,
): void {
  const timestamp = new Date().toISOString();

  set({
    users: [user],
    credentials: [],
    session: {
      userId: user.id,
      createdAt: timestamp,
      lastActivityAt: timestamp,
    },
    isLoading: false,
    isInitialized: initialized,
    error: null,
  });
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return 'An unknown authentication error occurred.';
}
