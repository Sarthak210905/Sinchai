# Sinchai Backend Bridge & App Stage B Delivery Guide

This guide documents the implementation of the **Sinchai Backend Bridge**, the **3 explicit app modes**, how to run the backend and configure the app, membership provisioning, and the list of verified versus unverified functionality.

---

## 1. Target Architecture

```
[Mobile App]
   │
   ├── (Authenticated HTTPS POST /api/farm/:farmId/command)
   ▼
[Sinchai Backend Bridge (Node.js)] ─── (TLS 8883 Cert-Verified) ───► [EMQX MQTT Broker]
   │                                                                        │
   ├── (Mirrors replies, state & diagnostics)                               │ (farm/home01/cmd)
   ▼                                                                        ▼
[Firebase Realtime Database]                                         [Home ESP32]
   │                                                                        │ (LoRa)
   └── (Realtime onValue listeners) ───────────────────────────────► [Main ESP32 Controller]
                                                                            │
                                                                       [DO1 Valve]
```

---

## 2. The App Modes

The application provides **3 explicit modes** (plus legacy direct-MQTT):

| Mode | Label | Network Behavior | Command Capability | Intended Use |
|------|-------|------------------|--------------------|--------------|
| **DEMO** *(Default)* | `DEMO ACTIVE` | Zero live MQTT or API calls. Simulated local state. | Toggles simulated states with `ACK (DEMO)`. | Safe preview, project evaluation, UI review. |
| **BACKEND READ-ONLY** | `READ-ONLY RTDB` | Listens to Firebase RTDB paths mirrored by backend. | **All commands disabled** (including `STATUS`). | Monitoring live farm state without control permission. |
| **BACKEND LIVE PROTOTYPE** | `STAGE B CONNECTED` | Authenticated HTTPS POST to Backend Bridge. | **Whitelisted only**: `STATUS`, `DO1_ON`, `DO1_OFF`. | Field commissioning with backend Stage B enabled. |
| **DIRECT MQTT DEV** | `BROKER CONNECTED` | Direct WebSocket TLS to EMQX with in-memory credentials. | Direct MQTT publish/subscribe. | Developer diagnostics (isolated from backend). |

> **Mode Switching:** Farmers and reviewers can switch between modes at any time in the app by tapping the top-right status pill in the **Valve Controller (Home ESP32)** card.

---

## 3. Running the Backend Bridge

### A. Environment Configuration
Navigate to `backend/` and verify `backend/.env` (git-ignored, template in `backend/.env.example`):

```bash
PORT=3001
NODE_ENV=development

# Stage B Command Flag: keep false for Read-Only, set true for live prototype
ENABLE_COMMAND_STAGE_B=false

# EMQX MQTT TLS Broker Settings
MQTT_BROKER_URL=mqtts://your-broker.emqxsl.com:8883
MQTT_USERNAME=<your_emqx_username>
MQTT_PASSWORD=<your_emqx_password>
MQTT_REJECT_UNAUTHORIZED=true

# Firebase Project Settings
FIREBASE_PROJECT_ID=sinchai-2025
FIREBASE_DATABASE_URL=https://sinchai-2025-default-rtdb.asia-southeast1.firebasedatabase.app
FIREBASE_SERVICE_ACCOUNT_PATH=./serviceAccountKey.json

# Set true only for local mock testing without serviceAccountKey
FIREBASE_USE_MOCK=false
```

### B. Starting the Server
```powershell
cd backend
npm start
```

### C. Running Unit Tests
```powershell
cd backend
npm test
```
All 30 unit & structural tests run and pass without network or hardware dependencies.

---

## 4. Configuring App URL for Mobile Devices

1. **Simulator / Localhost:** Default URL is `http://localhost:3001`.
2. **Physical Phone on Local Wi-Fi:**
   - Find your laptop's Wi-Fi IP in PowerShell:
     ```powershell
     ipconfig
     # Locate IPv4 Address (e.g. 192.168.1.150)
     ```
   - In the app, open the Settings modal (top-right pill on the hardware card) and enter:
     `http://192.168.1.150:3001`
   - Tap **Save Backend URL**.

---

## 5. Provisioning Farm Memberships (Admin SDK Only)

Client self-provisioning (`.write` at `/farms/$farmId/members`) has been **strictly disabled** in security rules.

To grant a farmer access to farm `home01`, execute this snippet via Firebase Admin SDK or Cloud Functions:

```javascript
const admin = require('firebase-admin');
// Initialize admin with service account...

async function grantFarmAccess(farmId, userUid, role = 'member') {
  const memberRef = admin.database().ref(`farms/${farmId}/members/${userUid}`);
  await memberRef.set({
    role: role,        // 'owner' | 'admin' | 'member' | 'worker'
    active: true,      // REQUIRED: explicit active flag
    grantedAt: Date.now(),
  });
  console.log(`Access granted to ${userUid} for ${farmId} as ${role}`);
}

// Example:
// grantFarmAccess('home01', 'FARMER_FIREBASE_UID', 'owner');
```

---

## 6. Building and Previewing the App

### A. Run in Expo Development Mode
```powershell
npm start
```
Scan the QR code using Expo Go on Android or iOS.

### B. Verify App Production Bundling
```powershell
$env:EXPO_NO_TELEMETRY="1"; $env:CI="1"; npx expo export --no-bytecode
```
Successfully exports bundle to `dist/` (3.4MB JavaScript bundle, 0 errors).

### C. Creating an EAS Preview Build (Optional, requires EAS account)
When ready to package an APK:
```powershell
# Requires login to Expo
npx eas-cli build --profile preview --platform android
```
*(Do not run unless explicitly approved, to prevent cloud build queue consumption).*

---

## 7. Status of Firmware & Hardware Assumptions

> [!WARNING]
> **Status: UNVERIFIED**
> ESP32 firmware source code (`.ino`, `.cpp`, `.h`) is **not present** in the repository.

All timing constants in `backend/src/config.js` and `src/config/features.ts` are documented as unverified:
- **Local Request Timeout:** Assumed `8000ms`.
- **Command TTL:** Assumed `10000ms` (capped at `15000ms`).
- **Settling Interval:** Assumed `1000ms` cooldown.
- **Hardware Feedback:** The app clearly presents **Controller ACK** as proof of controller reception, **not physical verification** of valve opening or water pressure.

---

## 8. Known Issues & Pending Tests

1. **Broad `/pump` Security Rules:**
   - Root `/pump` path has `.read: auth != null` and `.write: auth != null`.
   - Kept unchanged per project requirements to avoid breaking existing pump automation. Will be refactored into farm-scoped nodes in a future security phase.
2. **Local Firebase Emulator Suite (Blocked):**
   - Live emulator tests in `backend/test/rules.test.js` require Java Runtime Environment (JRE/JDK 11+).
   - Currently skipped on this host because Java is not installed (`Error: Could not spawn java -version`).
   - Structural rules tests pass completely (11/11).
3. **Stage B Activation:**
   - Backend `ENABLE_COMMAND_STAGE_B=false` remains default until live hardware commissioning.
