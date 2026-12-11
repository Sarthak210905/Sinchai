const mqtt = require('mqtt');
const config = require('./config');
const { db } = require('./firebaseAdmin');

function expectedPumpAck(cmd) {
  if (cmd === 'P1_ON') return 'ACK,P1,ON';
  if (cmd === 'P1_OFF') return 'ACK,P1,OFF';
  return null;
}

function normalizePumpState(p1Entry, maxAgeMs, now = Date.now()) {
  if (!p1Entry || typeof p1Entry !== 'object') {
    return {
      state: 'UNKNOWN',
      source: 'NONE',
      ackAt: null,
      lastConfirmedState: null,
      lastConfirmedAt: null,
    };
  }

  if (
    Number.isFinite(maxAgeMs) &&
    maxAgeMs > 0 &&
    (p1Entry.state === 'ON' || p1Entry.state === 'OFF') &&
    typeof p1Entry.ackAt === 'number' &&
    now - p1Entry.ackAt >= maxAgeMs
  ) {
    return {
      state: 'UNKNOWN',
      source: 'NONE',
      ackAt: null,
      lastConfirmedState: p1Entry.lastConfirmedState || p1Entry.state,
      lastConfirmedAt: p1Entry.lastConfirmedAt || p1Entry.ackAt,
    };
  }

  return p1Entry;
}

class MqttBridge {
  constructor(options = {}) {
    this.config = options.config || config;
    this.db = options.db || db;
    this.client = null;
    this.isConnected = false;
    this.backendConnectedAt = null;

    // Track state in memory
    this.outputs = {
      DO1: { state: 'UNKNOWN', source: 'NONE' },
      DO2: { state: 'UNKNOWN', source: 'NONE' },
      DO3: { state: 'UNKNOWN', source: 'NONE' },
      DO4: { state: 'UNKNOWN', source: 'NONE' },
      DO5: { state: 'UNKNOWN', source: 'NONE' },
      DO6: { state: 'UNKNOWN', source: 'NONE' },
      DO7: { state: 'UNKNOWN', source: 'NONE' },
      DO8: { state: 'UNKNOWN', source: 'NONE' },
    };
    this.extensions = {
      V9: { state: 'UNKNOWN', source: 'NONE' },
      V10: { state: 'UNKNOWN', source: 'NONE' },
      P1: {
        state: 'UNKNOWN',
        source: 'NONE',
        ackAt: null,
        lastConfirmedState: null,
        lastConfirmedAt: null,
      },
    };

    this.homeStatus = 'unknown';
    this.requiresStatusRefresh = true;
    this.lastValidSnapshotAt = null;
    this.stateObservedAt = null;
    this.announcementReceivedAt = null;

    // Callbacks for Stage B request resolution
    this.pendingResolvers = new Map();
    this.pendingSensorResolvers = new Map();
    this.ignoredSensorRequestIds = new Map();
  }

  markSensorRequestIgnored(requestId) {
    if (!requestId) return;
    this.pendingSensorResolvers.delete(requestId);
    this.ignoredSensorRequestIds.set(requestId, Date.now());
    if (this.ignoredSensorRequestIds.size > 500) {
      const oldestKey = this.ignoredSensorRequestIds.keys().next().value;
      if (oldestKey !== undefined) {
        this.ignoredSensorRequestIds.delete(oldestKey);
      }
    }
  }

