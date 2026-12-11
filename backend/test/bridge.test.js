process.env.NODE_ENV = 'test';
process.env.FIREBASE_USE_MOCK = 'true';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { MockRealtimeDb, MockAuth, initFirebaseAdmin, parseServiceAccountJson } = require('../src/firebaseAdmin');
const MqttBridge = require('../src/mqttBridge');
const { CommandService } = require('../src/commandService');
const { createApp } = require('../src/server');

// Mock MQTT Client
class MockMqttClient {
  constructor() {
    this.published = [];
    this.subscriptions = new Set();
    this.handlers = {};
    this.connected = true;
  }

  on(event, handler) {
    this.handlers[event] = handler;
  }

  subscribe(topic, opts, callback) {
    this.subscriptions.add(topic);
    if (callback) callback(null);
  }

  publish(topic, message, opts, callback) {
    if (!this.connected) {
      if (callback) callback(new Error('MQTT client disconnected'));
      return;
    }
    this.published.push({ topic, message: message.toString(), opts });
    if (callback) callback(null);
  }

  async simulateIncoming(topic, payload, options = {}) {
    if (this.handlers['message']) {
      const packet = { retain: !!options.retain };
      await this.handlers['message'](topic, Buffer.from(payload), packet);
    }
  }

  end(force) {
    this.connected = false;
  }
}

// Helper to create test harness
function createTestHarness(customConfig = {}) {
  const db = new MockRealtimeDb();
  const auth = new MockAuth();
  const mockMqtt = new MockMqttClient();

  const testConfig = {
    port: 3001,
    nodeEnv: 'test',
    enableCommandStageB: customConfig.enableCommandStageB !== undefined ? customConfig.enableCommandStageB : true,
    mqtt: {
      url: 'mqtts://mock:8883',
      username: 'test_user',
      password: 'test_password',
      rejectUnauthorized: true,
      clean: true,
    },
    timing: {
      timeoutMs: 1500, // short timeout for testing
      commandTtlMs: 5000,
      settlingIntervalMs: 200,
      sensorHoldMaxMs: 6000,
    },
    pump: {
      stateMaxAgeMs: 1800000,
    },
    sensors: {
      nodeCount: 7,
      rateLimitMs: 10000,
      staleAgeSeconds: 120,
    },
    deviceMap: {
      home01: {
        farmId: 'home01',
        deviceId: 'home01',
        cmdTopic: 'farm/home01/cmd',
        replyTopic: 'farm/home01/reply',
        connTopic: 'farm/home01/connection',
      },
    },
    getDeviceMapping(farmId, deviceId) {
      return this.deviceMap[deviceId || farmId || 'home01'] || null;
    },
    ...customConfig,
  };

  const bridge = new MqttBridge({ config: testConfig, db });
  bridge.client = mockMqtt;
  bridge.isConnected = true;

  mockMqtt.on('message', async (topic, payload, packet) => {
    await bridge.handleMessage(topic, payload.toString().trim(), packet);
  });

  const commandService = new CommandService(bridge, db, { config: testConfig });

  return { db, auth, mockMqtt, bridge, commandService, testConfig };
}

// ─────────────────────────────────────────────────────────────
// Test Suite
// ─────────────────────────────────────────────────────────────

test('1. Invalid token and unauthorised farm', async () => {
  const { commandService, auth, db } = createTestHarness();

  // Test invalid token via auth
  await assert.rejects(
    async () => {
      await auth.verifyIdToken('invalid');
    },
    { message: /Invalid Firebase token/ }
  );

  // Authorised user on home01
  const authorizedUser = await auth.verifyIdToken('mock-farmer-token');
  // Seed farm permissions in DB
  await db.ref('farms/private_farm_42/members/user_farmer_01').set({ role: 'owner', active: true });

  // Check valid permission
  const hasAccess = await commandService.verifyFarmPermission('private_farm_42', authorizedUser.uid);
  assert.equal(hasAccess, true, 'User should be authorized for private_farm_42');

  // Check unauthorized farm
  const unauthorizedUser = await auth.verifyIdToken('mock-unauthorized-token');
  const hasNoAccess = await commandService.verifyFarmPermission('private_farm_42', unauthorizedUser.uid);
  assert.equal(hasNoAccess, false, 'Unauthorized user should be rejected');

  // Verify executeCommand rejects unauthorized farm
  const result = await commandService.executeCommand({
    farmId: 'private_farm_42',
    deviceId: 'home01',
    command: 'STATUS',
    user: unauthorizedUser,
  });
  assert.equal(result.status, 403);
  assert.equal(result.error, 'FORBIDDEN');
});

test('2. Two simultaneous commands blocked by atomic in-flight lock', async () => {
  const { commandService, mockMqtt, db } = createTestHarness();
  const user = { uid: 'user_farmer_01', email: 'farmer@example.com' };

  // Setup permission
  await db.ref('farms/home01/members/user_farmer_01').set({ role: 'owner', active: true });

  // First command (in-flight)
  const promise1 = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'STATUS',
    user,
    clientRequestId: 'req-001',
  });

  // Second immediate command while req-001 is pending
  const result2 = await commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'DO1_ON',
    user,
    clientRequestId: 'req-002',
  });

  assert.equal(result2.status, 409, 'Second simultaneous command must return 409 conflict');
  assert.equal(result2.error, 'IN_FLIGHT_CONFLICT');
  assert.equal(result2.activeRequestId, 'req-001');

  // Finish first command by simulating reply
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-001',
      command: 'STATUS',
      result: 'status_received',
      detail: 'STATUS,MAIN,DO1=OFF,DO2=OFF,DO3=OFF,DO4=OFF,DO5=OFF,DO6=OFF,DO7=OFF,DO8=OFF',
    })
  );

  const result1 = await promise1;
  assert.equal(result1.status, 200);
  assert.equal(result1.data.result, 'status_received');
});

test('3. Repeated request ID is rejected', async () => {
  const { commandService, db } = createTestHarness();
  const user = { uid: 'user_farmer_01', email: 'farmer@example.com' };
  await db.ref('farms/home01/members/user_farmer_01').set({ role: 'owner', active: true });

  // Pre-seed an existing request record
  await db.ref('farms/home01/hardware/home01/requests/req-already-done').set({
    id: 'req-already-done',
    command: 'DO1_ON',
    status: 'acknowledged',
  });

  const result = await commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'DO1_ON',
    user,
    clientRequestId: 'req-already-done',
  });

  assert.equal(result.status, 409, 'Duplicate request ID must be rejected');
  assert.equal(result.error, 'DUPLICATE_REQUEST_ID');
});

test('4. Expired request is rejected', async () => {
  const { commandService, db } = createTestHarness();
  const user = { uid: 'user_farmer_01', email: 'farmer@example.com' };
  await db.ref('farms/home01/members/user_farmer_01').set({ role: 'owner', active: true });

  const result = await commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'DO1_ON',
    user,
    expiresAt: Date.now() - 5000, // expired 5 seconds ago
  });

  assert.equal(result.status, 400);
  assert.equal(result.error, 'EXPIRED_REQUEST');
});

test('5. MQTT disconnected rejects publishing with 503', async () => {
  const { commandService, bridge, db } = createTestHarness();
  const user = { uid: 'user_farmer_01', email: 'farmer@example.com' };
  await db.ref('farms/home01/members/user_farmer_01').set({ role: 'owner', active: true });

  // Disconnect bridge
  bridge.isConnected = false;

  const result = await commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'STATUS',
    user,
  });

  assert.equal(result.status, 503, 'Must return 503 Service Unavailable when MQTT is disconnected');
  assert.equal(result.error, 'MQTT_DISCONNECTED');
});

test('6. Delayed or unrelated reply does not complete an active request', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness();
  const user = { uid: 'user_farmer_01', email: 'farmer@example.com' };
  await db.ref('farms/home01/members/user_farmer_01').set({ role: 'owner', active: true });

  // Simulate startup status already completed
  bridge.requiresStatusRefresh = false;

  const activePromise = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'DO1_ON',
    user,
    clientRequestId: 'req-live-101',
  });

  // Simulate an unrelated incoming message with a different ID
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-old-unrelated-999',
      command: 'DO1_OFF',
      result: 'acknowledged',
      detail: 'DO1=OFF',
    })
  );

  // Simulate unformatted debug reply
  await mockMqtt.simulateIncoming('farm/home01/reply', 'INFO: LoRa rssi=-82dBm');

  // Check that DO1 is NOT set to OFF (unrelated message didn't affect state)
  const stateSnap = await db.ref('farms/home01/hardware/home01/state').get();
  assert.notEqual(stateSnap.val()?.outputs?.DO1?.state, 'OFF');

  // Now simulate the correct matching response
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-live-101',
      command: 'DO1_ON',
      result: 'acknowledged',
      detail: 'DO1=ON',
    })
  );

  const result = await activePromise;
  assert.equal(result.status, 200);
  assert.equal(result.data.result, 'acknowledged');

  // State should now reflect ACK for DO1_ON
  const updatedStateSnap = await db.ref('farms/home01/hardware/home01/state').get();
  assert.equal(updatedStateSnap.val().outputs.DO1.state, 'ON');
  assert.equal(updatedStateSnap.val().outputs.DO1.source, 'ACK');
});

test('7. Stage A read-only mode rejects command publishing with 403', async () => {
  // Test with Stage B disabled (Default mode)
  const { commandService, db } = createTestHarness({ enableCommandStageB: false });
  const user = { uid: 'user_farmer_01', email: 'farmer@example.com' };
  await db.ref('farms/home01/members/user_farmer_01').set({ role: 'owner', active: true });

  const result = await commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'STATUS',
    user,
  });

  assert.equal(result.status, 403);
  assert.equal(result.error, 'STAGE_B_DISABLED');
});

