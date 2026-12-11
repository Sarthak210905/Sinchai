/**
 * ============================================================================
 * Sinchai Smart Irrigation - Admin Provisioning Script: Developer Custom Claim
 * ============================================================================
 * 
 * PURPOSE:
 * Assigns the Firebase Custom User Claim { developer: true } to an existing
 * Firebase Authentication user account.
 * 
 * SECURITY RULES:
 * - This script must ONLY be executed locally by an authorized system administrator.
 * - NEVER commit Firebase Service Account credentials or execute this script in client code.
 * - Entry selection in the app UI is purely visual; actual developer privileges
 *   are strictly gated by the presence of { developer: true } in the decoded Firebase ID token.
 * 
 * USAGE INSTRUCTIONS:
 * 1. Download your Firebase Admin Service Account key from the Firebase Console:
 *    Project Settings -> Service Accounts -> Generate new private key.
 * 2. Save it securely (e.g., as serviceAccountKey.json in this directory).
 * 3. Replace '<TARGET_USER_UID>' below with the target user's Firebase UID.
 * 4. Run:
 *    node scripts/set-developer-claim.js
 * 5. The user must sign out and sign in again (or force-refresh token) to receive
 *    the updated custom claim in their ID token.
 * ============================================================================
 */

const path = require('path');
const fs = require('fs');

// Try requiring firebase-admin from local or backend/node_modules
let admin;
try {
  admin = require('firebase-admin');
} catch {
  const backendAdminPath = path.join(__dirname, '..', 'backend', 'node_modules', 'firebase-admin');
  admin = require(backendAdminPath);
}

// TARGET USER'S UID (Updated with your UID)
const TARGET_USER_UID = '3T37KIlO6qdVUdlqJ48Jd8seKMk1';

// Find the service account file in backend/
const backendDir = path.join(__dirname, '..', 'backend');
let serviceAccountPath = path.join(backendDir, 'serviceAccountKey.json');

if (!fs.existsSync(serviceAccountPath)) {
  // Search for any downloaded firebase-adminsdk json file in backend
  const files = fs.readdirSync(backendDir);
  const found = files.find((f) => f.includes('firebase-adminsdk') && f.endsWith('.json'));
  if (found) {
    serviceAccountPath = path.join(backendDir, found);
  }
}

async function provisionDeveloperRole() {
  if (TARGET_USER_UID === '<TARGET_USER_UID>' || !TARGET_USER_UID.trim()) {
    console.error('Error: Please replace <TARGET_USER_UID> with a valid Firebase user UID before running.');
    process.exit(1);
  }

  try {
    const serviceAccount = require(serviceAccountPath);
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
    });
  } catch (err) {
    console.error(`Error loading service account from ${serviceAccountPath}:`, err.message);
    console.error('Ensure service account key JSON file exists in backend/ and is valid.');
    process.exit(1);
  }

  try {
    console.log(`Setting custom claim { developer: true } for UID: ${TARGET_USER_UID}...`);
    await admin.auth().setCustomUserClaims(TARGET_USER_UID, { developer: true });
    
    // Verify claims
    const user = await admin.auth().getUser(TARGET_USER_UID);
    console.log('Successfully provisioned developer claim!');
    console.log(`User: ${user.email} (${user.uid})`);
    console.log('Custom claims:', user.customClaims);
    console.log('\nNote: The user must sign out and sign in again for changes to take effect.');
  } catch (err) {
    console.error('Failed to set custom claim:', err.message);
    process.exit(1);
  }
}

// Execute when run directly from command line
if (require.main === module) {
  provisionDeveloperRole();
}

module.exports = { provisionDeveloperRole, TARGET_USER_UID };
