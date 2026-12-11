const crypto = require('crypto');
const config = require('./config');

const ALLOWED_STAGE_B_COMMANDS = [
  'STATUS',
  'DO1_ON',
  'DO1_OFF',
  'DO2_ON',
  'DO2_OFF',
  'DO3_ON',
  'DO3_OFF',
  'DO4_ON',
  'DO4_OFF',
  'DO5_ON',
  'DO5_OFF',
  'DO6_ON',
  'DO6_OFF',
  'DO7_ON',
  'DO7_OFF',
  'DO8_ON',
  'DO8_OFF',
  'V9_ON',
  'V9_OFF',
  'V10_ON',
  'V10_OFF',
  'P1_ON',
  'P1_OFF',
];

const RECOGNIZED_FARM_ROLES = ['owner', 'admin', 'member', 'worker'];
const PUMP_CONTROL_ROLES = ['owner', 'admin'];

function isPumpCommand(command) {
  return command === 'P1_ON' || command === 'P1_OFF';
}

function generateUUID() {
  if (crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

class CommandService {
  constructor(bridge, db, options = {}) {
    this.bridge = bridge;
    this.db = db;
    this.config = options.config || config;
    this.settlingUntil = 0;
    this.activeInFlightLocks = new Map();
    this.activeSensorLocks = new Map();
    this.lastSensorReadByNode = new Map();
    this.pendingSensorPreemptors = new Map();
  }

  async preemptPendingSensorRead(farmId) {
    const cancel = this.pendingSensorPreemptors.get(farmId);
    if (cancel) {
      await cancel();
    }
  }

  hasPendingActuatorForFarm(farmId) {
    const now = Date.now();
    for (const [lockKey, memLock] of this.activeInFlightLocks.entries()) {
      if (lockKey.startsWith(`${farmId}:`) && memLock && memLock.active && now - memLock.claimedAt < 8500) {
        return memLock.requestId;
      }
    }
    return null;
  }

  /**
   * Verify server-side farm membership.
   * Scopes API access by farm membership.
   * Only explicit, active trusted memberships with recognized roles are authorized.
   * User-editable profile fields and malformed/inactive records are strictly rejected.
   */
  async getFarmMembership(farmId, uid) {
    if (!farmId || !uid) return null;

    // Check explicit membership record at /farms/{farmId}/members/{uid}
    const memberRef = this.db.ref(`farms/${farmId}/members/${uid}`);
    const snap = await memberRef.get();
    if (!snap.exists()) {
      return null;
    }

    const data = snap.val();
    if (!data || typeof data !== 'object') return null;

    // Explicit active: true required
    if (data.active !== true) {
      return null;
    }

    // Recognized roles required
    if (!RECOGNIZED_FARM_ROLES.includes(data.role)) {
      return null;
    }

    return data;
  }

  async verifyFarmPermission(farmId, uid, allowedRoles = RECOGNIZED_FARM_ROLES) {
    const membership = await this.getFarmMembership(farmId, uid);
    if (!membership) return false;
    return allowedRoles.includes(membership.role);
  }

  /**
   * Atomic in-flight request lock claim.
   * Enforces one in-flight request per Home device.
   */
  async acquireInFlightLock(farmId, deviceId, requestId, command) {
    const lockKey = `${farmId}:${deviceId}`;
    const memLock = this.activeInFlightLocks.get(lockKey);
    const now = Date.now();

    if (memLock && memLock.active && memLock.requestId !== requestId && now - memLock.claimedAt < 8500) {
      return {
        acquired: false,
        reason: 'Another command is currently in-flight',
        activeRequestId: memLock.requestId,
      };
    }

    const lockPath = `farms/${farmId}/hardware/${deviceId}/inFlightLock`;
    const lockRef = this.db.ref(lockPath);

    const snap = await lockRef.get();

    if (snap.exists()) {
      const currentLock = snap.val();
      // If a lock exists and is less than 8.5 seconds old, another request is in flight
      if (currentLock && currentLock.active && currentLock.requestId !== requestId) {
        if (now - currentLock.claimedAt < 8500) {
          return {
            acquired: false,
            reason: 'Another command is currently in-flight',
            activeRequestId: currentLock.requestId,
          };
        } else {
          // Abandoned lock (>8.5s): Previous command timed out or crashed without confirmation.
          // Require deliberate STATUS refresh before permitting actuator actions.
          this.bridge.requiresStatusRefresh = true;
        }
      }
    }

    this.activeInFlightLocks.set(lockKey, {
      active: true,
      requestId,
      command,
      claimedAt: now,
    });

    // Claim lock
    await lockRef.set({
      active: true,
      requestId,
      command,
      claimedAt: now,
    });

    return { acquired: true };
  }

  async releaseInFlightLock(farmId, deviceId, requestId) {
    const lockKey = `${farmId}:${deviceId}`;
    const memLock = this.activeInFlightLocks.get(lockKey);
    if (!requestId || (memLock && memLock.requestId === requestId)) {
      this.activeInFlightLocks.delete(lockKey);
    }

    const lockPath = `farms/${farmId}/hardware/${deviceId}/inFlightLock`;
    const lockRef = this.db.ref(lockPath);
    const snap = await lockRef.get();

    if (snap.exists()) {
      const current = snap.val();
      if (!requestId || current.requestId === requestId) {
        await lockRef.set({ active: false, releasedAt: Date.now() });
      }
    }
  }

  /**
   * Executes a command through the bridge.
   * Strictly enforces all Stage B constraints.
   */
  async executeCommand({ farmId, deviceId, command, user, clientRequestId, expiresAt: clientExpiresAt }) {
    // 0. Synchronous in-memory lock check to prevent microtask race conditions
    const lockKey = `${farmId}:${deviceId}`;
    const memLock = this.activeInFlightLocks.get(lockKey);
    const now = Date.now();
    if (memLock && memLock.active && memLock.requestId !== clientRequestId && now - memLock.claimedAt < 8500) {
      return {
        status: 409,
        error: 'IN_FLIGHT_CONFLICT',
        message: 'Another command is currently in-flight',
        activeRequestId: memLock.requestId,
      };
    }

    const assignedRequestId = clientRequestId || generateUUID();
    const lockEntry = {
      active: true,
      requestId: assignedRequestId,
      command,
      claimedAt: now,
    };
    // Synchronously reserve the slot immediately so concurrent commands/sensors see it
    this.activeInFlightLocks.set(lockKey, lockEntry);

    // Pre-register resolver slot so replies arriving during setup are captured
    let earlyReply = null;
    this.bridge.pendingResolvers.set(assignedRequestId, (json) => {
      earlyReply = json;
    });

    const releaseSlot = () => {
      this.bridge.pendingResolvers.delete(assignedRequestId);
      const current = this.activeInFlightLocks.get(lockKey);
      if (current && current.requestId === assignedRequestId) {
        this.activeInFlightLocks.delete(lockKey);
      }
    };

    // 1. Check if Stage B is enabled
    if (!this.config.enableCommandStageB) {
      releaseSlot();
      return {
        status: 403,
        error: 'STAGE_B_DISABLED',
        message: 'Stage B command prototype is currently disabled in read-only bridge mode. Awaiting approval.',
      };
    }

    // 2. Validate farm permission (members/workers allowed for valves/STATUS; owner/admin only for P1)
    const membership = await this.getFarmMembership(farmId, user.uid);
    if (!membership) {
      releaseSlot();
      return {
        status: 403,
        error: 'FORBIDDEN',
        message: `User ${user.uid} is not authorized for farm ${farmId}`,
      };
    }

    if (isPumpCommand(command) && !PUMP_CONTROL_ROLES.includes(membership.role)) {
      releaseSlot();
      return {
        status: 403,
        error: 'FORBIDDEN',
        message: `Pump control (P1) requires owner or admin role. User ${user.uid} has role "${membership.role}".`,
      };
    }

    // 3. Command whitelist
    if (!ALLOWED_STAGE_B_COMMANDS.includes(command)) {
      releaseSlot();
      return {
        status: 400,
        error: 'INVALID_COMMAND',
        message: `Command "${command}" is not allowed in Stage B prototype. Only ${ALLOWED_STAGE_B_COMMANDS.join(', ')} are enabled.`,
      };
    }

    // 4. Prevent duplicate request ID
    const requestId = assignedRequestId;
    const reqPath = `farms/${farmId}/hardware/${deviceId}/requests/${requestId}`;
    const reqSnap = await this.db.ref(reqPath).get();
    if (reqSnap.exists()) {
      releaseSlot();
      return {
        status: 409,
        error: 'DUPLICATE_REQUEST_ID',
        message: `Request ID ${requestId} has already been submitted. Re-publishing rejected.`,
      };
    }

    // 5. Preliminary expiry check before holding (re-evaluated right before publish if held)
    if (clientExpiresAt && clientExpiresAt <= Date.now()) {
      releaseSlot();
      return {
        status: 400,
        error: 'EXPIRED_REQUEST',
        message: 'Request expiresAt timestamp is already in the past.',
      };
    }

    // 6. Actuator safeguards: Deliberate STATUS required on startup or after uncertain outcomes
    if (this.bridge.requiresStatusRefresh && command !== 'STATUS') {
      releaseSlot();
      return {
        status: 400,
        error: 'STATUS_REFRESH_REQUIRED',
        message: 'A successful STATUS refresh is required before issuing an actuator command.',
      };
    }

    // 7. Server-side topic mapping (Never trust client-supplied topics)
    const mapping = this.config.getDeviceMapping(farmId, deviceId);
    if (!mapping) {
      releaseSlot();
      return {
        status: 404,
        error: 'DEVICE_NOT_FOUND',
        message: `No server-side topic mapping for farm "${farmId}" device "${deviceId}"`,
      };
    }

    // 8. Check MQTT connection
    if (!this.bridge.isConnected || !this.bridge.client) {
      releaseSlot();
      return {
        status: 503,
        error: 'MQTT_DISCONNECTED',
        message: 'Backend is currently disconnected from the EMQX broker. Command rejected.',
      };
    }

    // 8b. Hold (never drop, never retry) if a sensor read is currently in flight on Home
    let heldForSensor = false;
    const activeSensor = this.activeSensorLocks.get(farmId);
    if (activeSensor && activeSensor.active && activeSensor.waitPromise) {
      heldForSensor = true;
      const holdStart = Date.now();
      const maxHoldMs = this.config?.timing?.sensorHoldMaxMs ?? 6000;

      await this.bridge.recordDiagnostic(
        farmId,
        deviceId,
        'info',
        `[Actuator Hold] Holding cmd="${command}" id="${requestId}" until sensor "${activeSensor.requestId}" resolves or max ${maxHoldMs}ms`
      );

      let holdTimer = null;
      const outcome = await Promise.race([
        activeSensor.waitPromise.then(() => 'sensor_done'),
        new Promise((r) => {
          holdTimer = setTimeout(() => r('hold_expired'), maxHoldMs);
        }),
      ]);
      if (holdTimer) {
        clearTimeout(holdTimer);
      }

      if (outcome === 'hold_expired') {
        await this.bridge.recordDiagnostic(
          farmId,
          deviceId,
          'warn',
          `[Actuator Hold Expired] cmd="${command}" id="${requestId}" proceeding after ${maxHoldMs}ms`
        );
        await this.preemptPendingSensorRead(farmId);
      } else {
        const settlingRemaining = this.settlingUntil - Date.now();
        const remainingHoldBudget = Math.max(0, maxHoldMs - (Date.now() - holdStart));
        const waitMs = Math.min(settlingRemaining, remainingHoldBudget);
        if (waitMs > 0) {
          await new Promise((r) => setTimeout(r, waitMs));
        }
      }

      lockEntry.claimedAt = Date.now();

      if (!this.bridge.isConnected || !this.bridge.client) {
        releaseSlot();
        return {
          status: 503,
          error: 'MQTT_DISCONNECTED',
          message: 'Backend is currently disconnected from the EMQX broker. Command rejected.',
        };
      }
    }

    // Generate payload with fresh issuedAt/TTL right before publishing once
    const issuedAt = Date.now();
    let expiresAt = clientExpiresAt || issuedAt + this.config.timing.commandTtlMs;

    if (expiresAt <= issuedAt) {
      releaseSlot();
      return {
        status: 400,
        error: 'EXPIRED_REQUEST',
        message: heldForSensor
          ? 'Request expiresAt timestamp expired while holding for in-flight sensor read.'
          : 'Request expiresAt timestamp is already in the past.',
      };
    }

    if (expiresAt - issuedAt > 15000) {
      expiresAt = issuedAt + 15000; // Cap at max 15000 ms limit
    }

    // 9. Check 1-second settling interval (when not already waited out during sensor hold)
    if (!heldForSensor && issuedAt < this.settlingUntil) {
      releaseSlot();
      const remainingMs = this.settlingUntil - issuedAt;
      return {
        status: 429,
        error: 'SETTLING_ACTIVE',
        message: `Settling interval active. Please wait ${Math.ceil(remainingMs / 100) / 10}s before next request.`,
      };
    }

    // 8. Enforce durable RTDB in-flight lock
    const lockResult = await this.acquireInFlightLock(farmId, deviceId, requestId, command);
    if (!lockResult.acquired) {
      releaseSlot();
      return {
        status: 409,
        error: 'IN_FLIGHT_CONFLICT',
        message: lockResult.reason,
        activeRequestId: lockResult.activeRequestId,
      };
    }

    // 10. Persist initial request record in RTDB
    const payload = {
      id: requestId,
      command,
      issuedAt,
      expiresAt,
    };

    await this.db.ref(reqPath).set({
      id: requestId,
      command,
      requestedBy: user.uid,
      userEmail: user.email || '',
      issuedAt,
      expiresAt,
      status: 'published',
      publishedAt: issuedAt,
    });

    await this.bridge.recordDiagnostic(
      farmId,
      deviceId,
      'tx',
      `[Stage B Publish] cmd="${command}" id="${requestId}" -> ${mapping.cmdTopic}`
    );

    // 11. Publish to MQTT (QoS 0, retain false, no queueing)
    return new Promise((resolve) => {
      let timeoutHandle = null;

      const cleanup = () => {
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
          timeoutHandle = null;
        }
        this.bridge.pendingResolvers.delete(requestId);
        this.settlingUntil = Date.now() + this.config.timing.settlingIntervalMs;
        this.releaseInFlightLock(farmId, deviceId, requestId);
      };

      if (earlyReply) {
        cleanup();
        this.bridge.expireStalePumpState();
        return resolve({
          status: 200,
          data: {
            requestId,
            command,
            result: earlyReply.result,
            detail: earlyReply.detail || '',
            resultReceivedAt: Date.now(),
            outputs: this.bridge.outputs,
            extensions: this.bridge.extensions,
            requiresStatusRefresh: this.bridge.requiresStatusRefresh,
          },
        });
      }

      // Register promise resolver for matching non-empty response ID
      this.bridge.pendingResolvers.set(requestId, async (jsonResult) => {
        cleanup();
        this.bridge.expireStalePumpState();
        resolve({
          status: 200,
          data: {
            requestId,
            command,
            result: jsonResult.result,
            detail: jsonResult.detail || '',
            resultReceivedAt: Date.now(),
            outputs: this.bridge.outputs,
            extensions: this.bridge.extensions,
            requiresStatusRefresh: this.bridge.requiresStatusRefresh,
          },
        });
      });

      // 8-second local timeout
      timeoutHandle = setTimeout(async () => {
        cleanup();

        const timeoutOutcome = {
          command,
          result: 'unconfirmed',
          detail: 'Local UI timeout (8s expired without matching reply from controller)',
          timestamp: Date.now(),
          id: requestId,
        };

        // If actuator command timed out, mark affected channel uncertain
        if (command !== 'STATUS') {
          this.bridge.markCommandOutputsUncertain(command);
          this.bridge.requiresStatusRefresh = true;
          await this.bridge.syncHardwareState(farmId, deviceId);
        }

        // Update RTDB record
        await this.db.ref(reqPath).update({
          status: 'timeout',
          result: 'unconfirmed',
          detail: timeoutOutcome.detail,
          resultReceivedAt: timeoutOutcome.timestamp,
        });

        await this.bridge.recordDiagnostic(
          farmId,
          deviceId,
          'warn',
          `[Stage B Timeout] cmd="${command}" id="${requestId}" result="unconfirmed"`
        );

        resolve({
          status: 200,
          data: {
            requestId,
            command,
            result: 'unconfirmed',
            detail: timeoutOutcome.detail,
            resultReceivedAt: timeoutOutcome.timestamp,
          },
        });
      }, this.config.timing.timeoutMs);

      // Publish plain JSON via bridge method (enforces Stage B enabled guard)
      this.bridge.publishCommand(
        mapping.cmdTopic,
        JSON.stringify(payload),
        { qos: 0, retain: false },
        async (err) => {
          if (err) {
            cleanup();
            await this.db.ref(reqPath).update({
              status: 'publish_error',
              error: err.message,
            });
            resolve({
              status: 500,
              error: 'PUBLISH_FAILED',
              message: `Failed to publish command to MQTT: ${err.message}`,
            });
          }
        }
      );
    });
  }

  /**
   * Explicit single-node sensor read (1..7).
   * - Farm membership required (any active member).
   * - Never blocks actuator commands; rejected if an actuator command is pending.
   * - At most 1 sensor read in flight per farm; rate-limited per node (default 10 s).
   * - Does NOT check or modify requiresStatusRefresh, outputs, or extensions.
   */
  async executeSensorRead({ farmId, deviceId = 'home01', nodeId, user, clientRequestId, expiresAt: clientExpiresAt }) {
    // 1. Check if Stage B is enabled
    if (!this.config.enableCommandStageB) {
      return {
        status: 403,
        error: 'STAGE_B_DISABLED',
        message: 'Stage B command prototype is currently disabled in read-only bridge mode. Awaiting approval.',
      };
    }

    // 2. Validate farm membership (any active member may read sensors)
    const membership = await this.getFarmMembership(farmId, user.uid);
    if (!membership) {
      return {
        status: 403,
        error: 'FORBIDDEN',
        message: `User ${user.uid} is not authorized for farm ${farmId}`,
      };
    }

    // 3. Validate node ID (strict integer 1..7)
    const maxNodes = this.config?.sensors?.nodeCount || 7;
    const parsedNode = typeof nodeId === 'number'
      ? (Number.isInteger(nodeId) ? nodeId : NaN)
      : (/^\d+$/.test(String(nodeId || '').trim()) ? parseInt(String(nodeId).trim(), 10) : NaN);

    if (!Number.isInteger(parsedNode) || parsedNode < 1 || parsedNode > maxNodes) {
      return {
        status: 400,
        error: 'INVALID_NODE',
        message: `Node ID must be an integer between 1 and ${maxNodes}.`,
      };
    }

    const now = Date.now();

    // 4. Reject if an actuator/STATUS command is currently pending for this farm
    const pendingActuatorId = this.hasPendingActuatorForFarm(farmId);
    if (pendingActuatorId) {
      return {
        status: 409,
        error: 'ACTUATOR_PENDING',
        message: 'An actuator or STATUS command is currently pending for this farm; sensor read rejected.',
        activeRequestId: pendingActuatorId,
      };
    }

    // Also check durable RTDB lock for actuator activity
    const lockPath = `farms/${farmId}/hardware/${deviceId}/inFlightLock`;
    const lockSnap = await this.db.ref(lockPath).get();
    if (lockSnap.exists()) {
      const currentLock = lockSnap.val();
      if (currentLock && currentLock.active && now - currentLock.claimedAt < 8500) {
        return {
          status: 409,
          error: 'ACTUATOR_PENDING',
          message: 'An actuator or STATUS command is currently pending for this farm; sensor read rejected.',
          activeRequestId: currentLock.requestId,
        };
      }
    }

    // 5. At most one sensor read in flight per farm
    const activeSensor = this.activeSensorLocks.get(farmId);
    if (activeSensor && activeSensor.active && now - activeSensor.claimedAt < 8500) {
      return {
        status: 409,
        error: 'SENSOR_READ_IN_FLIGHT',
        message: 'Another sensor read is already in flight for this farm.',
        activeRequestId: activeSensor.requestId,
      };
    }

    // 6. Rate limit: 1 read per node per 10 s (configurable)
    const rateLimitMs = this.config?.sensors?.rateLimitMs ?? 10000;
    const rateKey = `${farmId}:${parsedNode}`;
    const lastReadAt = this.lastSensorReadByNode.get(rateKey);
    if (lastReadAt !== undefined && now - lastReadAt < rateLimitMs) {
      const retryAfterMs = rateLimitMs - (now - lastReadAt);
      return {
        status: 429,
        error: 'RATE_LIMITED',
        message: `Rate limit active for node ${parsedNode}. Wait ${Math.ceil(retryAfterMs / 1000)}s before reading again.`,
        retryAfterMs,
      };
    }

    // 7. Reserve in-flight sensor slot synchronously
    const requestId = clientRequestId || generateUUID();
    let notifySensorDone = () => {};
    const waitPromise = new Promise((res) => {
      notifySensorDone = res;
    });
    this.activeSensorLocks.set(farmId, {
      active: true,
      requestId,
      node: parsedNode,
      claimedAt: now,
      waitPromise,
    });

    const releaseSensorSlot = () => {
      this.bridge.pendingSensorResolvers.delete(requestId);
      this.pendingSensorPreemptors.delete(farmId);
      const cur = this.activeSensorLocks.get(farmId);
      if (cur && cur.requestId === requestId) {
        this.activeSensorLocks.delete(farmId);
      }
      notifySensorDone();
    };

    // 8. Prevent duplicate request ID
    const reqPath = `farms/${farmId}/hardware/${deviceId}/requests/${requestId}`;
    const reqSnap = await this.db.ref(reqPath).get();
    if (reqSnap.exists()) {
      releaseSensorSlot();
      return {
        status: 409,
        error: 'DUPLICATE_REQUEST_ID',
        message: `Request ID ${requestId} has already been submitted. Re-publishing rejected.`,
      };
    }

    // 9. Validate TTL (max 15000 ms)
    const issuedAt = Date.now();
    let expiresAt = clientExpiresAt || issuedAt + this.config.timing.commandTtlMs;
    if (expiresAt <= issuedAt) {
      releaseSensorSlot();
      return {
        status: 400,
        error: 'EXPIRED_REQUEST',
        message: 'Request expiresAt timestamp is already in the past.',
      };
    }
    if (expiresAt - issuedAt > 15000) {
      expiresAt = issuedAt + 15000;
    }

    // 10. Server-side topic mapping
    const mapping = this.config.getDeviceMapping(farmId, deviceId);
    if (!mapping) {
      releaseSensorSlot();
      return {
        status: 404,
        error: 'DEVICE_NOT_FOUND',
        message: `No server-side topic mapping for farm "${farmId}" device "${deviceId}"`,
      };
    }

    // 11. Check MQTT connection
    if (!this.bridge.isConnected || !this.bridge.client) {
      releaseSensorSlot();
      return {
        status: 503,
        error: 'MQTT_DISCONNECTED',
        message: 'Backend is currently disconnected from the EMQX broker. Sensor read rejected.',
      };
    }

    // 12. Respect 1-second radio settling window (without blocking actuators)
    if (issuedAt < this.settlingUntil) {
      releaseSensorSlot();
      const remainingMs = this.settlingUntil - issuedAt;
      return {
        status: 429,
        error: 'SETTLING_ACTIVE',
        message: `Settling interval active. Please wait ${Math.ceil(remainingMs / 100) / 10}s before next request.`,
      };
    }

    // Record per-node rate-limit timestamp once accepted for publish
    this.lastSensorReadByNode.set(rateKey, issuedAt);

    const command = `SENSOR_${parsedNode}`;
    const payload = {
      id: requestId,
      command,
      issuedAt,
      expiresAt,
    };

    await this.db.ref(reqPath).set({
      id: requestId,
      command,
      node: parsedNode,
      requestedBy: user.uid,
      userEmail: user.email || '',
      issuedAt,
      expiresAt,
      status: 'published',
      publishedAt: issuedAt,
    });

    await this.bridge.recordDiagnostic(
      farmId,
      deviceId,
      'tx',
      `[Sensor Read Publish] cmd="${command}" id="${requestId}" -> ${mapping.cmdTopic}`
    );

    return new Promise((resolve) => {
      let timeoutHandle = null;
      let settled = false;

      const cleanup = (updateSettling = true) => {
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
          timeoutHandle = null;
        }
        if (updateSettling) {
          this.settlingUntil = Date.now() + this.config.timing.settlingIntervalMs;
        }
        releaseSensorSlot();
      };

      this.pendingSensorPreemptors.set(farmId, async () => {
        if (settled) return;
        settled = true;
        this.bridge.markSensorRequestIgnored(requestId);
        cleanup(false);
        const preemptTime = Date.now();
        const detail = 'Sensor read hold expired while higher-priority command waited; no auto-retry';
        const sensorRecord = await this.bridge.recordSensorOutcome(
          farmId,
          parsedNode,
          { kind: 'unconfirmed', detail },
          preemptTime
        );
        await this.db.ref(reqPath).update({
          status: 'timeout',
          result: 'unconfirmed',
          detail,
          resultReceivedAt: preemptTime,
        });
        resolve({
          status: 200,
          data: {
            requestId,
            command,
            node: parsedNode,
            result: 'unconfirmed',
            detail,
            resultReceivedAt: preemptTime,
            sensor: sensorRecord,
          },
        });
      });

      this.bridge.pendingSensorResolvers.set(requestId, {
        expectedNode: parsedNode,
        resolve: (outcome) => {
          if (settled) return;
          settled = true;
          cleanup(true);
          resolve({
            status: 200,
            data: {
              requestId,
              command,
              node: parsedNode,
              result: outcome.result,
              detail: outcome.detail || '',
              resultReceivedAt: Date.now(),
              sensor: outcome.sensor || null,
            },
          });
        },
      });

      timeoutHandle = setTimeout(async () => {
        if (settled) return;
        settled = true;
        this.bridge.markSensorRequestIgnored(requestId);
        cleanup(true);

        const ts = Date.now();
        const detail = 'Sensor read timeout (no matching reply from controller; no auto-retry)';
        const sensorRecord = await this.bridge.recordSensorOutcome(
          farmId,
          parsedNode,
          { kind: 'unconfirmed', detail },
          ts
        );

        await this.db.ref(reqPath).update({
          status: 'timeout',
          result: 'unconfirmed',
          detail,
          resultReceivedAt: ts,
        });

        await this.bridge.recordDiagnostic(
          farmId,
          deviceId,
          'warn',
          `[Sensor Read Timeout] cmd="${command}" id="${requestId}" result="unconfirmed"`
        );

        resolve({
          status: 200,
          data: {
            requestId,
            command,
            node: parsedNode,
            result: 'unconfirmed',
            detail,
            resultReceivedAt: ts,
            sensor: sensorRecord,
          },
        });
      }, this.config.timing.timeoutMs);

      this.bridge.publishCommand(
        mapping.cmdTopic,
        JSON.stringify(payload),
        { qos: 0, retain: false },
        async (err) => {
          if (err && !settled) {
            settled = true;
            cleanup(true);
            await this.db.ref(reqPath).update({
              status: 'publish_error',
              error: err.message,
            });
            resolve({
              status: 500,
              error: 'PUBLISH_FAILED',
              message: `Failed to publish sensor read to MQTT: ${err.message}`,
            });
          }
        }
      );
    });
  }

  /**
   * Request outcome lookup endpoint
   */
  async getRequestOutcome(farmId, deviceId, requestId, user) {
    const isAuthorized = await this.verifyFarmPermission(farmId, user.uid);
    if (!isAuthorized) {
      return {
        status: 403,
        error: 'FORBIDDEN',
        message: `User ${user.uid} is not authorized for farm ${farmId}`,
      };
    }

    const reqPath = `farms/${farmId}/hardware/${deviceId}/requests/${requestId}`;
    const snap = await this.db.ref(reqPath).get();

    if (!snap.exists()) {
      return {
        status: 404,
        error: 'NOT_FOUND',
        message: `Request ID ${requestId} was not found for farm ${farmId}`,
      };
    }

    return {
      status: 200,
      data: snap.val(),
    };
  }
}

module.exports = {
  CommandService,
  ALLOWED_STAGE_B_COMMANDS,
};