test('8. Stage A mirrors raw STATUS and connection announcements to RTDB', async () => {
  const { bridge, mockMqtt, db } = createTestHarness({ enableCommandStageB: false });

  // 1. Connection announcement (retained)
  await mockMqtt.simulateIncoming('farm/home01/connection', 'online', { retain: true });
  const connSnap = await db.ref('farms/home01/hardware/home01/connection').get();
  assert.equal(connSnap.val().status, 'online');
  assert.equal(connSnap.val().isRetainedAnnouncement, true);

  // 1b. Non-retained connection announcement
  await mockMqtt.simulateIncoming('farm/home01/connection', 'online', { retain: false });
  const connSnap2 = await db.ref('farms/home01/hardware/home01/connection').get();
  assert.equal(connSnap2.val().isRetainedAnnouncement, false, 'Non-retained message must not be flagged as retained');

  // 2. Raw STATUS snapshot
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    'STATUS,MAIN,DO1=ON,DO2=OFF,DO3=OFF,DO4=OFF,DO5=OFF,DO6=OFF,DO7=OFF,DO8=OFF'
  );

  const stateSnap = await db.ref('farms/home01/hardware/home01/state').get();
  assert.equal(stateSnap.val().outputs.DO1.state, 'ON');
  assert.equal(stateSnap.val().outputs.DO1.source, 'STATUS');
  assert.equal(stateSnap.val().outputs.DO2.state, 'OFF');
  assert.equal(stateSnap.val().requiresStatusRefresh, false);
});

test('9. Stage A strictly blocks ALL command publishing including STATUS through all paths', async () => {
  const { commandService, bridge, mockMqtt, db } = createTestHarness({ enableCommandStageB: false });
  const user = { uid: 'user_farmer_01', email: 'farmer@example.com' };
  await db.ref('farms/home01/members/user_farmer_01').set({ role: 'owner', active: true });

  // 1. STATUS command via CommandService must be rejected
  const statusResult = await commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'STATUS',
    user,
  });
  assert.equal(statusResult.status, 403);
  assert.equal(statusResult.error, 'STAGE_B_DISABLED');

  // 2. Actuator command via CommandService must be rejected
  const actResult = await commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'DO1_ON',
    user,
  });
  assert.equal(actResult.status, 403);
  assert.equal(actResult.error, 'STAGE_B_DISABLED');

  // 3. Direct bridge.publishCommand must be rejected
  let publishErr = null;
  const didPublish = bridge.publishCommand('farm/home01/cmd', '{"command":"STATUS"}', {}, (err) => {
    publishErr = err;
  });
  assert.equal(didPublish, false);
  assert.match(publishErr.message, /Stage B is disabled/);

  // 4. Assert zero commands reached mock MQTT
  assert.equal(mockMqtt.published.length, 0, 'No MQTT publish should ever happen in Stage A');
});

test('10. Backend restart during a pending request causes no re-publish', async () => {
  // Shared DB representing persistent RTDB
  const sharedDb = new MockRealtimeDb();
  const user = { uid: 'user_farmer_01', email: 'farmer@example.com' };
  await sharedDb.ref('farms/home01/members/user_farmer_01').set({ role: 'owner', active: true });

  // 1. Instance 1 starts and publishes a command
  const harness1 = createTestHarness();
  harness1.db.store = sharedDb.store; // point to shared DB
  harness1.bridge.requiresStatusRefresh = false;

  const promise1 = harness1.commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'STATUS',
    user,
    clientRequestId: 'req-pending-crash-001',
  });
  await new Promise((r) => setTimeout(r, 10));

  // Verify Instance 1 published exactly 1 command
  assert.equal(harness1.mockMqtt.published.length, 1);

  // 2. Instance 1 "crashes" (abandoned before reply arrives)
  // 3. Instance 2 starts fresh, connected to the same shared DB
  const harness2 = createTestHarness();
  harness2.db.store = sharedDb.store;

  // Simulate Instance 2 initialization / connect using mock client
  harness2.bridge.subscribeTopics();
  await harness2.bridge.syncBackendConnectionStatus(true);

  // Assert: Instance 2 must NOT re-publish or auto-replay the pending command
  assert.equal(harness2.mockMqtt.published.length, 0, 'Instance 2 must not re-publish or replay commands on startup');
});

test('11. Previously used request IDs remain blocked after restart', async () => {
  const sharedDb = new MockRealtimeDb();
  const user = { uid: 'user_farmer_01', email: 'farmer@example.com' };
  await sharedDb.ref('farms/home01/members/user_farmer_01').set({ role: 'owner', active: true });

  // Pre-populate shared DB with an existing finished request from a previous run
  await sharedDb.ref('farms/home01/hardware/home01/requests/req-historic-999').set({
    id: 'req-historic-999',
    command: 'DO1_ON',
    status: 'acknowledged',
    resultReceivedAt: Date.now() - 60000,
  });

  // Start fresh backend instance against shared DB
  const harness = createTestHarness();
  harness.db.store = sharedDb.store;
  harness.bridge.requiresStatusRefresh = false;

  const result = await harness.commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'DO1_ON',
    user,
    clientRequestId: 'req-historic-999',
  });

  assert.equal(result.status, 409, 'Duplicate request ID must be rejected after restart');
  assert.equal(result.error, 'DUPLICATE_REQUEST_ID');
  assert.equal(harness.mockMqtt.published.length, 0, 'No MQTT publish for duplicate request');
});

test('12. Two independent backend instances cannot claim the same Home', async () => {
  const sharedDb = new MockRealtimeDb();
  const user = { uid: 'user_farmer_01', email: 'farmer@example.com' };
  await sharedDb.ref('farms/home01/members/user_farmer_01').set({ role: 'owner', active: true });

  // Instance A and Instance B share the same RTDB
  const instanceA = createTestHarness();
  instanceA.db.store = sharedDb.store;

  const instanceB = createTestHarness();
  instanceB.db.store = sharedDb.store;

  // Instance A claims in-flight command
  const promiseA = instanceA.commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'STATUS',
    user,
    clientRequestId: 'req-inst-A',
  });
  await new Promise((r) => setTimeout(r, 10));

  // Instance B attempts to execute a command on the same Home device concurrently
  const resultB = await instanceB.commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'STATUS',
    user,
    clientRequestId: 'req-inst-B',
  });

  // Instance B must be blocked by the durable RTDB lock held by Instance A
  assert.equal(resultB.status, 409, 'Independent backend instance B must be rejected due to lock contention');
  assert.equal(resultB.error, 'IN_FLIGHT_CONFLICT');
  assert.equal(resultB.activeRequestId, 'req-inst-A');
  assert.equal(instanceB.mockMqtt.published.length, 0);

  // Complete command A
  await instanceA.mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-inst-A',
      command: 'STATUS',
      result: 'status_received',
      detail: 'STATUS,MAIN,DO1=OFF,DO2=OFF,DO3=OFF,DO4=OFF,DO5=OFF,DO6=OFF,DO7=OFF,DO8=OFF',
    })
  );
  await promiseA;
});

test('13. An abandoned lock has a safe recovery path without retrying old command or assuming device is idle', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness();
  const user = { uid: 'user_farmer_01', email: 'farmer@example.com' };
  await db.ref('farms/home01/members/user_farmer_01').set({ role: 'owner', active: true });

  // 1. Seed an abandoned lock in RTDB that is older than 8.5 seconds (e.g. crashed 15 seconds ago)
  const lockPath = 'farms/home01/hardware/home01/inFlightLock';
  await db.ref(lockPath).set({
    active: true,
    requestId: 'req-crashed-old',
    command: 'DO1_ON',
    claimedAt: Date.now() - 15000, // abandoned 15 seconds ago
  });

  // 2. An actuator command (DO1_OFF) attempts to run
  // The system must NOT automatically retry the old 'DO1_ON', nor assume the valve is idle
  // It must require deliberate STATUS before any actuator can be controlled!
  const actuatorResult = await commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'DO1_OFF',
    user,
    clientRequestId: 'req-actuator-after-abandon',
  });

  // Actuator command is rejected because status refresh is strictly required
  assert.equal(actuatorResult.status, 400);
  assert.equal(actuatorResult.error, 'STATUS_REFRESH_REQUIRED');
  assert.equal(mockMqtt.published.length, 0, 'No actuator command published after abandoned lock');

  // 3. User issues deliberate STATUS command
  const statusPromise = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'STATUS',
    user,
    clientRequestId: 'req-recovery-status',
  });
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(mockMqtt.published.length, 1);
  assert.equal(JSON.parse(mockMqtt.published[0].message).command, 'STATUS');

  // Controller replies with physical snapshot
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-recovery-status',
      command: 'STATUS',
      result: 'status_received',
      detail: 'STATUS,MAIN,DO1=OFF,DO2=OFF,DO3=OFF,DO4=OFF,DO5=OFF,DO6=OFF,DO7=OFF,DO8=OFF',
    })
  );

  const statusOutcome = await statusPromise;
  assert.equal(statusOutcome.status, 200);
  assert.equal(statusOutcome.data.result, 'status_received');

  // Uncertainty cleared by deliberate STATUS
  assert.equal(bridge.requiresStatusRefresh, false);
});

test('14. Missing Firebase credentials do not silently enable mocks in real mode', async () => {
  // Calling initFirebaseAdmin in real mode with non-existent cert must throw fatal Error
  assert.throws(
    () => {
      initFirebaseAdmin({
        useMock: false,
        serviceAccountPath: './non_existent_key_file_9876.json',
      });
    },
    {
      message: /FATAL: Missing Firebase Admin credentials in REAL mode/,
    }
  );
});

test('15. home01 dev bypass removed — requires real membership', async () => {
  // Even in development mode, home01 must require real farm membership
  const devConfig = {
    nodeEnv: 'development',
    enableCommandStageB: true,
  };
  const { commandService, db } = createTestHarness(devConfig);

  // Authenticated user WITHOUT membership in home01
  const noMemberUser = { uid: 'user_no_member_42', email: 'stranger@example.com' };

  // Verify no membership exists
  const hasAccess = await commandService.verifyFarmPermission('home01', noMemberUser.uid);
  assert.equal(hasAccess, false, 'home01 must reject users without real membership even in development mode');

  // Now add membership and verify it works
  await db.ref('farms/home01/members/user_no_member_42').set({ role: 'member', active: true });
  const hasAccessAfter = await commandService.verifyFarmPermission('home01', noMemberUser.uid);
  assert.equal(hasAccessAfter, true, 'home01 must accept users with real membership');
});

