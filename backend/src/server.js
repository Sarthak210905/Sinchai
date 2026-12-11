const express = require('express');
const cors = require('cors');
const defaultConfig = require('./config');
const { db: defaultDb, auth: defaultAuth } = require('./firebaseAdmin');
const MqttBridge = require('./mqttBridge');
const { normalizePumpState } = MqttBridge;
const { CommandService } = require('./commandService');

function createApp(options = {}) {
  const cfg = options.config || defaultConfig;
  const rtdb = options.db || defaultDb;
  const firebaseAuth = options.auth || defaultAuth;
  const bridgeInstance = options.bridge || new MqttBridge({ config: cfg, db: rtdb });
  const cmdService = options.commandService || new CommandService(bridgeInstance, rtdb, { config: cfg });
  const autoSeedMockMembership = options.autoSeedMockMembership !== undefined ? options.autoSeedMockMembership : true;

  const app = express();
  app.use(cors());
  app.use(express.json());

  // Authentication Middleware: verifies Firebase ID Token
  async function verifyFirebaseToken(req, res, next) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Missing or malformed Authorization header. Expected "Bearer <Firebase_ID_Token>"',
      });
    }

    const token = authHeader.split('Bearer ')[1].trim();

    try {
      const decodedToken = await firebaseAuth.verifyIdToken(token);
      req.user = decodedToken;

      // In mock mode, optionally seed the authenticated user as active owner in mock DB
      if (autoSeedMockMembership && cfg.firebase.useMock && req.user && req.user.uid) {
        await rtdb.ref(`farms/home01/members/${req.user.uid}`).set({ role: 'owner', active: true });
      }

      next();
    } catch (err) {
      return res.status(401).json({
        error: 'INVALID_TOKEN',
        message: 'Invalid or expired Firebase ID token',
        code: err.code || 'auth/invalid-token',
      });
    }
  }

  // Developer Role Verification Middleware: verifies server-assigned custom claim
  function verifyDeveloperClaim(req, res, next) {
    if (!req.user || req.user.developer !== true) {
      return res.status(403).json({
        error: 'FORBIDDEN_DEVELOPER_ONLY',
        message: 'Developer privileges required (server-assigned custom claim developer: true).',
      });
    }
    next();
  }

  // ── Public Health Check ──────────────────────────────────────
  app.get('/health', (req, res) => {
    bridgeInstance.expireStalePumpState();
    res.json({
      status: 'healthy',
      backend: 'Sinchai Backend Bridge',
      version: '1.0.0',
      mode: cfg.enableCommandStageB ? 'Stage B (Commands Enabled)' : 'Stage A (Read-Only Bridge)',
      mqttConnected: bridgeInstance.isConnected,
      outputs: bridgeInstance.outputs,
      extensions: bridgeInstance.extensions,
      requiresStatusRefresh: bridgeInstance.requiresStatusRefresh,
      timestamp: Date.now(),
    });
  });

  // ── Authenticated Read State Snapshot ────────────────────────
  app.get('/api/farm/:farmId/state', verifyFirebaseToken, async (req, res) => {
    const { farmId } = req.params;
    const deviceId = req.query.deviceId || 'home01';

    const membership = await cmdService.getFarmMembership(farmId, req.user.uid);
    if (!membership) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: `User is not a member of farm ${farmId}`,
      });
    }

    const statePath = `farms/${farmId}/hardware/${deviceId}/state`;
    const connPath = `farms/${farmId}/hardware/${deviceId}/connection`;

    try {
      const [stateSnap, connSnap] = await Promise.all([
        rtdb.ref(statePath).get(),
        rtdb.ref(connPath).get(),
      ]);

      const state = stateSnap.exists() ? stateSnap.val() : null;
      if (state && state.extensions && state.extensions.P1) {
        state.extensions.P1 = normalizePumpState(
          state.extensions.P1,
          cfg.pump && cfg.pump.stateMaxAgeMs
        );
      }

      res.json({
        farmId,
        deviceId,
        memberRole: membership.role,
        state,
        connection: connSnap.exists() ? connSnap.val() : null,
      });
    } catch (err) {
      res.status(500).json({ error: 'DATABASE_ERROR', message: err.message });
    }
  });

  // ── Authenticated Request Status Lookup ──────────────────────
  app.get('/api/farm/:farmId/request/:requestId', verifyFirebaseToken, async (req, res) => {
    const { farmId, requestId } = req.params;
    const deviceId = req.query.deviceId || 'home01';

    const result = await cmdService.getRequestOutcome(farmId, deviceId, requestId, req.user);
    res.status(result.status).json(result.data || { error: result.error, message: result.message });
  });

  // ── Authenticated Command Endpoint (Stage B) ─────────────────
  app.post('/api/farm/:farmId/command', verifyFirebaseToken, async (req, res) => {
    const { farmId } = req.params;
    const { command, deviceId = 'home01', clientRequestId, expiresAt } = req.body;

    if (!command) {
      return res.status(400).json({ error: 'MISSING_COMMAND', message: 'Field "command" is required' });
    }

    const outcome = await cmdService.executeCommand({
      farmId,
      deviceId,
      command,
      user: req.user,
      clientRequestId,
      expiresAt,
    });

    if (outcome.status === 200) {
      res.json(outcome.data);
    } else {
      res.status(outcome.status).json({
        error: outcome.error,
        message: outcome.message,
        activeRequestId: outcome.activeRequestId,
      });
    }
  });

  // ── Explicit Single-Node Sensor Read Endpoint ────────────────
  app.post('/api/farm/:farmId/sensors/:nodeId/read', verifyFirebaseToken, async (req, res) => {
    const { farmId, nodeId } = req.params;
    const { deviceId = 'home01', clientRequestId, expiresAt } = req.body || {};

    const outcome = await cmdService.executeSensorRead({
      farmId,
      deviceId,
      nodeId,
      user: req.user,
      clientRequestId,
      expiresAt,
    });

    if (outcome.status === 200) {
      res.json(outcome.data);
    } else {
      res.status(outcome.status).json({
        error: outcome.error,
        message: outcome.message,
        activeRequestId: outcome.activeRequestId,
        retryAfterMs: outcome.retryAfterMs,
      });
    }
  });

  // ── Authenticated Cached Sensor Snapshot Read ────────────────
  app.get('/api/farm/:farmId/sensors', verifyFirebaseToken, async (req, res) => {
    const { farmId } = req.params;
    const isAuthorized = await cmdService.verifyFarmPermission(farmId, req.user.uid);
    if (!isAuthorized) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: `User is not a member of farm ${farmId}`,
      });
    }

    try {
      const snap = await rtdb.ref(`farms/${farmId}/sensors`).get();
      res.json({
        farmId,
        sensors: snap.exists() ? snap.val() : {},
      });
    } catch (err) {
      res.status(500).json({ error: 'DATABASE_ERROR', message: err.message });
    }
  });

  // ── Protected Developer Overview Endpoint ────────────────────
  app.get('/api/dev/overview', verifyFirebaseToken, verifyDeveloperClaim, async (req, res) => {
    res.json({
      status: 'healthy',
      backend: 'Sinchai Backend Bridge',
      version: '1.0.0',
      mode: cfg.enableCommandStageB ? 'Stage B (Commands Enabled)' : 'Stage A (Read-Only Bridge)',
      mqttConnected: bridgeInstance.isConnected,
      topology: {
        gateway: { name: 'Home ESP32', role: 'Gateway', protocol: 'WiFi / MQTT TLS 8883', status: bridgeInstance.isConnected ? 'ONLINE' : 'OFFLINE' },
        controller: { name: 'Main ESP32', role: 'Field Actuator', protocol: 'E22 LoRa / I2C TCA9554', channels: 'DO1-DO8' },
        extension: { name: 'Extension Board', role: 'Auxiliary Valves & Pump', protocol: 'RS485 Master-Slave', channels: 'V9, V10, P1' },
        sensors: { name: 'Solar Sensor Network', role: 'Telemetry', protocol: 'Proposed LoRa Schema', status: 'Commissioning' },
      },
      capabilities: {
        demo: true,
        readOnly: true,
        livePrototype: cfg.enableCommandStageB,
        directMqttDev: true,
      },
      timestamp: Date.now(),
    });
  });

  // ── Protected Developer Diagnostics Endpoint (Redacted) ──────
  app.get('/api/dev/diagnostics', verifyFirebaseToken, verifyDeveloperClaim, async (req, res) => {
    const farmId = req.query.farmId || 'home01';
    const deviceId = req.query.deviceId || 'home01';

    try {
      const diagRef = rtdb.ref(`farms/${farmId}/hardware/${deviceId}/diagnostics`);
      const snap = await diagRef.get();
      let events = [];
      if (snap.exists()) {
        events = Object.values(snap.val() || {});
      }

      // Redact sensitive patterns (passwords, tokens, credentials)
      const redactedEvents = events.map((item) => {
        let msg = item.message || '';
        msg = msg.replace(/(Bearer\s+)[A-Za-z0-9_\-\.]+/gi, '$1[REDACTED_TOKEN]');
        msg = msg.replace(/(password=["']?)[^"'\s,]+/gi, '$1[REDACTED_PWD]');
        msg = msg.replace(/(apiKey=["']?)[^"'\s,]+/gi, '$1[REDACTED]');
        return { ...item, message: msg };
      });

      redactedEvents.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

      res.json({
        farmId,
        deviceId,
        totalEvents: redactedEvents.length,
        events: redactedEvents.slice(0, 100),
      });
    } catch (err) {
      res.status(500).json({ error: 'DIAGNOSTICS_ERROR', message: err.message });
    }
  });

  return { app, bridge: bridgeInstance, commandService: cmdService, db: rtdb, auth: firebaseAuth, config: cfg };
}

const { app, bridge, commandService } = createApp();

let server = null;

function startServer(port = defaultConfig.port) {
  bridge.start();

  server = app.listen(port, '0.0.0.0', () => {
    console.log(`[Server] Sinchai Backend Bridge running on port ${port} (0.0.0.0)`);
    console.log(`[Server] Mode: ${defaultConfig.enableCommandStageB ? 'Stage B (Commands Enabled)' : 'Stage A (Read-Only Default)'}`);
  });

  return { app, server, bridge, commandService };
}

function stopServer() {
  if (bridge) bridge.stop();
  if (server) server.close();
}

if (require.main === module) {
  startServer();
}

process.on('SIGINT', () => {
  stopServer();
  process.exit(0);
});

process.on('SIGTERM', () => {
  stopServer();
  process.exit(0);
});

module.exports = {
  app,
  createApp,
  startServer,
  stopServer,
  bridge,
  commandService,
};
