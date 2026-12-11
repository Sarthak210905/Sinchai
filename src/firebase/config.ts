// ============================================================
// Firebase Configuration for Sinchai
// Public repository version - sensitive keys loaded from git-ignored local file
// ============================================================

import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  Auth,
  initializeAuth,
  getAuth,
  // @ts-ignore
  getReactNativePersistence,
} from 'firebase/auth';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getDatabase } from 'firebase/database';

// Safe placeholder configuration for GitHub
let firebaseConfig = {
  apiKey: "PLACEHOLDER_API_KEY",
  authDomain: "sinchai-2025.firebaseapp.com",
  databaseURL: "https://sinchai-2025-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "sinchai-2025",
  storageBucket: "sinchai-2025.firebasestorage.app",
  messagingSenderId: "283561368568",
  appId: "1:283561368568:web:placeholder",
};

// Load real credentials from local file (which is ignored by Git and never pushed to GitHub)
try {
  const { localFirebaseConfig } = require('./firebaseCredentials');
  if (localFirebaseConfig && localFirebaseConfig.apiKey) {
    firebaseConfig = localFirebaseConfig;
  }
} catch {
  // If firebaseCredentials.ts does not exist (e.g. fresh clone from GitHub)
}

// Initialize Firebase App singleton
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

// Initialize Firebase Auth with React Native persistence
let auth: Auth;
try {
  auth = initializeAuth(app, {
    persistence: getReactNativePersistence(AsyncStorage),
  });
} catch (e: any) {
  auth = getAuth(app);
}

export { auth };
export const db = getDatabase(app);
export default app;