test('16. Retained vs non-retained connection announcements distinguished', async () => {
  const { bridge, mockMqtt, db } = createTestHarness({ enableCommandStageB: false });

  // 1. Retained announcement
  await mockMqtt.simulateIncoming('farm/home01/connection', 'online', { retain: true });
  const snap1 = await db.ref('farms/home01/hardware/home01/connection').get();
  assert.equal(snap1.val().isRetainedAnnouncement, true, 'Retained message must be flagged');

  // 2. Fresh (non-retained) announcement
  await mockMqtt.simulateIncoming('farm/home01/connection', 'online', { retain: false });
  const snap2 = await db.ref('farms/home01/hardware/home01/connection').get();
  assert.equal(snap2.val().isRetainedAnnouncement, false, 'Fresh message must NOT be flagged as retained');

  // 3. Missing packet (edge case)
  await mockMqtt.simulateIncoming('farm/home01/connection', 'offline');
  const snap3 = await db.ref('farms/home01/hardware/home01/connection').get();
  assert.equal(snap3.val().isRetainedAnnouncement, false, 'Missing packet defaults to non-retained');
});

test('17. Profile-based access removed and inactive/malformed memberships rejected', async () => {
  const { commandService, db } = createTestHarness();

  // Case A: User has farmName in profile, but NO entry in /farms/home01/members
  await db.ref('users/user_fake_profile').set({ farmName: 'home01' });
  const profileOnlyAccess = await commandService.verifyFarmPermission('home01', 'user_fake_profile');
  assert.equal(profileOnlyAccess, false, 'User profile farmName must NEVER grant hardware access');

  // Case B: User has inactive or revoked status (active !== true)
  await db.ref('farms/home01/members/user_revoked').set({ role: 'member', active: false, status: 'revoked' });
  const revokedAccess = await commandService.verifyFarmPermission('home01', 'user_revoked');
  assert.equal(revokedAccess, false, 'Revoked member must be denied');

  await db.ref('farms/home01/members/user_inactive').set({ role: 'admin', active: false });
  const inactiveAccess = await commandService.verifyFarmPermission('home01', 'user_inactive');
  assert.equal(inactiveAccess, false, 'Inactive member must be denied');

  // Case C: Malformed membership (unknown/missing role, or missing active: true)
  await db.ref('farms/home01/members/user_malformed').set({ role: 'hacker', active: true });
  const malformedAccess = await commandService.verifyFarmPermission('home01', 'user_malformed');
  assert.equal(malformedAccess, false, 'Malformed/unrecognized role must be denied');

  await db.ref('farms/home01/members/user_no_active').set({ role: 'member' }); // active missing
  const noActiveAccess = await commandService.verifyFarmPermission('home01', 'user_no_active');
  assert.equal(noActiveAccess, false, 'Missing active: true must be denied');

  // Case D: Valid active member with recognized role
  await db.ref('farms/home01/members/user_valid').set({ role: 'member', active: true });
  const validAccess = await commandService.verifyFarmPermission('home01', 'user_valid');
  assert.equal(validAccess, true, 'Valid member with recognized role and active:true must be authorized');
});

test('18. Extension ACKs for V9 and V10 (all 4 combinations)', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness();
  const user = { uid: 'user_farmer_01', email: 'farmer@test.com' };
  await db.ref('farms/home01/members/user_farmer_01').set({ role: 'member', active: true });

  // Initial state of V9 and V10 must be UNKNOWN
  assert.equal(bridge.extensions.V9.state, 'UNKNOWN');
  assert.equal(bridge.extensions.V10.state, 'UNKNOWN');

  // Pre-condition: satisfies status refresh gate
  bridge.requiresStatusRefresh = false;

  // 1. V9_ON -> ACK,V9,ON
  const p1 = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'V9_ON',
    user,
    clientRequestId: 'req-v9-on',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming('farm/home01/reply', JSON.stringify({
    type: 'command_result',
    id: 'req-v9-on',
    command: 'V9_ON',
    result: 'acknowledged',
    detail: 'ACK,V9,ON',
  }));
  const res1 = await p1;
  assert.equal(res1.status, 200);
  assert.equal(res1.data.result, 'acknowledged');
  assert.equal(res1.data.detail, 'ACK,V9,ON');
  assert.equal(bridge.extensions.V9.state, 'ON');
  assert.equal(bridge.extensions.V9.source, 'ACK');
  assert.equal(bridge.extensions.V10.state, 'UNKNOWN', 'V10 must remain UNKNOWN');

  // 2. V9_OFF -> ACK,V9,OFF
  commandService.settlingUntil = 0;
  bridge.requiresStatusRefresh = false;
  const p2 = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'V9_OFF',
    user,
    clientRequestId: 'req-v9-off',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming('farm/home01/reply', JSON.stringify({
    type: 'command_result',
    id: 'req-v9-off',
    command: 'V9_OFF',
    result: 'acknowledged',
    detail: 'ACK,V9,OFF',
  }));
  const res2 = await p2;
  assert.equal(res2.status, 200);
  assert.equal(res2.data.result, 'acknowledged');
  assert.equal(bridge.extensions.V9.state, 'OFF');
  assert.equal(bridge.extensions.V9.source, 'ACK');

  // 3. V10_ON -> ACK,V10,ON
  commandService.settlingUntil = 0;
  bridge.requiresStatusRefresh = false;
  const p3 = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'V10_ON',
    user,
    clientRequestId: 'req-v10-on',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming('farm/home01/reply', JSON.stringify({
    type: 'command_result',
    id: 'req-v10-on',
    command: 'V10_ON',
    result: 'acknowledged',
    detail: 'ACK,V10,ON',
  }));
  const res3 = await p3;
  assert.equal(res3.status, 200);
  assert.equal(res3.data.result, 'acknowledged');
  assert.equal(bridge.extensions.V10.state, 'ON');
  assert.equal(bridge.extensions.V10.source, 'ACK');
  assert.equal(bridge.extensions.V9.state, 'OFF', 'V9 must remain OFF');

  // 4. V10_OFF -> ACK,V10,OFF
  commandService.settlingUntil = 0;
  bridge.requiresStatusRefresh = false;
  const p4 = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'V10_OFF',
    user,
    clientRequestId: 'req-v10-off',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming('farm/home01/reply', JSON.stringify({
    type: 'command_result',
    id: 'req-v10-off',
    command: 'V10_OFF',
    result: 'acknowledged',
    detail: 'ACK,V10,OFF',
  }));
  const res4 = await p4;
  assert.equal(res4.status, 200);
  assert.equal(res4.data.result, 'acknowledged');
  assert.equal(bridge.extensions.V10.state, 'OFF');
  assert.equal(bridge.extensions.V10.source, 'ACK');
});

test('19. Extension error responses (NO_RESPONSE and BAD_RESPONSE)', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness();
  const user = { uid: 'user_farmer_01', email: 'farmer@test.com' };
  await db.ref('farms/home01/members/user_farmer_01').set({ role: 'member', active: true });
  bridge.requiresStatusRefresh = false;

  // Case A: ERROR,EXTENSION_NO_RESPONSE
  const p1 = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'V9_ON',
    user,
    clientRequestId: 'req-v9-err1',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming('farm/home01/reply', JSON.stringify({
    type: 'command_result',
    id: 'req-v9-err1',
    command: 'V9_ON',
    result: 'controller_error',
    detail: 'ERROR,EXTENSION_NO_RESPONSE',
  }));
  const res1 = await p1;
  assert.equal(res1.status, 200);
  assert.equal(res1.data.result, 'controller_error');
  assert.equal(res1.data.detail, 'ERROR,EXTENSION_NO_RESPONSE');
  assert.equal(bridge.extensions.V9.state, 'UNCERTAIN', 'Error must mark V9 uncertain');
  assert.equal(bridge.requiresStatusRefresh, true, 'Controller error must require status refresh');

  // Case B: ERROR,EXTENSION_BAD_RESPONSE
  commandService.settlingUntil = 0;
  bridge.requiresStatusRefresh = false;
  const p2 = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'V10_ON',
    user,
    clientRequestId: 'req-v10-err2',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming('farm/home01/reply', JSON.stringify({
    type: 'command_result',
    id: 'req-v10-err2',
    command: 'V10_ON',
    result: 'controller_error',
    detail: 'ERROR,EXTENSION_BAD_RESPONSE',
  }));
  const res2 = await p2;
  assert.equal(res2.status, 200);
  assert.equal(res2.data.result, 'controller_error');
  assert.equal(res2.data.detail, 'ERROR,EXTENSION_BAD_RESPONSE');
  assert.equal(bridge.extensions.V10.state, 'UNCERTAIN', 'Error must mark V10 uncertain');
});

test('20. Extension timeout and unrelated request ID protection', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness({
    timing: { timeoutMs: 100, commandTtlMs: 500, settlingIntervalMs: 50 },
  });
  const user = { uid: 'user_farmer_01', email: 'farmer@test.com' };
  await db.ref('farms/home01/members/user_farmer_01').set({ role: 'member', active: true });
  bridge.requiresStatusRefresh = false;

  const p = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'V9_ON',
    user,
    clientRequestId: 'req-v9-timeout',
  });
  await new Promise((r) => setTimeout(r, 10));

  // Unrelated request ID arrives while V9_ON is pending
  await mockMqtt.simulateIncoming('farm/home01/reply', JSON.stringify({
    type: 'command_result',
    id: 'unrelated-req-999',
    command: 'V9_ON',
    result: 'acknowledged',
    detail: 'ACK,V9,ON',
  }));

  // Active tracked promise must NOT resolve from unrelated ID
  assert.equal(commandService.activeInFlightLocks.has('home01:home01'), true);

  // Allow timeout to fire
  const res = await p;
  assert.equal(res.status, 200);
  assert.equal(res.data.result, 'unconfirmed');
  assert.equal(bridge.extensions.V9.state, 'UNCERTAIN', 'Timeout must mark V9 uncertain');
  assert.equal(bridge.requiresStatusRefresh, true, 'Timeout must require status refresh');
});