  start() {
    const { url, username, password, rejectUnauthorized, clean, keepalive } = this.config.mqtt;

    // If no credentials supplied and not in test, log warning
    if (!username && process.env.NODE_ENV !== 'test') {
      console.warn('[MqttBridge] MQTT_USERNAME not configured. Waiting for environment variables...');
      return;
    }

    const clientId = `sinchai_backend_${Math.random().toString(36).substring(2, 10)}`;

    try {
      this.client = mqtt.connect(url, {
        clientId,
        username,
        password,
        clean: true,
        queueQoSZero: false,       // Do NOT queue QoS 0 offline
        reconnectPeriod: 5000,     // Backend auto-reconnects safely
        rejectUnauthorized: rejectUnauthorized, // Certificate verification enabled
        keepalive: keepalive || 60,
      });

      this.client.on('connect', () => {
        this.isConnected = true;
        this.backendConnectedAt = Date.now();
        console.log(`[MqttBridge] Connected to EMQX broker via TLS. Client ID: ${clientId}`);

        this.syncBackendConnectionStatus(true);
        this.subscribeTopics();
      });

      this.client.on('message', (topic, payload, packet) => {
        const text = payload.toString().trim();
        this.handleMessage(topic, text, packet);
      });

      this.client.on('error', (err) => {
        console.error('[MqttBridge] MQTT Error:', err.message);
      });

      this.client.on('close', () => {
        const wasConnected = this.isConnected;
        this.isConnected = false;
        if (wasConnected) {
          console.warn('[MqttBridge] MQTT broker connection closed');
          this.syncBackendConnectionStatus(false);
        }
      });
    } catch (err) {
      console.error('[MqttBridge] Connect exception:', err.message);
    }
  }

  subscribeTopics() {
    if (!this.client || !this.isConnected) return;

    const deviceMapping = this.config.getDeviceMapping('home01');
    if (!deviceMapping) return;

    this.client.subscribe(deviceMapping.replyTopic, { qos: 0 }, (err) => {
      if (err) {
        console.error(`[MqttBridge] Failed to subscribe to ${deviceMapping.replyTopic}:`, err.message);
      } else {
        console.log(`[MqttBridge] Subscribed to ${deviceMapping.replyTopic}`);
      }
    });

    this.client.subscribe(deviceMapping.connTopic, { qos: 0 }, (err) => {
      if (err) {
        console.error(`[MqttBridge] Failed to subscribe to ${deviceMapping.connTopic}:`, err.message);
      } else {
        console.log(`[MqttBridge] Subscribed to ${deviceMapping.connTopic}`);
      }
    });
  }

  async syncBackendConnectionStatus(connected) {
    const farmId = this.config.deviceMap.home01.farmId;
    const deviceId = this.config.deviceMap.home01.deviceId;
    const path = `farms/${farmId}/hardware/${deviceId}/connection`;

    try {
      await this.db.ref(path).update({
        backendMqttConnected: connected,
        backendConnectedAt: this.backendConnectedAt,
        bridgeMode: this.config.enableCommandStageB ? 'prototype_stage_b' : 'read_only_stage_a',
      });
    } catch (err) {
      console.error('[MqttBridge] Failed to sync connection status to RTDB:', err.message);
    }
  }

  /**
   * Defense-in-depth: Strictly block ALL MQTT publishing if Stage B is disabled.
   * Zero command publishing can occur in Stage A through any code path.
   */
  publishCommand(topic, payload, opts, callback) {
    if (!this.config.enableCommandStageB) {
      const err = new Error('Publish blocked: Stage B is disabled (Bridge is strictly read-only). Commands including STATUS are blocked.');
      if (callback) callback(err);
      return false;
    }
    if (!this.client || !this.isConnected) {
      const err = new Error('Publish blocked: MQTT client disconnected');
      if (callback) callback(err);
      return false;
    }
    return this.client.publish(topic, payload, opts, callback);
  }

  /**
   * Message routing and payload validation
   */
  async handleMessage(topic, rawText, packet) {
    const farmId = this.config.deviceMap.home01.farmId;
    const deviceId = this.config.deviceMap.home01.deviceId;

    // 1. Connection topic
    if (topic === this.config.deviceMap.home01.connTopic) {
      const isRetained = !!(packet && packet.retain);
      await this.handleConnectionAnnouncement(farmId, deviceId, rawText, isRetained);
      return;
    }

    // 2. Reply topic
    if (topic === this.config.deviceMap.home01.replyTopic) {
      await this.handleReplyPayload(farmId, deviceId, rawText);
      return;
    }
  }

