const admin = require('firebase-admin');
const fs = require('fs');
const path = require('path');
const config = require('./config');

let adminApp = null;
let rtdbInstance = null;
let authInstance = null;

// Mock database for testing or local run when service account is not provided
class MockRealtimeDb {
  constructor() {
    this.store = {};
  }

  ref(refPath = '') {
    const normalized = refPath.replace(/^\/+|\/+$/g, '');
    const self = this;

    return {
      async set(value) {
        self.store[normalized] = JSON.parse(JSON.stringify(value));
        return Promise.resolve();
      },
      async update(value) {
        self.store[normalized] = {
          ...(self.store[normalized] || {}),
          ...JSON.parse(JSON.stringify(value)),
        };
        return Promise.resolve();
      },
      async get() {
        let val = self.store[normalized];
        if (val === undefined) {
          const prefix = normalized ? `${normalized}/` : '';
          const aggregated = {};
          let foundChild = false;
          for (const [key, entryVal] of Object.entries(self.store)) {
            if (prefix ? key.startsWith(prefix) : true) {
              const rel = prefix ? key.slice(prefix.length) : key;
              if (!rel) continue;
              const segments = rel.split('/');
              let cursor = aggregated;
              for (let i = 0; i < segments.length - 1; i++) {
                if (!cursor[segments[i]] || typeof cursor[segments[i]] !== 'object') {
                  cursor[segments[i]] = {};
                }
                cursor = cursor[segments[i]];
              }
              cursor[segments[segments.length - 1]] = JSON.parse(JSON.stringify(entryVal));
              foundChild = true;
            }
          }
          if (foundChild) {
            val = aggregated;
          }
        }
        return Promise.resolve({
          exists: () => val !== undefined,
          val: () => (val !== undefined ? JSON.parse(JSON.stringify(val)) : null),
        });
      },
      async once(eventType) {
        return this.get();
      },
      async remove() {
        delete self.store[normalized];
        return Promise.resolve();
      },
    };
  }
}

// Mock Auth for testing
class MockAuth {
  async verifyIdToken(token) {
    if (!token || token === 'invalid' || token === 'expired') {
      const err = new Error('Invalid Firebase token');
      err.code = 'auth/argument-error';
      throw err;
    }
    if (token === 'mock-developer-token') {
      return {
        uid: 'user_dev_01',
        email: 'dev@sinchai.internal',
        displayName: 'Sinchai Developer',
        developer: true,
      };
    }
    if (token === 'mock-farmer-token') {
      return {
        uid: 'user_farmer_01',
        email: 'farmer@example.com',
        displayName: 'Sarthak Farmer',
        developer: false,
      };
    }
    if (token === 'mock-unauthorized-token') {
      return {
        uid: 'user_unauthorized_99',
        email: 'stranger@example.com',
        displayName: 'Stranger',
      };
    }
    // Generic test token format: "test-user:<uid>"
    if (token.startsWith('test-user:')) {
      const uid = token.split(':')[1];
      return { uid, email: `${uid}@example.com` };
    }
    // Real JWT token from mobile app in mock mode
    if (token.includes('.')) {
      try {
        const parts = token.split('.');
        if (parts.length >= 2) {
          let jsonStr;
          try {
            jsonStr = Buffer.from(parts[1], 'base64url').toString('utf8');
          } catch {
            const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
            jsonStr = Buffer.from(b64, 'base64').toString('utf8');
          }
          const payload = JSON.parse(jsonStr);
          const uid = payload.user_id || payload.sub || 'user_farmer_01';
          const developer = payload.developer === true || (payload.claims && payload.claims.developer === true);
          return {
            uid,
            email: payload.email || 'farmer@example.com',
            displayName: payload.name || 'Sarthak Choukse',
            developer: !!developer,
          };
        }
      } catch {}
    }
    throw new Error('Unsupported test token');
  }
}

function parseServiceAccountJson(rawValue) {
  if (typeof rawValue !== 'string') return null;
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  let jsonText = trimmed;
  if (!trimmed.startsWith('{')) {
    try {
      jsonText = Buffer.from(trimmed, 'base64').toString('utf8').trim();
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is neither valid JSON nor valid base64.');
    }
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    throw new Error(`FIREBASE_SERVICE_ACCOUNT_JSON contains invalid JSON: ${err.message}`);
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    typeof parsed.client_email !== 'string' ||
    !parsed.client_email.trim() ||
    typeof parsed.private_key !== 'string' ||
    !parsed.private_key.trim()
  ) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON must include non-empty client_email and private_key fields.');
  }

  return {
    ...parsed,
    private_key: parsed.private_key.replace(/\\n/g, '\n'),
  };
}