test('21. Main STATUS snapshot strictly does NOT overwrite V9/V10', async () => {
  const { mockMqtt, bridge, db } = createTestHarness();

  // Set initial known state for V9 (e.g. ACK received earlier) and UNKNOWN for V10
  bridge.extensions.V9 = { state: 'ON', source: 'ACK' };
  bridge.extensions.V10 = { state: 'UNKNOWN', source: 'NONE' };

  // Main controller sends full raw STATUS,MAIN containing all DO1..DO8 = OFF
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    'STATUS,MAIN,DO1=OFF,DO2=OFF,DO3=OFF,DO4=OFF,DO5=OFF,DO6=OFF,DO7=OFF,DO8=OFF'
  );

  // DO outputs must be updated from STATUS
  assert.equal(bridge.outputs.DO1.state, 'OFF');
  assert.equal(bridge.outputs.DO1.source, 'STATUS');

  // V9 and V10 must strictly NOT be overwritten by Main STATUS
  assert.equal(bridge.extensions.V9.state, 'ON', 'V9 must NOT be set to OFF or overwritten by Main STATUS');
  assert.equal(bridge.extensions.V9.source, 'ACK', 'V9 source must remain ACK, not STATUS');
  assert.equal(bridge.extensions.V10.state, 'UNKNOWN', 'V10 must remain UNKNOWN');
  assert.equal(bridge.extensions.V10.source, 'NONE');

  // State in database should also preserve extensions untouched
  const stateSnap = await db.ref('farms/home01/hardware/home01/state').get();
  assert.equal(stateSnap.val().extensions.V9.state, 'ON');
  assert.equal(stateSnap.val().extensions.V9.source, 'ACK');
  assert.equal(stateSnap.val().extensions.V10.state, 'UNKNOWN');
});

test('22. verifyDeveloperClaim rejects users without developer:true custom claim', async () => {
  const reqFarmer = { user: { uid: 'farmer_01', email: 'farmer@example.com' } };
  let errorSent = null;
  const res = {
    status: (code) => {
      errorSent = { code };
      return {
        json: (body) => {
          errorSent.body = body;
        },
      };
    },
  };
  let nextCalled = false;
  const next = () => { nextCalled = true; };

  // Simulate developer middleware check
  function verifyDeveloperClaim(req, res, next) {
    if (!req.user || req.user.developer !== true) {
      return res.status(403).json({
        error: 'FORBIDDEN_DEVELOPER_ONLY',
        message: 'Developer privileges required (server-assigned custom claim developer: true).',
      });
    }
    next();
  }

  verifyDeveloperClaim(reqFarmer, res, next);
  assert.equal(nextCalled, false, 'Farmer without claim must not proceed to developer route');
  assert.equal(errorSent.code, 403);
  assert.equal(errorSent.body.error, 'FORBIDDEN_DEVELOPER_ONLY');

  // Verify user with developer: true passes
  const reqDev = { user: { uid: 'dev_01', email: 'dev@example.com', developer: true } };
  let devNextCalled = false;
  verifyDeveloperClaim(reqDev, res, () => { devNextCalled = true; });
  assert.equal(devNextCalled, true, 'User with developer: true must pass developer check');
});

test('23. Developer status alone does NOT bypass farm-scoped permissions', async () => {
  const { commandService, db } = createTestHarness();
  // Developer user has developer: true, but is NOT a member of farms/unauthorized_farm
  const devUser = { uid: 'dev_01', email: 'dev@example.com', developer: true };

  // Attempt command on farm where dev is not a member
  const result = await commandService.executeCommand({
    farmId: 'unauthorized_farm',
    deviceId: 'home01',
    command: 'DO1_ON',
    user: devUser,
    clientRequestId: 'req-dev-unauthorized-farm',
  });

  assert.equal(result.status, 403, 'Developer without farm membership must be denied command execution');
  assert.equal(result.error, 'FORBIDDEN');
});

test('24. P1 ACKs (P1_ON / P1_OFF) and Main STATUS never infers or overwrites P1', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness();
  const user = { uid: 'user_owner_01', email: 'owner@test.com' };
  const adminUser = { uid: 'user_admin_01', email: 'admin@test.com' };
  await db.ref('farms/home01/members/user_owner_01').set({ role: 'owner', active: true });
  await db.ref('farms/home01/members/user_admin_01').set({ role: 'admin', active: true });

  assert.equal(bridge.extensions.P1.state, 'UNKNOWN');
  assert.equal(bridge.extensions.P1.source, 'NONE');

  // Startup requires STATUS refresh before actuator commands
  const blockedBeforeStatus = await commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'P1_ON',
    user,
    clientRequestId: 'req-p1-before-status',
  });
  assert.equal(blockedBeforeStatus.status, 400);
  assert.equal(blockedBeforeStatus.error, 'STATUS_REFRESH_REQUIRED');

  bridge.requiresStatusRefresh = false;

  // 1. P1_ON -> ACK,P1,ON
  const pOn = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'P1_ON',
    user,
    clientRequestId: 'req-p1-on',
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(mockMqtt.published.length, 1);
  const publishedOn = JSON.parse(mockMqtt.published[0].message);
  assert.equal(publishedOn.command, 'P1_ON');
  assert.equal(publishedOn.id, 'req-p1-on');
  assert.ok(publishedOn.expiresAt - publishedOn.issuedAt <= 15000);

  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-p1-on',
      command: 'P1_ON',
      result: 'acknowledged',
      detail: 'ACK,P1,ON',
    })
  );

  const resOn = await pOn;
  assert.equal(resOn.status, 200);
  assert.equal(resOn.data.result, 'acknowledged');
  assert.equal(resOn.data.detail, 'ACK,P1,ON');
  assert.equal(bridge.extensions.P1.state, 'ON');
  assert.equal(bridge.extensions.P1.source, 'ACK');
  assert.equal(typeof bridge.extensions.P1.ackAt, 'number');
  assert.equal(bridge.extensions.V9.state, 'UNKNOWN');
  assert.equal(bridge.extensions.V10.state, 'UNKNOWN');

  // Main STATUS snapshot (even if an unexpected P1 token appeared) must NOT overwrite P1
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    'STATUS,MAIN,DO1=OFF,DO2=OFF,DO3=OFF,DO4=OFF,DO5=OFF,DO6=OFF,DO7=OFF,DO8=OFF,P1=OFF'
  );
  assert.equal(bridge.extensions.P1.state, 'ON', 'P1 must never be inferred from Main STATUS');
  assert.equal(bridge.extensions.P1.source, 'ACK');

  // 2. P1_OFF by admin -> ACK,P1,OFF
  commandService.settlingUntil = 0;
  const pOff = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'P1_OFF',
    user: adminUser,
    clientRequestId: 'req-p1-off',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-p1-off',
      command: 'P1_OFF',
      result: 'acknowledged',
      detail: 'ACK,P1,OFF',
    })
  );

  const resOff = await pOff;
  assert.equal(resOff.status, 200);
  assert.equal(resOff.data.result, 'acknowledged');
  assert.equal(resOff.data.detail, 'ACK,P1,OFF');
  assert.equal(bridge.extensions.P1.state, 'OFF');
  assert.equal(bridge.extensions.P1.source, 'ACK');
});

test('25. P1 wrong ACK does not set P1 state and marks P1 UNCERTAIN', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness();
  const user = { uid: 'user_owner_01', email: 'owner@test.com' };
  await db.ref('farms/home01/members/user_owner_01').set({ role: 'owner', active: true });
  bridge.requiresStatusRefresh = false;

  // Case A: P1_ON receives ACK,V9,ON
  const p1 = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'P1_ON',
    user,
    clientRequestId: 'req-p1-wrong-ack-1',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-p1-wrong-ack-1',
      command: 'P1_ON',
      result: 'acknowledged',
      detail: 'ACK,V9,ON',
    })
  );

  const res1 = await p1;
  assert.equal(res1.status, 200);
  assert.equal(res1.data.result, 'controller_error');
  assert.match(res1.data.detail, /WRONG_ACK/);
  assert.equal(bridge.extensions.P1.state, 'UNCERTAIN');
  assert.equal(bridge.extensions.P1.source, 'NONE');
  assert.equal(bridge.requiresStatusRefresh, true);

  // Case B: P1_ON receives ACK,P1,OFF
  commandService.settlingUntil = 0;
  bridge.requiresStatusRefresh = false;
  const p2 = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'P1_ON',
    user,
    clientRequestId: 'req-p1-wrong-ack-2',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-p1-wrong-ack-2',
      command: 'P1_ON',
      result: 'acknowledged',
      detail: 'ACK,P1,OFF',
    })
  );

  const res2 = await p2;
  assert.equal(res2.status, 200);
  assert.equal(res2.data.result, 'controller_error');
  assert.equal(bridge.extensions.P1.state, 'UNCERTAIN');
  assert.equal(bridge.requiresStatusRefresh, true);
});

test('26. P1 controller_error (EXTENSION_NO_RESPONSE and EXTENSION_BAD_RESPONSE)', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness();
  const user = { uid: 'user_owner_01', email: 'owner@test.com' };
  await db.ref('farms/home01/members/user_owner_01').set({ role: 'owner', active: true });
  bridge.requiresStatusRefresh = false;

  // Case A: ERROR,EXTENSION_NO_RESPONSE
  const p1 = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'P1_ON',
    user,
    clientRequestId: 'req-p1-no-resp',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-p1-no-resp',
      command: 'P1_ON',
      result: 'controller_error',
      detail: 'ERROR,EXTENSION_NO_RESPONSE',
    })
  );

  const res1 = await p1;
  assert.equal(res1.status, 200);
  assert.equal(res1.data.result, 'controller_error');
  assert.equal(res1.data.detail, 'ERROR,EXTENSION_NO_RESPONSE');
  assert.equal(bridge.extensions.P1.state, 'UNCERTAIN');
  assert.equal(bridge.requiresStatusRefresh, true);

  // Case B: ERROR,EXTENSION_BAD_RESPONSE
  commandService.settlingUntil = 0;
  bridge.requiresStatusRefresh = false;
  const p2 = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'P1_OFF',
    user,
    clientRequestId: 'req-p1-bad-resp',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-p1-bad-resp',
      command: 'P1_OFF',
      result: 'controller_error',
      detail: 'ERROR,EXTENSION_BAD_RESPONSE',
    })
  );

  const res2 = await p2;
  assert.equal(res2.status, 200);
  assert.equal(res2.data.result, 'controller_error');
  assert.equal(res2.data.detail, 'ERROR,EXTENSION_BAD_RESPONSE');
  assert.equal(bridge.extensions.P1.state, 'UNCERTAIN');
  assert.equal(bridge.requiresStatusRefresh, true);
});