  /**
   * Parses connection announcement.
   * Explicitly treats retained ONLINE as an announcement, not fresh proof of reachability.
   */
  async handleConnectionAnnouncement(farmId, deviceId, text, isRetained) {
    const lower = text.toLowerCase();
    if (lower.includes('online')) {
      this.homeStatus = 'online';
    } else if (lower.includes('offline')) {
      this.homeStatus = 'offline';
    } else {
      this.homeStatus = 'unknown';
    }

    this.announcementReceivedAt = Date.now();

    const connPath = `farms/${farmId}/hardware/${deviceId}/connection`;
    try {
      await this.db.ref(connPath).update({
        status: this.homeStatus,
        announcementReceivedAt: this.announcementReceivedAt,
        isRetainedAnnouncement: !!isRetained, // Read from actual MQTT packet.retain flag
        rawAnnouncement: text,
      });

      await this.recordDiagnostic(farmId, deviceId, 'rx', `[Home Announcement] ${text}`);
    } catch (err) {
      console.error('[MqttBridge] Error saving connection announcement:', err.message);
    }
  }

  /**
   * Handles incoming replies from Home ESP32.
   * Validates both JSON command_result and raw STATUS,MAIN,... format.
   */
  async handleReplyPayload(farmId, deviceId, rawText) {
    // Check if JSON
    if (rawText.startsWith('{') && rawText.endsWith('}')) {
      try {
        const json = JSON.parse(rawText);
        if (json.type === 'command_result') {
          await this.processJsonResult(farmId, deviceId, json);
          return;
        }
        if (json.type === 'sensor') {
          await this.processSensorJsonResult(farmId, deviceId, json);
          return;
        }
      } catch {
        // Fall back to plain text
      }
    }

    // Check if raw STATUS
    if (rawText.startsWith('STATUS,MAIN')) {
      await this.processRawStatusSnapshot(farmId, deviceId, rawText);
      return;
    }

    // Log unformatted diagnostic
    await this.recordDiagnostic(farmId, deviceId, 'rx', `[Unformatted Reply] ${rawText}`);
  }