function initFirebaseAdmin(options = {}) {
  const isMockExplicit =
    options.useMock !== undefined
      ? options.useMock
      : config.firebase.useMock;

  if (isMockExplicit) {
    console.log('[FirebaseAdmin] Mode: MOCK (explicitly enabled via FIREBASE_USE_MOCK=true or test environment)');
    return {
      adminApp: null,
      db: new MockRealtimeDb(),
      auth: new MockAuth(),
    };
  }

  // REAL Mode: Strict check - missing credentials must fail startup
  if (adminApp) {
    return { adminApp, db: rtdbInstance, auth: authInstance };
  }

  let hasServiceAccount = false;
  const rawServiceAccountJson =
    options.serviceAccountJson !== undefined
      ? options.serviceAccountJson
      : config.firebase.serviceAccountJson || process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '';

  if (rawServiceAccountJson && rawServiceAccountJson.trim()) {
    try {
      const serviceAccount = parseServiceAccountJson(rawServiceAccountJson);
      adminApp = admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
        databaseURL: options.databaseURL || config.firebase.databaseURL,
      });
      rtdbInstance = adminApp.database();
      authInstance = adminApp.auth();
      hasServiceAccount = true;
      console.log('[FirebaseAdmin] Mode: REAL (FIREBASE_SERVICE_ACCOUNT_JSON loaded)');
    } catch (err) {
      throw new Error(`[FirebaseAdmin] FATAL: Failed to initialize Firebase Admin from FIREBASE_SERVICE_ACCOUNT_JSON: ${err.message}`);
    }
  }

  const certPath = options.serviceAccountPath || config.firebase.serviceAccountPath;

  if (!hasServiceAccount && certPath && fs.existsSync(certPath)) {
    try {
      const serviceAccount = require(path.resolve(certPath));
      adminApp = admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
        databaseURL: options.databaseURL || config.firebase.databaseURL,
      });
      rtdbInstance = adminApp.database();
      authInstance = adminApp.auth();
      hasServiceAccount = true;
      console.log('[FirebaseAdmin] Mode: REAL (serviceAccountKey.json loaded)');
    } catch (err) {
      throw new Error(`[FirebaseAdmin] FATAL: Failed to initialize Firebase Admin with serviceAccountKey at "${certPath}": ${err.message}`);
    }
  }

  if (!hasServiceAccount) {
    const gcpCreds = process.env.GOOGLE_APPLICATION_CREDENTIALS;
    if (gcpCreds && fs.existsSync(gcpCreds)) {
      try {
        adminApp = admin.initializeApp({
          credential: admin.credential.applicationDefault(),
          databaseURL: options.databaseURL || config.firebase.databaseURL,
        });
        rtdbInstance = adminApp.database();
        authInstance = adminApp.auth();
        hasServiceAccount = true;
        console.log('[FirebaseAdmin] Mode: REAL (GOOGLE_APPLICATION_CREDENTIALS loaded)');
      } catch (err) {
        throw new Error(`[FirebaseAdmin] FATAL: Failed to initialize Firebase Admin with GOOGLE_APPLICATION_CREDENTIALS: ${err.message}`);
      }
    }
  }

  if (!hasServiceAccount) {
    throw new Error(
      `[FirebaseAdmin] FATAL: Missing Firebase Admin credentials in REAL mode. Service account file was not found at "${certPath || '<empty>'}" and FIREBASE_SERVICE_ACCOUNT_JSON was not provided. Startup aborted.\n` +
      `-> Locally: download serviceAccountKey.json and set FIREBASE_SERVICE_ACCOUNT_PATH in backend/.env.\n` +
      `-> On cloud hosts (Render/Koyeb): set FIREBASE_SERVICE_ACCOUNT_JSON (raw JSON or base64) in environment variables.\n` +
      `-> For local mock testing: explicitly set FIREBASE_USE_MOCK=true.`
    );
  }

  return { adminApp, db: rtdbInstance, auth: authInstance };
}

const { db, auth } = initFirebaseAdmin();

module.exports = {
  db,
  auth,
  initFirebaseAdmin,
  parseServiceAccountJson,
  MockRealtimeDb,
  MockAuth,
};