test('27. P1 timeout maps to unconfirmed with no auto-retry and marks P1 UNCERTAIN', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness({
    timing: { timeoutMs: 80, commandTtlMs: 500, settlingIntervalMs: 50 },
  });
  const user = { uid: 'user_owner_01', email: 'owner@test.com' };
  await db.ref('farms/home01/members/user_owner_01').set({ role: 'owner', active: true });
  bridge.requiresStatusRefresh = false;

  const p = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'P1_ON',
    user,
    clientRequestId: 'req-p1-timeout',
  });
  await new Promise((r) => setTimeout(r, 10));

  // Unrelated request ID must not resolve P1_ON
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'unrelated-p1-999',
      command: 'P1_ON',
      result: 'acknowledged',
      detail: 'ACK,P1,ON',
    })
  );

  const res = await p;
  assert.equal(res.status, 200);
  assert.equal(res.data.result, 'unconfirmed');
  assert.equal(mockMqtt.published.length, 1, 'P1 timeout must not auto-retry');
  assert.equal(bridge.extensions.P1.state, 'UNCERTAIN');
  assert.equal(bridge.requiresStatusRefresh, true);
});

test('28. P1 duplicate request ID is rejected with 409', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness();
  const user = { uid: 'user_owner_01', email: 'owner@test.com' };
  await db.ref('farms/home01/members/user_owner_01').set({ role: 'owner', active: true });
  bridge.requiresStatusRefresh = false;

  await db.ref('farms/home01/hardware/home01/requests/req-p1-dup-01').set({
    id: 'req-p1-dup-01',
    command: 'P1_ON',
    status: 'acknowledged',
  });

  const res = await commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'P1_ON',
    user,
    clientRequestId: 'req-p1-dup-01',
  });

  assert.equal(res.status, 409);
  assert.equal(res.error, 'DUPLICATE_REQUEST_ID');
  assert.equal(mockMqtt.published.length, 0);
});

test('29. P1 permission denial for member, worker, non-members, inactive members, and non-member developers', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness();
  bridge.requiresStatusRefresh = false;

  await db.ref('farms/home01/members/user_inactive').set({ role: 'owner', active: false });
  await db.ref('farms/home01/members/user_member').set({ role: 'member', active: true });
  await db.ref('farms/home01/members/user_worker').set({ role: 'worker', active: true });

  const stranger = { uid: 'user_stranger', email: 'stranger@test.com' };
  const inactive = { uid: 'user_inactive', email: 'inactive@test.com' };
  const member = { uid: 'user_member', email: 'member@test.com' };
  const worker = { uid: 'user_worker', email: 'worker@test.com' };
  const devNonMember = { uid: 'user_dev_01', email: 'dev@sinchai.internal', developer: true };

  for (const [label, user, cmd] of [
    ['stranger', stranger, 'P1_ON'],
    ['inactive', inactive, 'P1_OFF'],
    ['member', member, 'P1_ON'],
    ['member off', member, 'P1_OFF'],
    ['worker', worker, 'P1_ON'],
    ['worker off', worker, 'P1_OFF'],
    ['developer non-member', devNonMember, 'P1_ON'],
  ]) {
    const res = await commandService.executeCommand({
      farmId: 'home01',
      deviceId: 'home01',
      command: cmd,
      user,
      clientRequestId: `req-p1-deny-${label.replace(/\s+/g, '-')}`,
    });
    assert.equal(res.status, 403, `${label} must be denied for ${cmd}`);
    assert.equal(res.error, 'FORBIDDEN');
  }

  assert.equal(mockMqtt.published.length, 0, 'Denied P1 commands must never publish to MQTT');

  // Verify member and worker can still read farm state permission and control valves
  assert.equal(await commandService.verifyFarmPermission('home01', 'user_member'), true);
  assert.equal(await commandService.verifyFarmPermission('home01', 'user_worker'), true);

  const valvePromise = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'V9_ON',
    user: member,
    clientRequestId: 'req-member-v9-allowed',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-member-v9-allowed',
      command: 'V9_ON',
      result: 'acknowledged',
      detail: 'ACK,V9,ON',
    })
  );
  const valveRes = await valvePromise;
  assert.equal(valveRes.status, 200);
  assert.equal(valveRes.data.result, 'acknowledged');
});

test('30. P1 state reverts to UNKNOWN when last ACK exceeds configurable stateMaxAgeMs while preserving lastConfirmed info', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness({
    pump: { stateMaxAgeMs: 40 },
  });
  const user = { uid: 'user_owner_01', email: 'owner@test.com' };
  await db.ref('farms/home01/members/user_owner_01').set({ role: 'owner', active: true });
  bridge.requiresStatusRefresh = false;

  const pOn = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'P1_ON',
    user,
    clientRequestId: 'req-p1-stale-check',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-p1-stale-check',
      command: 'P1_ON',
      result: 'acknowledged',
      detail: 'ACK,P1,ON',
    })
  );
  const resOn = await pOn;
  assert.equal(resOn.data.extensions.P1.state, 'ON');
  assert.equal(resOn.data.extensions.P1.lastConfirmedState, 'ON');
  assert.equal(typeof resOn.data.extensions.P1.lastConfirmedAt, 'number');

  // Wait past configurable stateMaxAgeMs
  await new Promise((r) => setTimeout(r, 60));

  await bridge.syncHardwareState('home01', 'home01');
  assert.equal(bridge.extensions.P1.state, 'UNKNOWN', 'Stale P1 ACK must revert to UNKNOWN');
  assert.equal(bridge.extensions.P1.source, 'NONE');
  assert.equal(bridge.extensions.P1.ackAt, null);
  assert.equal(bridge.extensions.P1.lastConfirmedState, 'ON', 'Last confirmed state must be retained');
  assert.equal(typeof bridge.extensions.P1.lastConfirmedAt, 'number', 'Last confirmed timestamp must be retained');

  const stateSnap = await db.ref('farms/home01/hardware/home01/state').get();
  assert.equal(stateSnap.val().extensions.P1.state, 'UNKNOWN');
  assert.equal(stateSnap.val().extensions.P1.lastConfirmedState, 'ON');
});

// ─────────────────────────────────────────────────────────────
// Phase 7: Sensor Read & Storage Tests
// ─────────────────────────────────────────────────────────────

test('31. Sensor valid read stores raw values, readAt, lastSeenAt, marks stale > threshold without hiding, and preserves STATUS gate/actuators', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness({
    sensors: { nodeCount: 7, rateLimitMs: 10000, staleAgeSeconds: 120 },
  });
  const user = { uid: 'user_member_01', email: 'member@test.com' };
  await db.ref('farms/home01/members/user_member_01').set({ role: 'member', active: true });

  // Deliberately leave requiresStatusRefresh=true and seed actuator states to verify sensor reads never alter them
  assert.equal(bridge.requiresStatusRefresh, true);
  bridge.outputs.DO1 = 'ON';
  bridge.extensions.P1.state = 'OFF';

  const readPromise1 = commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 1,
    user,
    clientRequestId: 'req-sensor-1-ok',
  });
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(mockMqtt.published.length, 1);
  const pubPayload1 = JSON.parse(mockMqtt.published[0].message);
  assert.equal(pubPayload1.command, 'SENSOR_1');
  assert.equal(pubPayload1.id, 'req-sensor-1-ok');

  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'sensor',
      id: 'req-sensor-1-ok',
      command: 'SENSOR_1',
      node: 1,
      status: 'ok',
      result: 'sensor_received',
      temp: 28.4,
      hum: 61.5,
      soil: 2450,
      light: 890,
      soil2: 2610,
      age_s: 15,
      detail: 'SENSOR,1,28.4,61.5,2450,890,2610,15',
    })
  );

  const res1 = await readPromise1;
  assert.equal(res1.status, 200);
  assert.equal(res1.data.result, 'ok');
  assert.equal(res1.data.sensor.status, 'ok');
  assert.equal(res1.data.sensor.temp, 28.4);
  assert.equal(res1.data.sensor.hum, 61.5);
  assert.equal(res1.data.sensor.soil, 2450);
  assert.equal(res1.data.sensor.light, 890);
  assert.equal(res1.data.sensor.soil2, 2610);
  assert.equal(res1.data.sensor.age_s, 15);
  assert.equal(res1.data.sensor.lastSeenAt, res1.data.sensor.readAt - 15000);
  assert.equal(res1.data.sensor.moisturePercent, undefined, 'Must never compute moisture percentage');

  // Verify RTDB storage & untouched STATUS gate/actuators
  const snap1 = await db.ref('farms/home01/sensors/1').get();
  assert.equal(snap1.val().status, 'ok');
  assert.equal(snap1.val().soil, 2450);
  assert.equal(bridge.requiresStatusRefresh, true, 'Sensor read must not clear STATUS gate');
  assert.equal(bridge.outputs.DO1, 'ON');
  assert.equal(bridge.extensions.P1.state, 'OFF');

  // Stale reading (age_s > 120s) on node 2 must mark status="stale" while keeping all raw values visible
  commandService.settlingUntil = 0;
  const readPromise2 = commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 2,
    user,
    clientRequestId: 'req-sensor-2-stale',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'sensor',
      id: 'req-sensor-2-stale',
      command: 'SENSOR_2',
      node: 2,
      status: 'ok',
      result: 'sensor_received',
      temp: 29.1,
      hum: 55.0,
      soil: 1990,
      light: 420,
      soil2: 2010,
      age_s: 185,
      detail: 'SENSOR,2,29.1,55.0,1990,420,2010,185',
    })
  );
  const res2 = await readPromise2;
  assert.equal(res2.status, 200);
  assert.equal(res2.data.result, 'stale');
  assert.equal(res2.data.sensor.status, 'stale');
  assert.equal(res2.data.sensor.temp, 29.1, 'Stale status must not hide values');
  assert.equal(res2.data.sensor.soil, 1990);
  assert.equal(res2.data.sensor.age_s, 185);
  assert.equal(res2.data.sensor.lastSeenAt, res2.data.sensor.readAt - 185000);
});

test('32. Sensor NODATA stores status "no_data" and null values without touching STATUS gate', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness();
  const user = { uid: 'user_member_01', email: 'member@test.com' };
  await db.ref('farms/home01/members/user_member_01').set({ role: 'member', active: true });
  bridge.requiresStatusRefresh = false;

  const p = commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 3,
    user,
    clientRequestId: 'req-sensor-3-nodata',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'sensor',
      id: 'req-sensor-3-nodata',
      command: 'SENSOR_3',
      node: 3,
      status: 'NODATA',
      result: 'sensor_nodata',
      detail: 'SENSOR,3,NODATA',
    })
  );

  const res = await p;
  assert.equal(res.status, 200);
  assert.equal(res.data.result, 'no_data');
  assert.equal(res.data.sensor.status, 'no_data');
  assert.equal(res.data.sensor.temp, null);
  assert.equal(res.data.sensor.soil, null);
  assert.equal(res.data.sensor.lastSeenAt, null);
  assert.equal(bridge.requiresStatusRefresh, false);
});