  /**
   * Process structured JSON command_result
   */
  async processJsonResult(farmId, deviceId, json) {
    const { id = '', command = '', result = '', detail = '' } = json;

    await this.recordDiagnostic(
      farmId,
      deviceId,
      'rx',
      `[Command Result] result="${result}" id="${id}" cmd="${command}" detail="${detail}"`
    );

    const now = Date.now();
    let effectiveResult = result;
    let effectiveDetail = detail;

    // P1 state must come ONLY from an exact matching ACK,P1,ON or ACK,P1,OFF.
    const requiredPumpAck = expectedPumpAck(command);
    if (effectiveResult === 'acknowledged' && requiredPumpAck && detail !== requiredPumpAck) {
      effectiveResult = 'controller_error';
      effectiveDetail = `WRONG_ACK: expected ${requiredPumpAck}, got ${detail || '<empty>'}`;
    }

    // Rule: Complete an app-tracked request ONLY for a matching non-empty ID
    const isMatching = id && this.pendingResolvers.has(id);
    const hasPendingResolvers = this.pendingResolvers.size > 0;

    // If an active tracked request is waiting and this reply is not matching, ignore it
    if (hasPendingResolvers && !isMatching) {
      await this.recordDiagnostic(
        farmId,
        deviceId,
        'warn',
        `[Unmatched/Unsolicited Response] Ignored result="${result}" id="${id}" cmd="${command}"`
      );
      return;
    }

    // Outcome handling (apply state before resolving so callers observe updated state)
    switch (effectiveResult) {
      case 'acknowledged': {
        this.applyAcknowledgedEffect(command, effectiveDetail, now);
        this.stateObservedAt = now;
        await this.syncHardwareState(farmId, deviceId);
        break;
      }

      case 'status_received': {
        this.requiresStatusRefresh = false;
        this.stateObservedAt = now;

        if (detail && detail.includes('STATUS,MAIN')) {
          this.parseAndApplyRawStatus(detail);
          this.lastValidSnapshotAt = now;
        }

        await this.syncHardwareState(farmId, deviceId);
        break;
      }

      case 'busy':
      case 'rejected': {
        // Command was NOT forwarded by Home. Preserve existing output state and freshness.
        // Do NOT newly mark uncertain!
        const detailLower = detail.toLowerCase();
        if (detailLower.includes('status_required') || detailLower.includes('status required')) {
          this.requiresStatusRefresh = true;
          await this.syncHardwareState(farmId, deviceId);
        }
        break;
      }

      case 'duplicate': {
        // Duplicate request acknowledged; no new state
        break;
      }

      case 'partial':
      case 'controller_error':
      case 'unconfirmed': {
        // Mark affected output uncertain. Do not assume no effect.
        this.markCommandOutputsUncertain(command);
        this.requiresStatusRefresh = true;
        this.stateObservedAt = now;
        await this.syncHardwareState(farmId, deviceId);
        break;
      }

      default:
        break;
    }

    // Notify any pending Stage B promise resolver waiting for this matching request ID
    if (isMatching) {
      const resolver = this.pendingResolvers.get(id);
      resolver({ ...json, result: effectiveResult, detail: effectiveDetail });
      this.pendingResolvers.delete(id);
    }

    // If matching request ID exists in RTDB, update its outcome
    if (id) {
      const requestPath = `farms/${farmId}/hardware/${deviceId}/requests/${id}`;
      try {
        await this.db.ref(requestPath).update({
          status: effectiveResult,
          detail: effectiveDetail,
          resultReceivedAt: now,
        });
      } catch (err) {
        console.error('[MqttBridge] Error updating request record in RTDB:', err.message);
      }
    }
  }

  /**
   * Maps -999 DHT22 error sentinel to "sensor_error" while keeping valid values untouched.
   */
  mapSensorTempOrHum(val) {
    if (typeof val === 'number' && Number.isFinite(val) && Math.abs(val - (-999)) < 0.05) {
      return 'sensor_error';
    }
    return val;
  }

  /**
   * Validates incoming Home type="sensor" JSON payload against expectedNode.
   */
  validateSensorPayload(json, expectedNode) {
    const rawNode = json.node;
    const node = Number.isInteger(rawNode) ? rawNode : null;
    const status = typeof json.status === 'string' ? json.status : '';
    const result = typeof json.result === 'string' ? json.result : '';

    if (expectedNode !== null && expectedNode !== undefined && node !== expectedNode) {
      return {
        kind: 'wrong_node',
        node: expectedNode,
        detail: `WRONG_NODE: expected ${expectedNode}, got ${rawNode}`,
      };
    }

    if (node === null || node < 1 || node > (this.config?.sensors?.nodeCount || 7)) {
      return {
        kind: 'malformed',
        node: expectedNode || null,
        detail: `MALFORMED_SENSOR_REPLY: invalid node "${rawNode}"`,
      };
    }

    if (status === 'NODATA' || result === 'sensor_nodata') {
      return {
        kind: 'no_data',
        node,
        detail: json.detail || `SENSOR,${node},NODATA`,
      };
    }

    if (status === 'controller_error' || result === 'controller_error') {
      return {
        kind: 'controller_error',
        node,
        detail: json.detail || 'ERROR,CONTROLLER',
      };
    }

    if (status === 'unconfirmed' || result === 'unconfirmed') {
      return {
        kind: 'unconfirmed',
        node,
        detail: json.detail || 'Unconfirmed sensor read',
      };
    }

    if (status === 'ok' || result === 'sensor_received') {
      const { temp, hum, soil, light, soil2, age_s: ageSec } = json;
      const validNumbers =
        typeof temp === 'number' &&
        Number.isFinite(temp) &&
        typeof hum === 'number' &&
        Number.isFinite(hum) &&
        Number.isInteger(soil) &&
        Number.isInteger(light) &&
        Number.isInteger(soil2) &&
        Number.isInteger(ageSec) &&
        ageSec >= 0;

      if (!validNumbers) {
        return {
          kind: 'malformed',
          node,
          detail: `MALFORMED_SENSOR_REPLY: invalid sensor fields`,
        };
      }

      return {
        kind: 'ok',
        node,
        temp,
        hum,
        soil,
        light,
        soil2,
        age_s: ageSec,
        detail: json.detail || '',
      };
    }

    return {
      kind: 'malformed',
      node,
      detail: `MALFORMED_SENSOR_REPLY: unsupported status "${status || result}"`,
    };
  }

