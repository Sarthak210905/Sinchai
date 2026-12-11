import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  ReactNode,
} from 'react';
import {
  User,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile,
} from 'firebase/auth';
import { ref, set } from 'firebase/database';
import { auth, db } from '../firebase/config';
import { UserProfile, AppEntryMode } from '../types';

// ─── Context shape ───────────────────────────────────────────
interface AuthContextType {
  user: User | null;
  userProfile: UserProfile | null;
  loading: boolean;
  entryMode: AppEntryMode;
  isDeveloper: boolean;
  setEntryMode: (mode: AppEntryMode) => void;
  switchEntryMode: (mode: AppEntryMode) => Promise<boolean>;
  login: (email: string, password: string, desiredMode?: AppEntryMode) => Promise<void>;
  register: (
    email: string,
    password: string,
    displayName: string,
    farmName: string
  ) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// ─── Provider ────────────────────────────────────────────────
export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [entryMode, setEntryMode] = useState<AppEntryMode>('farmer');
  const [isDeveloper, setIsDeveloper] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        setUserProfile({
          uid: firebaseUser.uid,
          email: firebaseUser.email ?? '',
          displayName: firebaseUser.displayName ?? '',
          farmName: '',           // loaded lazily or from DB if needed
        });

        // Verify server-assigned developer custom claim
        try {
          const idTokenResult = await firebaseUser.getIdTokenResult();
          const hasDevClaim = idTokenResult.claims && idTokenResult.claims.developer === true;
          setIsDeveloper(!!hasDevClaim);
        } catch {
          setIsDeveloper(false);
        }
      } else {
        setUserProfile(null);
        setIsDeveloper(false);
        setEntryMode('farmer');
      }
      setLoading(false);
    });
    return unsubscribe;
  }, []);

  // ── Login with Mode Verification ───────────────────────────
  const login = async (
    email: string,
    password: string,
    desiredMode: AppEntryMode = 'farmer'
  ): Promise<void> => {
    const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
    const idTokenResult = await credential.user.getIdTokenResult(true);
    const hasDevClaim = idTokenResult.claims && idTokenResult.claims.developer === true;
    setIsDeveloper(!!hasDevClaim);

    // Enforce role authorization: Fail closed if developer entry requested without custom claim
    if (desiredMode === 'developer') {
      if (!hasDevClaim) {
        await signOut(auth);
        setIsDeveloper(false);
        setEntryMode('farmer');
        throw new Error(
          'Developer access denied: This account does not possess the server-assigned { developer: true } custom claim. Please sign in via Farmer entry or contact a system administrator.'
        );
      }
      setEntryMode('developer');
    } else {
      setEntryMode('farmer');
    }
  };

  // ── Switch Entry Mode (Authorized only) ──────────────────────
  const switchEntryMode = async (mode: AppEntryMode): Promise<boolean> => {
    if (mode === 'developer') {
      if (!user) return false;
      const idTokenResult = await user.getIdTokenResult(true);
      const hasDevClaim = idTokenResult.claims && idTokenResult.claims.developer === true;
      if (!hasDevClaim) {
        setIsDeveloper(false);
        return false;
      }
      setIsDeveloper(true);
      setEntryMode('developer');
      return true;
    } else {
      setEntryMode('farmer');
      return true;
    }
  };

  // ── Register ───────────────────────────────────────────────
  const register = async (
    email: string,
    password: string,
    displayName: string,
    farmName: string
  ): Promise<void> => {
    const credential = await createUserWithEmailAndPassword(
      auth,
      email.trim(),
      password
    );
    const { uid } = credential.user;

    // Set display name on the auth profile
    await updateProfile(credential.user, { displayName: displayName.trim() });

    // Write full profile to Realtime DB
    const profile: Omit<UserProfile, 'uid'> = {
      email: email.trim(),
      displayName: displayName.trim(),
      farmName: farmName.trim(),
    };
    await set(ref(db, `users/${uid}`), profile);

    setUserProfile({ uid, ...profile });
  };

  // ── Logout ─────────────────────────────────────────────────
  const logout = async (): Promise<void> => {
    await signOut(auth);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        userProfile,
        loading,
        entryMode,
        isDeveloper,
        login,
        register,
        logout,
        setEntryMode,
        switchEntryMode,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

// ─── Hook ────────────────────────────────────────────────────
export const useAuth = (): AuthContextType => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
};