test('33. Sensor -999 maps affected temp/hum field to "sensor_error" while keeping valid other fields', async () => {
  const { commandService, mockMqtt, db } = createTestHarness();
  const user = { uid: 'user_member_01', email: 'member@test.com' };
  await db.ref('farms/home01/members/user_member_01').set({ role: 'member', active: true });

  const p = commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 4,
    user,
    clientRequestId: 'req-sensor-4-dht-err',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'sensor',
      id: 'req-sensor-4-dht-err',
      command: 'SENSOR_4',
      node: 4,
      status: 'ok',
      result: 'sensor_received',
      temp: -999.0,
      hum: 64.2,
      soil: 2200,
      light: 500,
      soil2: 2300,
      age_s: 5,
      detail: 'SENSOR,4,-999.0,64.2,2200,500,2300,5',
    })
  );

  const res = await p;
  assert.equal(res.status, 200);
  assert.equal(res.data.sensor.temp, 'sensor_error');
  assert.equal(res.data.sensor.hum, 64.2, 'Valid hum field must be kept');
  assert.equal(res.data.sensor.soil, 2200);
  assert.equal(res.data.sensor.light, 500);
  assert.equal(res.data.sensor.soil2, 2300);
});

test('34. Sensor malformed reply and controller_error record lastResult without overwriting last good values', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness();
  const user = { uid: 'user_member_01', email: 'member@test.com' };
  await db.ref('farms/home01/members/user_member_01').set({ role: 'member', active: true });
  bridge.requiresStatusRefresh = false;

  // Seed a previous valid reading at farms/home01/sensors/5
  await db.ref('farms/home01/sensors/5').set({
    node: 5,
    temp: 26.5,
    hum: 58.0,
    soil: 1800,
    light: 610,
    soil2: 1820,
    age_s: 12,
    readAt: 1000000,
    lastSeenAt: 988000,
    status: 'ok',
    lastResult: 'ok',
    lastResultDetail: '',
    lastResultAt: 1000000,
  });

  // Malformed reply (missing/non-integer soil)
  const pMalformed = commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 5,
    user,
    clientRequestId: 'req-sensor-5-malformed',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'sensor',
      id: 'req-sensor-5-malformed',
      command: 'SENSOR_5',
      node: 5,
      status: 'ok',
      result: 'sensor_received',
      temp: 25.0,
      hum: 50.0,
      soil: 'bad',
      light: 100,
      soil2: 200,
      age_s: 2,
    })
  );

  const resMalformed = await pMalformed;
  assert.equal(resMalformed.status, 200);
  assert.equal(resMalformed.data.result, 'controller_error');
  assert.equal(resMalformed.data.sensor.temp, 26.5, 'Last good values must be preserved');
  assert.equal(resMalformed.data.sensor.soil, 1800);
  assert.equal(resMalformed.data.sensor.lastResult, 'controller_error');
  assert.equal(bridge.requiresStatusRefresh, false, 'Sensor error must never trigger STATUS gate');

  // Controller error on node 6
  commandService.settlingUntil = 0;
  const pCtrlErr = commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 6,
    user,
    clientRequestId: 'req-sensor-6-ctrl-err',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'sensor',
      id: 'req-sensor-6-ctrl-err',
      command: 'SENSOR_6',
      node: 6,
      status: 'controller_error',
      result: 'controller_error',
      detail: 'ERROR,EXTENSION_NO_RESPONSE',
    })
  );

  const resCtrlErr = await pCtrlErr;
  assert.equal(resCtrlErr.status, 200);
  assert.equal(resCtrlErr.data.result, 'controller_error');
  assert.equal(resCtrlErr.data.sensor.status, 'no_data');
  assert.equal(resCtrlErr.data.sensor.lastResult, 'controller_error');
  assert.equal(bridge.requiresStatusRefresh, false);
});

test('35. Sensor wrong node reply is rejected as controller_error and preserves last good values', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness();
  const user = { uid: 'user_member_01', email: 'member@test.com' };
  await db.ref('farms/home01/members/user_member_01').set({ role: 'member', active: true });
  bridge.requiresStatusRefresh = false;

  await db.ref('farms/home01/sensors/7').set({
    node: 7,
    temp: 24.0,
    hum: 70.0,
    soil: 3000,
    light: 400,
    soil2: 3100,
    age_s: 8,
    readAt: 2000000,
    lastSeenAt: 1992000,
    status: 'ok',
    lastResult: 'ok',
    lastResultDetail: '',
    lastResultAt: 2000000,
  });

  const p = commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 7,
    user,
    clientRequestId: 'req-sensor-7-wrong-node',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'sensor',
      id: 'req-sensor-7-wrong-node',
      command: 'SENSOR_7',
      node: 2,
      status: 'ok',
      result: 'sensor_received',
      temp: 99.9,
      hum: 10.0,
      soil: 100,
      light: 100,
      soil2: 100,
      age_s: 1,
    })
  );

  const res = await p;
  assert.equal(res.status, 200);
  assert.equal(res.data.result, 'controller_error');
  assert.ok(res.data.detail.includes('WRONG_NODE'));
  assert.equal(res.data.sensor.temp, 24.0, 'Node 7 good reading must not be overwritten by node 2 payload');
  assert.equal(res.data.sensor.lastResult, 'controller_error');
  assert.equal(bridge.requiresStatusRefresh, false);
});

test('36. Sensor read timeout returns unconfirmed with no auto-retry, preserves last good reading, and never sets requiresStatusRefresh', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness({
    timing: { timeoutMs: 50, commandTtlMs: 5000, settlingIntervalMs: 50 },
  });
  const user = { uid: 'user_member_01', email: 'member@test.com' };
  await db.ref('farms/home01/members/user_member_01').set({ role: 'member', active: true });
  bridge.requiresStatusRefresh = false;

  await db.ref('farms/home01/sensors/1').set({
    node: 1,
    temp: 27.0,
    hum: 60.0,
    soil: 2100,
    light: 700,
    soil2: 2150,
    age_s: 10,
    readAt: 1000000,
    lastSeenAt: 990000,
    status: 'ok',
    lastResult: 'ok',
    lastResultDetail: '',
    lastResultAt: 1000000,
  });

  const res = await commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 1,
    user,
    clientRequestId: 'req-sensor-timeout',
  });

  assert.equal(res.status, 200);
  assert.equal(res.data.result, 'unconfirmed');
  assert.equal(mockMqtt.published.length, 1, 'No automatic retry on sensor timeout');
  assert.equal(res.data.sensor.temp, 27.0, 'Timeout must not overwrite last good reading');
  assert.equal(res.data.sensor.lastResult, 'unconfirmed');
  assert.equal(bridge.requiresStatusRefresh, false, 'Sensor timeout must never set requiresStatusRefresh');
});

test('37. Sensor duplicate request ID, invalid node ID, and expired TTL are rejected before MQTT publish', async () => {
  const { commandService, mockMqtt, db } = createTestHarness();
  const user = { uid: 'user_member_01', email: 'member@test.com' };
  await db.ref('farms/home01/members/user_member_01').set({ role: 'member', active: true });

  // Invalid node IDs
  for (const badNode of [0, 8, 'abc', 1.5]) {
    const badRes = await commandService.executeSensorRead({
      farmId: 'home01',
      deviceId: 'home01',
      nodeId: badNode,
      user,
      clientRequestId: `req-bad-node-${badNode}`,
    });
    assert.equal(badRes.status, 400);
    assert.equal(badRes.error, 'INVALID_NODE');
  }

  // Expired TTL
  const expiredRes = await commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 1,
    user,
    clientRequestId: 'req-sensor-expired',
    expiresAt: Date.now() - 1000,
  });
  assert.equal(expiredRes.status, 400);
  assert.equal(expiredRes.error, 'EXPIRED_REQUEST');

  // Duplicate ID (existing request in RTDB)
  await db.ref('farms/home01/hardware/home01/requests/req-sensor-dup').set({
    id: 'req-sensor-dup',
    command: 'SENSOR_2',
    status: 'published',
  });
  const dupRes = await commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 2,
    user,
    clientRequestId: 'req-sensor-dup',
  });
  assert.equal(dupRes.status, 409);
  assert.equal(dupRes.error, 'DUPLICATE_REQUEST_ID');
  assert.equal(mockMqtt.published.length, 0);
});

test('38. Sensor read allows any active farm member (member/worker), denies outsiders/inactive, and keeps pump owner/admin restriction', async () => {
  const { commandService, mockMqtt, db } = createTestHarness();
  const outsider = { uid: 'user_outsider', email: 'outsider@test.com' };
  const inactive = { uid: 'user_inactive', email: 'inactive@test.com' };
  const worker = { uid: 'user_worker_s', email: 'worker@test.com' };

  await db.ref('farms/home01/members/user_inactive').set({ role: 'member', active: false });
  await db.ref('farms/home01/members/user_worker_s').set({ role: 'worker', active: true });

  for (const deniedUser of [outsider, inactive]) {
    const resDenied = await commandService.executeSensorRead({
      farmId: 'home01',
      deviceId: 'home01',
      nodeId: 1,
      user: deniedUser,
      clientRequestId: `req-sensor-deny-${deniedUser.uid}`,
    });
    assert.equal(resDenied.status, 403);
    assert.equal(resDenied.error, 'FORBIDDEN');
  }
  assert.equal(mockMqtt.published.length, 0);

  // Worker IS allowed to read sensors, while still denied P1_ON
  const pumpDenied = await commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'P1_ON',
    user: worker,
    clientRequestId: 'req-worker-pump-deny',
  });
  assert.equal(pumpDenied.status, 403);
  assert.equal(pumpDenied.error, 'FORBIDDEN');

  const pSensor = commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 1,
    user: worker,
    clientRequestId: 'req-worker-sensor-ok',
  });
  await new Promise((r) => setTimeout(r, 10));
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'sensor',
      id: 'req-worker-sensor-ok',
      command: 'SENSOR_1',
      node: 1,
      status: 'ok',
      result: 'sensor_received',
      temp: 25.2,
      hum: 52.0,
      soil: 2050,
      light: 300,
      soil2: 2060,
      age_s: 3,
    })
  );
  const resWorkerSensor = await pSensor;
  assert.equal(resWorkerSensor.status, 200);
  assert.equal(resWorkerSensor.data.result, 'ok');
});