  /**
   * Persists sensor state at farms/{farmId}/sensors/{node}.
   * - Never computes moisture percentage or calibration.
   * - controller_error / unconfirmed update lastResult without overwriting last good values.
   */
  async recordSensorOutcome(farmId, node, outcome, now = Date.now()) {
    const sensorPath = `farms/${farmId}/sensors/${node}`;
    const ref = this.db.ref(sensorPath);

    if (outcome.kind === 'ok') {
      const staleLimit = this.config?.sensors?.staleAgeSeconds ?? 120;
      const isStale = outcome.age_s > staleLimit;
      const status = isStale ? 'stale' : 'ok';

      const record = {
        node,
        temp: this.mapSensorTempOrHum(outcome.temp),
        hum: this.mapSensorTempOrHum(outcome.hum),
        soil: outcome.soil,
        light: outcome.light,
        soil2: outcome.soil2,
        age_s: outcome.age_s,
        readAt: now,
        lastSeenAt: now - outcome.age_s * 1000,
        status,
        lastResult: status,
        lastResultDetail: outcome.detail || '',
        lastResultAt: now,
      };
      await ref.set(record);
      return record;
    }

    if (outcome.kind === 'no_data') {
      const record = {
        node,
        temp: null,
        hum: null,
        soil: null,
        light: null,
        soil2: null,
        age_s: null,
        readAt: now,
        lastSeenAt: null,
        status: 'no_data',
        lastResult: 'no_data',
        lastResultDetail: outcome.detail || '',
        lastResultAt: now,
      };
      await ref.set(record);
      return record;
    }

    const lastResult = outcome.kind === 'unconfirmed' ? 'unconfirmed' : 'controller_error';
    const snap = await ref.get();
    if (snap.exists()) {
      await ref.update({
        lastResult,
        lastResultDetail: outcome.detail || '',
        lastResultAt: now,
      });
      return (await ref.get()).val();
    }

    const initialRecord = {
      node,
      temp: null,
      hum: null,
      soil: null,
      light: null,
      soil2: null,
      age_s: null,
      readAt: now,
      lastSeenAt: null,
      status: 'no_data',
      lastResult,
      lastResultDetail: outcome.detail || '',
      lastResultAt: now,
    };
    await ref.set(initialRecord);
    return initialRecord;
  }