test('39. Sensor read enforces per-node 10s rate limit and max one sensor read in flight per farm', async () => {
  const { commandService, mockMqtt, db } = createTestHarness({
    sensors: { nodeCount: 7, rateLimitMs: 10000, staleAgeSeconds: 120 },
  });
  const user = { uid: 'user_member_01', email: 'member@test.com' };
  await db.ref('farms/home01/members/user_member_01').set({ role: 'member', active: true });

  // Start an in-flight sensor read on node 1
  const p1 = commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 1,
    user,
    clientRequestId: 'req-inflight-sensor-1',
  });
  await new Promise((r) => setTimeout(r, 10));

  // Second concurrent sensor read on node 2 while node 1 is in flight must return 409 SENSOR_READ_IN_FLIGHT
  const concurrentRes = await commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 2,
    user,
    clientRequestId: 'req-inflight-sensor-2',
  });
  assert.equal(concurrentRes.status, 409);
  assert.equal(concurrentRes.error, 'SENSOR_READ_IN_FLIGHT');
  assert.equal(concurrentRes.activeRequestId, 'req-inflight-sensor-1');

  // Complete node 1 read
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'sensor',
      id: 'req-inflight-sensor-1',
      command: 'SENSOR_1',
      node: 1,
      status: 'NODATA',
      result: 'sensor_nodata',
      detail: 'SENSOR,1,NODATA',
    })
  );
  await p1;

  // Immediate repeat on node 1 (after settling) hits 429 RATE_LIMITED
  commandService.settlingUntil = 0;
  const rateRes = await commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 1,
    user,
    clientRequestId: 'req-rate-limited-1',
  });
  assert.equal(rateRes.status, 429);
  assert.equal(rateRes.error, 'RATE_LIMITED');
  assert.ok(rateRes.retryAfterMs > 0);
  assert.equal(mockMqtt.published.length, 1);
});

test('40. Priority: sensor read rejected while actuator pending, and actuator arriving during sensor read is held until sensor resolves then sent once', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness({
    timing: {
      timeoutMs: 1500,
      commandTtlMs: 5000,
      settlingIntervalMs: 40,
      sensorHoldMaxMs: 1000,
    },
  });
  const owner = { uid: 'user_owner_01', email: 'owner@test.com' };
  await db.ref('farms/home01/members/user_owner_01').set({ role: 'owner', active: true });
  bridge.requiresStatusRefresh = false;

  // Part A: Actuator pending -> sensor read rejected with 409 ACTUATOR_PENDING
  const actPromise = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'DO1_ON',
    user: owner,
    clientRequestId: 'req-act-priority-1',
  });
  await new Promise((r) => setTimeout(r, 10));

  const sensorBlocked = await commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 1,
    user: owner,
    clientRequestId: 'req-sensor-blocked-by-act',
  });
  assert.equal(sensorBlocked.status, 409);
  assert.equal(sensorBlocked.error, 'ACTUATOR_PENDING');
  assert.equal(sensorBlocked.activeRequestId, 'req-act-priority-1');

  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-act-priority-1',
      command: 'DO1_ON',
      result: 'acknowledged',
      detail: 'ACK,DO1,ON',
    })
  );
  const actRes = await actPromise;
  assert.equal(actRes.status, 200);
  assert.equal(actRes.data.result, 'acknowledged');

  // Part B: Sensor read pending -> actuator arriving during sensor read is HELD (not dropped, not sent while Home is busy),
  // then sent ONCE after sensor read completes and radio settling clears
  commandService.settlingUntil = 0;
  const pendingSensorPromise = commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 2,
    user: owner,
    clientRequestId: 'req-sensor-held-ok',
  });
  await new Promise((r) => setTimeout(r, 15));

  const heldActPromise = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'DO2_OFF',
    user: owner,
    clientRequestId: 'req-act-held-sent-once',
  });
  await new Promise((r) => setTimeout(r, 20));

  // Verify DO2_OFF is still held (0 publishes yet) while sensor read is in flight
  const publishedWhileHeld = mockMqtt.published.filter((m) => m.message.includes('req-act-held-sent-once'));
  assert.equal(publishedWhileHeld.length, 0, 'Actuator command must be held while sensor read is in flight');

  // Resolve the in-flight sensor read cleanly
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'sensor',
      id: 'req-sensor-held-ok',
      command: 'SENSOR_2',
      node: 2,
      status: 'ok',
      result: 'sensor_received',
      temp: 28.0,
      hum: 60.0,
      soil: 2100,
      light: 500,
      soil2: 2110,
      age_s: 4,
    })
  );
  const sensorRes = await pendingSensorPromise;
  assert.equal(sensorRes.status, 200);
  assert.equal(sensorRes.data.result, 'ok');

  // Wait past 40ms settling window so the held actuator publishes once
  await new Promise((r) => setTimeout(r, 70));
  const publishedAfterSensor = mockMqtt.published.filter((m) => m.message.includes('req-act-held-sent-once'));
  assert.equal(publishedAfterSensor.length, 1, 'Held actuator command must be sent exactly once');

  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-act-held-sent-once',
      command: 'DO2_OFF',
      result: 'acknowledged',
      detail: 'ACK,DO2,OFF',
    })
  );

  const heldActRes = await heldActPromise;
  assert.equal(heldActRes.status, 200);
  assert.equal(heldActRes.data.result, 'acknowledged');
  assert.equal(mockMqtt.published.filter((m) => m.message.includes('req-act-held-sent-once')).length, 1);
});

test('41. Hold expiry: actuator/STATUS held during hung sensor read expires hold at limit, marks sensor unconfirmed, and sends command once', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness({
    timing: {
      timeoutMs: 1500,
      commandTtlMs: 5000,
      settlingIntervalMs: 40,
      sensorHoldMaxMs: 70, // short hold limit for test
    },
  });
  const owner = { uid: 'user_owner_01', email: 'owner@test.com' };
  await db.ref('farms/home01/members/user_owner_01').set({ role: 'owner', active: true });
  bridge.requiresStatusRefresh = false;

  // Start a sensor read that never answers
  const hungSensorPromise = commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 3,
    user: owner,
    clientRequestId: 'req-sensor-hung-hold',
  });
  await new Promise((r) => setTimeout(r, 15));

  const statusPromise = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'P1_OFF',
    user: owner,
    clientRequestId: 'req-p1-after-hold-expiry',
  });

  // Before hold expiry (25ms < 70ms), P1_OFF must NOT be published yet
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(
    mockMqtt.published.filter((m) => m.message.includes('req-p1-after-hold-expiry')).length,
    0,
    'Actuator command must remain held until hold expiry'
  );

  // Wait past 70ms hold expiry
  await new Promise((r) => setTimeout(r, 80));
  const publishedAfterHold = mockMqtt.published.filter((m) => m.message.includes('req-p1-after-hold-expiry'));
  assert.equal(publishedAfterHold.length, 1, 'Actuator command must be sent exactly once after hold expiry');

  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-p1-after-hold-expiry',
      command: 'P1_OFF',
      result: 'acknowledged',
      detail: 'ACK,P1,OFF',
    })
  );

  const [p1Res, hungSensorRes] = await Promise.all([statusPromise, hungSensorPromise]);
  assert.equal(p1Res.status, 200);
  assert.equal(p1Res.data.result, 'acknowledged');
  assert.equal(hungSensorRes.status, 200);
  assert.equal(hungSensorRes.data.result, 'unconfirmed');
  assert.equal(bridge.requiresStatusRefresh, false, 'Hold-expired sensor read must not trigger STATUS gate');
  assert.equal(mockMqtt.published.filter((m) => m.message.includes('req-p1-after-hold-expiry')).length, 1);
});

test('42. Late sensor reply after timeout or hold-expiry preemption is ignored by ID', async () => {
  const { commandService, mockMqtt, bridge, db } = createTestHarness({
    timing: {
      timeoutMs: 40,
      commandTtlMs: 5000,
      settlingIntervalMs: 10,
      sensorHoldMaxMs: 50,
    },
  });
  const owner = { uid: 'user_owner_01', email: 'owner@test.com' };
  await db.ref('farms/home01/members/user_owner_01').set({ role: 'owner', active: true });
  bridge.requiresStatusRefresh = false;

  // Seed last good reading on node 1
  await db.ref('farms/home01/sensors/1').set({
    node: 1,
    temp: 25.0,
    hum: 55.0,
    soil: 1500,
    light: 350,
    soil2: 1520,
    age_s: 10,
    readAt: 1000000,
    lastSeenAt: 990000,
    status: 'ok',
    lastResult: 'ok',
    lastResultDetail: '',
    lastResultAt: 1000000,
  });

  // 1) Timed-out sensor read
  const timeoutRes = await commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 1,
    user: owner,
    clientRequestId: 'req-late-timeout',
  });
  assert.equal(timeoutRes.status, 200);
  assert.equal(timeoutRes.data.result, 'unconfirmed');

  // Late reply arrives with req-late-timeout -> must be ignored by ID
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'sensor',
      id: 'req-late-timeout',
      command: 'SENSOR_1',
      node: 1,
      status: 'ok',
      result: 'sensor_received',
      temp: 42.5,
      hum: 88.0,
      soil: 3999,
      light: 3999,
      soil2: 3999,
      age_s: 1,
    })
  );

  const node1Snap = await db.ref('farms/home01/sensors/1').get();
  assert.equal(node1Snap.val().temp, 25.0, 'Late reply after timeout must not overwrite stored temp');
  assert.equal(node1Snap.val().soil, 1500, 'Late reply after timeout must not overwrite stored soil');
  assert.equal(node1Snap.val().lastResult, 'unconfirmed');

  // 2) Preempted on hold expiry -> late reply also ignored by ID
  await db.ref('farms/home01/sensors/2').set({
    node: 2,
    temp: 26.0,
    hum: 57.0,
    soil: 1700,
    light: 400,
    soil2: 1710,
    age_s: 12,
    readAt: 1000000,
    lastSeenAt: 988000,
    status: 'ok',
    lastResult: 'ok',
    lastResultDetail: '',
    lastResultAt: 1000000,
  });

  // Increase timeoutMs so hold expiry (50ms) triggers before timeoutMs
  commandService.config.timing.timeoutMs = 1500;
  commandService.settlingUntil = 0;

  const heldSensorPromise = commandService.executeSensorRead({
    farmId: 'home01',
    deviceId: 'home01',
    nodeId: 2,
    user: owner,
    clientRequestId: 'req-late-hold',
  });
  await new Promise((r) => setTimeout(r, 10));

  const actPromise = commandService.executeCommand({
    farmId: 'home01',
    deviceId: 'home01',
    command: 'DO1_ON',
    user: owner,
    clientRequestId: 'req-act-triggers-hold-expire',
  });

  await new Promise((r) => setTimeout(r, 70));
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'command_result',
      id: 'req-act-triggers-hold-expire',
      command: 'DO1_ON',
      result: 'acknowledged',
      detail: 'ACK,DO1,ON',
    })
  );
  await Promise.all([heldSensorPromise, actPromise]);

  // Late reply for req-late-hold arrives after hold-expiry preemption -> must be ignored
  await mockMqtt.simulateIncoming(
    'farm/home01/reply',
    JSON.stringify({
      type: 'sensor',
      id: 'req-late-hold',
      command: 'SENSOR_2',
      node: 2,
      status: 'ok',
      result: 'sensor_received',
      temp: 99.9,
      hum: 99.9,
      soil: 4095,
      light: 4095,
      soil2: 4095,
      age_s: 0,
    })
  );

  const node2Snap = await db.ref('farms/home01/sensors/2').get();
  assert.equal(node2Snap.val().temp, 26.0, 'Late reply after hold-expiry preemption must be ignored by ID');
  assert.equal(node2Snap.val().lastResult, 'unconfirmed');
});

test('43. Route-level HTTP tests for POST /api/farm/:farmId/sensors/:nodeId/read and GET /api/farm/:farmId/sensors', async () => {
  const { db, auth, mockMqtt, bridge, commandService, testConfig } = createTestHarness({
    timing: {
      timeoutMs: 1500,
      commandTtlMs: 5000,
      settlingIntervalMs: 0,
      sensorHoldMaxMs: 6000,
    },
  });
  bridge.requiresStatusRefresh = false;

  await db.ref('farms/home01/members/user_farmer_01').set({ role: 'member', active: true });
  await db.ref('farms/home01/members/user_inactive').set({ role: 'member', active: false });

  const { app } = createApp({
    config: testConfig,
    db,
    auth,
    bridge,
    commandService,
    autoSeedMockMembership: false,
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Auth required
    const noAuthGet = await fetch(`${baseUrl}/api/farm/home01/sensors`);
    assert.equal(noAuthGet.status, 401);
    assert.equal((await noAuthGet.json()).error, 'UNAUTHORIZED');

    const badAuthPost = await fetch(`${baseUrl}/api/farm/home01/sensors/1/read`, {
      method: 'POST',
      headers: { Authorization: 'Bearer invalid', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(badAuthPost.status, 401);
    assert.equal((await badAuthPost.json()).error, 'INVALID_TOKEN');

    // 2. Wrong farm (403 FORBIDDEN on GET and POST)
    const wrongFarmGet = await fetch(`${baseUrl}/api/farm/wrong_farm/sensors`, {
      headers: { Authorization: 'Bearer mock-farmer-token' },
    });
    assert.equal(wrongFarmGet.status, 403);
    assert.equal((await wrongFarmGet.json()).error, 'FORBIDDEN');

    const wrongFarmPost = await fetch(`${baseUrl}/api/farm/wrong_farm/sensors/1/read`, {
      method: 'POST',
      headers: { Authorization: 'Bearer mock-farmer-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientRequestId: 'http-wrong-farm' }),
    });
    assert.equal(wrongFarmPost.status, 403);
    assert.equal((await wrongFarmPost.json()).error, 'FORBIDDEN');

    // 3. Inactive member (403 FORBIDDEN on GET and POST)
    const inactiveGet = await fetch(`${baseUrl}/api/farm/home01/sensors`, {
      headers: { Authorization: 'Bearer test-user:user_inactive' },
    });
    assert.equal(inactiveGet.status, 403);

    const inactivePost = await fetch(`${baseUrl}/api/farm/home01/sensors/1/read`, {
      method: 'POST',
      headers: { Authorization: 'Bearer test-user:user_inactive', 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientRequestId: 'http-inactive' }),
    });
    assert.equal(inactivePost.status, 403);

    // 4. Out-of-range node IDs (0 and 8 -> 400 INVALID_NODE)
    for (const badNode of [0, 8]) {
      const badNodeRes = await fetch(`${baseUrl}/api/farm/home01/sensors/${badNode}/read`, {
        method: 'POST',
        headers: { Authorization: 'Bearer mock-farmer-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientRequestId: `http-node-${badNode}` }),
      });
      assert.equal(badNodeRes.status, 400);
      assert.equal((await badNodeRes.json()).error, 'INVALID_NODE');
    }

    // 5. Valid POST sensor read -> 200 & reflected by GET /api/farm/:farmId/sensors
    const read1Fetch = fetch(`${baseUrl}/api/farm/home01/sensors/1/read`, {
      method: 'POST',
      headers: { Authorization: 'Bearer mock-farmer-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientRequestId: 'http-sensor-1-ok' }),
    });
    await new Promise((r) => setTimeout(r, 20));
    await mockMqtt.simulateIncoming(
      'farm/home01/reply',
      JSON.stringify({
        type: 'sensor',
        id: 'http-sensor-1-ok',
        command: 'SENSOR_1',
        node: 1,
        status: 'ok',
        result: 'sensor_received',
        temp: 27.5,
        hum: 63.0,
        soil: 2220,
        light: 780,
        soil2: 2300,
        age_s: 9,
      })
    );
    const read1Res = await read1Fetch;
    assert.equal(read1Res.status, 200);
    const read1Body = await read1Res.json();
    assert.equal(read1Body.result, 'ok');
    assert.equal(read1Body.sensor.soil, 2220);

    const getSensorsRes = await fetch(`${baseUrl}/api/farm/home01/sensors`, {
      headers: { Authorization: 'Bearer mock-farmer-token' },
    });
    assert.equal(getSensorsRes.status, 200);
    const getSensorsBody = await getSensorsRes.json();
    assert.equal(getSensorsBody.farmId, 'home01');
    assert.equal(getSensorsBody.sensors['1'].soil, 2220);

    // 6. Rate limit 429 on immediate repeat for node 1
    const rateLimitRes = await fetch(`${baseUrl}/api/farm/home01/sensors/1/read`, {
      method: 'POST',
      headers: { Authorization: 'Bearer mock-farmer-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientRequestId: 'http-sensor-1-ratelimit' }),
    });
    assert.equal(rateLimitRes.status, 429);
    const rateLimitBody = await rateLimitRes.json();
    assert.equal(rateLimitBody.error, 'RATE_LIMITED');
    assert.ok(rateLimitBody.retryAfterMs > 0);

    // 7. In-flight 409 (concurrent sensor read on node 3 while node 2 is in flight)
    const inflight2 = fetch(`${baseUrl}/api/farm/home01/sensors/2/read`, {
      method: 'POST',
      headers: { Authorization: 'Bearer mock-farmer-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientRequestId: 'http-sensor-2-inflight' }),
    });
    await new Promise((r) => setTimeout(r, 20));
    const conflict3Res = await fetch(`${baseUrl}/api/farm/home01/sensors/3/read`, {
      method: 'POST',
      headers: { Authorization: 'Bearer mock-farmer-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientRequestId: 'http-sensor-3-conflict' }),
    });
    assert.equal(conflict3Res.status, 409);
    assert.equal((await conflict3Res.json()).error, 'SENSOR_READ_IN_FLIGHT');

    await mockMqtt.simulateIncoming(
      'farm/home01/reply',
      JSON.stringify({
        type: 'sensor',
        id: 'http-sensor-2-inflight',
        command: 'SENSOR_2',
        node: 2,
        status: 'NODATA',
        result: 'sensor_nodata',
      })
    );
    await inflight2;

    // 8. ACTUATOR_PENDING 409 while actuator command is in flight
    const actFetch = fetch(`${baseUrl}/api/farm/home01/command`, {
      method: 'POST',
      headers: { Authorization: 'Bearer mock-farmer-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ command: 'DO1_ON', clientRequestId: 'http-act-1' }),
    });
    await new Promise((r) => setTimeout(r, 20));
    const sensorBlockedRes = await fetch(`${baseUrl}/api/farm/home01/sensors/4/read`, {
      method: 'POST',
      headers: { Authorization: 'Bearer mock-farmer-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientRequestId: 'http-sensor-4-act-pending' }),
    });
    assert.equal(sensorBlockedRes.status, 409);
    assert.equal((await sensorBlockedRes.json()).error, 'ACTUATOR_PENDING');

    await mockMqtt.simulateIncoming(
      'farm/home01/reply',
      JSON.stringify({
        type: 'command_result',
        id: 'http-act-1',
        command: 'DO1_ON',
        result: 'acknowledged',
        detail: 'ACK,DO1,ON',
      })
    );
    await actFetch;
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('30. parseServiceAccountJson supports raw JSON, base64 JSON, escaped newlines, and rejects invalid input safely', () => {
  const sample = {
    type: 'service_account',
    project_id: 'sinchai-2025',
    client_email: 'firebase-adminsdk@sinchai-2025.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\\nabc123\\n-----END PRIVATE KEY-----\\n',
  };

  const parsedRaw = parseServiceAccountJson(JSON.stringify(sample));
  assert.equal(parsedRaw.client_email, sample.client_email);
  assert.ok(parsedRaw.private_key.includes('\nabc123\n'));
  assert.equal(parsedRaw.private_key.includes('\\n'), false);

  const b64 = Buffer.from(JSON.stringify(sample), 'utf8').toString('base64');
  const parsedB64 = parseServiceAccountJson(b64);
  assert.equal(parsedB64.client_email, sample.client_email);
  assert.ok(parsedB64.private_key.includes('\nabc123\n'));

  assert.equal(parseServiceAccountJson('   '), null);

  assert.throws(
    () => parseServiceAccountJson('{"client_email":"a@b.com"}'),
    /client_email and private_key/
  );
  assert.throws(
    () => parseServiceAccountJson('{bad-secret-payload'),
    (err) => err instanceof Error && !err.message.includes('bad-secret-payload')
  );
});