  /**
   * Processes structured JSON type="sensor" replies from Home ESP32.
   * Never modifies requiresStatusRefresh, outputs, or extensions.
   */
  async processSensorJsonResult(farmId, deviceId, json) {
    const { id = '', command = '', status = '', detail = '' } = json;

    await this.recordDiagnostic(
      farmId,
      deviceId,
      'rx',
      `[Sensor Result] id="${id}" cmd="${command}" status="${status}" detail="${detail}"`
    );

    if (id && this.ignoredSensorRequestIds.has(id)) {
      await this.recordDiagnostic(
        farmId,
        deviceId,
        'warn',
        `[Late Sensor Reply Ignored] Ignored late/completed reply for id="${id}" cmd="${command}" status="${status}"`
      );
      return;
    }

    const pending = id && this.pendingSensorResolvers.has(id)
      ? this.pendingSensorResolvers.get(id)
      : null;
    const hasPending = this.pendingSensorResolvers.size > 0;

    if (hasPending && !pending) {
      await this.recordDiagnostic(
        farmId,
        deviceId,
        'warn',
        `[Unmatched Sensor Response] Ignored id="${id}" cmd="${command}" status="${status}"`
      );
      return;
    }

    if (id && !pending) {
      const reqSnap = await this.db.ref(`farms/${farmId}/hardware/${deviceId}/requests/${id}`).get();
      if (reqSnap.exists() && reqSnap.val()?.status !== 'published') {
        this.markSensorRequestIgnored(id);
        await this.recordDiagnostic(
          farmId,
          deviceId,
          'warn',
          `[Late Sensor Reply Ignored] Request id="${id}" already finalized with status="${reqSnap.val()?.status}"`
        );
        return;
      }
    }

    let expectedNode = pending ? pending.expectedNode : null;
    if (expectedNode === null && typeof command === 'string' && /^SENSOR_[1-7]$/.test(command)) {
      expectedNode = parseInt(command.slice(7), 10);
    }

    const parsed = this.validateSensorPayload(json, expectedNode);
    const now = Date.now();
    let storedRecord = null;
    if (parsed.node !== null) {
      storedRecord = await this.recordSensorOutcome(farmId, parsed.node, parsed, now);
    }

    let mappedResult;
    if (parsed.kind === 'ok') {
      mappedResult = storedRecord ? storedRecord.status : 'ok';
    } else if (parsed.kind === 'no_data') {
      mappedResult = 'no_data';
    } else if (parsed.kind === 'unconfirmed') {
      mappedResult = 'unconfirmed';
    } else {
      mappedResult = 'controller_error';
    }

    if (pending) {
      this.pendingSensorResolvers.delete(id);
      this.markSensorRequestIgnored(id);
      pending.resolve({
        result: mappedResult,
        detail: parsed.detail || detail,
        sensor: storedRecord,
      });
    } else if (id) {
      this.markSensorRequestIgnored(id);
    }

    if (id) {
      const requestPath = `farms/${farmId}/hardware/${deviceId}/requests/${id}`;
      try {
        await this.db.ref(requestPath).update({
          status: mappedResult,
          detail: parsed.detail || detail,
          resultReceivedAt: now,
        });
      } catch (err) {
        console.error('[MqttBridge] Error updating sensor request record in RTDB:', err.message);
      }
    }
  }

  /**
   * Process raw STATUS snapshot from Main controller
   */
  async processRawStatusSnapshot(farmId, deviceId, text) {
    const success = this.parseAndApplyRawStatus(text);
    if (success) {
      const now = Date.now();
      this.lastValidSnapshotAt = now;
      this.stateObservedAt = now;
      this.requiresStatusRefresh = false;

      await this.syncHardwareState(farmId, deviceId);
      await this.recordDiagnostic(farmId, deviceId, 'rx', `[Raw Snapshot Applied] ${text}`);
    }
  }

  parseAndApplyRawStatus(text) {
    const matches = text.match(/DO[1-8]=(?:ON|OFF)/g);
    if (!matches) return false;

    const newOutputs = {};
    for (const m of matches) {
      const [key, val] = m.split('=');
      newOutputs[key] = val;
    }

    const requiredKeys = ['DO1', 'DO2', 'DO3', 'DO4', 'DO5', 'DO6', 'DO7', 'DO8'];
    const allValid = requiredKeys.every((k) => newOutputs[k] === 'ON' || newOutputs[k] === 'OFF');

    if (allValid) {
      for (const k of requiredKeys) {
        // Snapshot clears uncertainty for DO1-DO8
        this.outputs[k] = {
          state: newOutputs[k],
          source: 'STATUS',
        };
      }
      return true;
    }
    return false;
  }

  applyAcknowledgedEffect(cmd, detail = '', now = Date.now()) {
    if (cmd && cmd.startsWith('DO')) {
      const match = cmd.match(/^(DO[1-8])_(ON|OFF)$/);
      if (match) {
        const key = match[1];
        const state = match[2];
        this.outputs[key] = { state, source: 'ACK' };
      }
    } else if (cmd && (cmd.startsWith('V9') || cmd.startsWith('V10'))) {
      const match = cmd.match(/^(V9|V10)_(ON|OFF)$/);
      if (match) {
        const key = match[1];
        const state = match[2];
        this.extensions[key] = { state, source: 'ACK' };
      }
    } else if (cmd === 'P1_ON' || cmd === 'P1_OFF') {
      const requiredAck = expectedPumpAck(cmd);
      if (detail === requiredAck) {
        const state = cmd === 'P1_ON' ? 'ON' : 'OFF';
        this.extensions.P1 = {
          state,
          source: 'ACK',
          ackAt: now,
          lastConfirmedState: state,
          lastConfirmedAt: now,
        };
      }
    }
  }

  markCommandOutputsUncertain(cmd) {
    if (cmd && cmd.startsWith('DO')) {
      const match = cmd.match(/^(DO[1-8])_/);
      if (match) {
        const key = match[1];
        this.outputs[key] = { state: 'UNCERTAIN', source: 'NONE' };
      }
    } else if (cmd && (cmd.startsWith('V9') || cmd.startsWith('V10'))) {
      const match = cmd.match(/^(V9|V10)_/);
      if (match) {
        const key = match[1];
        this.extensions[key] = { state: 'UNCERTAIN', source: 'NONE' };
      }
    } else if (cmd === 'P1_ON' || cmd === 'P1_OFF') {
      const prev = this.extensions.P1 || {};
      this.extensions.P1 = {
        state: 'UNCERTAIN',
        source: 'NONE',
        ackAt: null,
        lastConfirmedState: prev.lastConfirmedState || null,
        lastConfirmedAt: prev.lastConfirmedAt || null,
      };
    }
  }

  expireStalePumpState(now = Date.now()) {
    const maxAgeMs = this.config?.pump?.stateMaxAgeMs;
    this.extensions.P1 = normalizePumpState(this.extensions.P1, maxAgeMs, now);
    return this.extensions.P1;
  }

  /**
   * Syncs hardware output state to farm-scoped RTDB path
   */
  async syncHardwareState(farmId, deviceId) {
    this.expireStalePumpState();
    const statePath = `farms/${farmId}/hardware/${deviceId}/state`;
    try {
      await this.db.ref(statePath).set({
        outputs: this.outputs,
        extensions: this.extensions,
        stateObservedAt: this.stateObservedAt,
        lastValidSnapshotAt: this.lastValidSnapshotAt,
        requiresStatusRefresh: this.requiresStatusRefresh,
      });
    } catch (err) {
      console.error('[MqttBridge] Error syncing state to RTDB:', err.message);
    }
  }

  /**
   * Records diagnostic log entry into RTDB without credentials
   */
  async recordDiagnostic(farmId, deviceId, type, message) {
    const diagPath = `farms/${farmId}/hardware/${deviceId}/diagnostics`;
    const entry = {
      id: Math.random().toString(36).substring(2, 9),
      timestamp: Date.now(),
      type,
      message,
    };

    try {
      const snap = await this.db.ref(diagPath).get();
      const currentList = snap.exists() ? snap.val() : [];
      const updatedList = [entry, ...(Array.isArray(currentList) ? currentList : [])].slice(0, 50);
      await this.db.ref(diagPath).set(updatedList);
    } catch {
      // Diagnostic write failure should never crash the process
    }
  }

  stop() {
    if (this.client) {
      try {
        this.client.end(true);
      } catch {}
      this.client = null;
    }
    this.isConnected = false;
  }
}

module.exports = MqttBridge;
module.exports.normalizePumpState = normalizePumpState;
