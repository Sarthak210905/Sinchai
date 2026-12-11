/**
 * Firebase RTDB Security Rules Tests
 *
 * These tests validate the RTDB rules in backend/database.rules.json
 * against the security requirements. They are SEPARATE from the mocked
 * backend unit tests in bridge.test.js.
 *
 * Requirements:
 *   - Firebase Local Emulator Suite must be installed and the RTDB emulator running
 *     on port 9000, OR these tests use the @firebase/rules-unit-testing library
 *     which spawns its own test environment.
 *
 * Run:
 *   node --test test/rules.test.js
 *
 * If the Firebase emulator is not available, these tests will be skipped
 * with a clear message rather than silently passing.
 */

process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// Try to load @firebase/rules-unit-testing
let rulesTestingAvailable = false;
let initializeTestEnvironment, assertFails, assertSucceeds, RulesTestEnvironment;

try {
  const rut = require('@firebase/rules-unit-testing');
  initializeTestEnvironment = rut.initializeTestEnvironment;
  assertFails = rut.assertFails;
  assertSucceeds = rut.assertSucceeds;
  rulesTestingAvailable = true;
} catch {
  // Module not installed
}

// Load rules JSON
const rulesPath = path.join(__dirname, '..', 'database.rules.json');
const rulesContent = fs.existsSync(rulesPath) ? fs.readFileSync(rulesPath, 'utf8') : null;

// ──────────────────────────────────────────────────────────────
// If @firebase/rules-unit-testing is NOT available, run a
// structural validation of the rules JSON instead.
// These tests verify the rules file structure matches security
// requirements without needing the Firebase emulator.
// ──────────────────────────────────────────────────────────────

test('Rules file exists and is valid JSON', () => {
  assert.ok(rulesContent, 'database.rules.json must exist');
  const rules = JSON.parse(rulesContent);
  assert.ok(rules.rules, 'Rules must have a "rules" root');
  assert.ok(rules.rules.farms, 'Rules must have "farms" node');
  assert.ok(rules.rules.users, 'Rules must have "users" node');
});

test('No home01 bypasses exist in rules', () => {
  assert.ok(rulesContent, 'database.rules.json must exist');
  const occurrences = (rulesContent.match(/home01/g) || []).length;
  assert.equal(occurrences, 0, `Found ${occurrences} occurrences of "home01" in rules — all bypasses must be removed`);
});

test('No root-level .read or .write that would override children', () => {
  const rules = JSON.parse(rulesContent);

  // Root level must NOT have .read or .write
  assert.equal(rules.rules['.read'], undefined, 'Root must not have .read (would override all children)');
  assert.equal(rules.rules['.write'], undefined, 'Root must not have .write (would override all children)');

  // farms node must NOT have .read or .write at the collection level
  assert.equal(rules.rules.farms['.read'], undefined, 'farms/ must not have .read (would override per-farm rules)');
  assert.equal(rules.rules.farms['.write'], undefined, 'farms/ must not have .write (would override per-farm rules)');

  // $farmId must NOT have .read or .write at the farm level
  assert.equal(rules.rules.farms['$farmId']['.read'], undefined, '$farmId must not have .read');
  assert.equal(rules.rules.farms['$farmId']['.write'], undefined, '$farmId must not have .write');
});

test('inFlightLock denies client reads', () => {
  const rules = JSON.parse(rulesContent);
  const lockRules = rules.rules.farms['$farmId'].hardware['$deviceId'].inFlightLock;
  assert.ok(lockRules, 'inFlightLock rules must exist');
  assert.equal(lockRules['.read'], false, 'inFlightLock .read must be false (deny client reads)');
  assert.equal(lockRules['.write'], false, 'inFlightLock .write must be false (deny client writes)');
});

test('members: client writes denied (.write: false) and ordinary users only read own membership', () => {
  const rules = JSON.parse(rulesContent);
  const membersRules = rules.rules.farms['$farmId'].members;

  // Client write must be false
  assert.equal(membersRules['.write'], false, 'members .write must be strictly false (no client self-provisioning)');

  // Per-uid rule: only own uid
  const uidRule = membersRules['$uid'];
  assert.ok(uidRule, 'members/$uid rule must exist');
  assert.ok(uidRule['.read'].includes('auth.uid === $uid'), 'Individual member read must check auth.uid === $uid');

  // Parent members .read: parenthesized role expression for admin/owner with active: true
  const membersParentRead = membersRules['.read'];
  assert.ok(membersParentRead, 'members parent .read must exist for admin/owner listing');
  assert.ok(
    membersParentRead.includes("active").valueOf() && membersParentRead.includes("admin") && membersParentRead.includes("owner"),
    'Role expression must check active: true and parenthesized role check'
  );
});

test('All hardware state/connection/diagnostics require explicit farm membership (no profile farmName fallback)', () => {
  const rules = JSON.parse(rulesContent);
  const device = rules.rules.farms['$farmId'].hardware['$deviceId'];

  for (const node of ['state', 'connection', 'diagnostics']) {
    const readRule = device[node]['.read'];
    assert.ok(readRule, `${node} must have a .read rule`);
    assert.ok(readRule.includes('members'), `${node} .read must check farm membership`);
    assert.ok(readRule.includes('auth != null'), `${node} .read must require authentication`);
    assert.ok(!readRule.includes('farmName'), `${node} .read must NOT contain profile farmName fallback`);
    assert.ok(!readRule.includes('home01'), `${node} .read must NOT contain home01 bypass`);
  }
});

test('All hardware nodes deny client writes', () => {
  const rules = JSON.parse(rulesContent);
  const device = rules.rules.farms['$farmId'].hardware['$deviceId'];

  for (const node of ['state', 'connection', 'inFlightLock']) {
    assert.equal(device[node]['.write'], false, `${node} .write must be false`);
  }

  // requests/$requestId
  const reqRules = device.requests['$requestId'];
  assert.equal(reqRules['.write'], false, 'requests/$requestId .write must be false');
});

test('Users can only read/write their own profile', () => {
  const rules = JSON.parse(rulesContent);
  const userRules = rules.rules.users['$uid'];
  assert.ok(userRules['.read'].includes('auth.uid === $uid'));
  assert.ok(userRules['.write'].includes('auth.uid === $uid'));
});

test('App listener paths match permitted read paths', () => {
  const rules = JSON.parse(rulesContent);
  const device = rules.rules.farms['$farmId'].hardware['$deviceId'];

  // App listens to these paths in backend mode (from MqttContext.tsx):
  //   farms/${farmId}/hardware/${deviceId}/state
  //   farms/${farmId}/hardware/${deviceId}/connection
  //   farms/${farmId}/hardware/${deviceId}/diagnostics
  // Each must have an explicit .read rule that allows farm members.

  const paths = ['state', 'connection', 'diagnostics'];
  for (const p of paths) {
    assert.ok(device[p], `Path hardware/$deviceId/${p} must exist in rules`);
    assert.ok(device[p]['.read'], `Path hardware/$deviceId/${p} must have .read rule`);
    // Verify rule allows members
    assert.ok(
      device[p]['.read'].includes('members'),
      `Path ${p} .read must reference members for farm membership check`
    );
  }

  // Verify NO broad parent .read on hardware or $deviceId that would
  // implicitly grant access to all children
  assert.equal(device['.read'], undefined,
    '$deviceId must NOT have parent .read (would expose all children including inFlightLock)');
  const hw = rules.rules.farms['$farmId'].hardware;
  assert.equal(hw['.read'], undefined,
    'hardware must NOT have parent .read (would expose all devices)');
});

test('requests require current farm membership — revoked members denied even with requestedBy match', () => {
  const rules = JSON.parse(rulesContent);
  const reqRule = rules.rules.farms['$farmId'].hardware['$deviceId'].requests['$requestId']['.read'];
  assert.ok(reqRule.includes('members'), 'Request read must require current farm membership');
  assert.ok(reqRule.includes('requestedBy'), 'Request read must check requestedBy for worker visibility');
  assert.ok(reqRule.includes('admin') && reqRule.includes('owner'), 'Request read must allow admin and owner');
  assert.ok(!reqRule.includes('home01'), 'Request read must NOT have home01 bypass');

  // Verify membership is an outer AND condition (membership.active === true && (...))
  // so that requestedBy alone CANNOT bypass revoked membership
  assert.match(
    reqRule,
    /members.*active.*=== true\s*&&\s*\(.*requestedBy/,
    'Membership must be conjuncted with requestedBy/role so revoked members are blocked'
  );
});

test('pump rules preserved for unrelated functionality', () => {
  const rules = JSON.parse(rulesContent);
  assert.ok(rules.rules.pump, 'pump node must be preserved');
  assert.ok(rules.rules.pump['.read'], 'pump .read must be preserved');
  assert.ok(rules.rules.pump['.write'], 'pump .write must be preserved');
});

test('P1 pump role enforcement cannot be bypassed via RTDB client writes', () => {
  const rules = JSON.parse(rulesContent);
  const farm = rules.rules.farms['$farmId'];
  const device = farm.hardware['$deviceId'];

  // Members/workers can read pump P1 status from hardware/$deviceId/state
  assert.ok(device.state['.read'].includes('active'), 'state .read allows active farm members');
  // Clients cannot forge P1 state or submit P1 commands directly via RTDB
  assert.equal(device.state['.write'], false, 'state .write must be false');
  assert.equal(device.requests['$requestId']['.write'], false, 'requests .write must be false');
  // Members/workers cannot elevate their own role to owner/admin
  assert.equal(farm.members['.write'], false, 'members .write must be false');
  assert.equal(farm.members['$uid']['.write'], undefined, 'members/$uid must not allow client .write');
});

test('Sensor readings at farms/$farmId/sensors/$nodeId allow active member read only and deny all client writes', () => {
  const rules = JSON.parse(rulesContent);
  const farm = rules.rules.farms['$farmId'];
  assert.ok(farm.sensors, 'farms/$farmId/sensors rule must exist');
  assert.ok(farm.sensors['$nodeId'], 'farms/$farmId/sensors/$nodeId rule must exist');

  const nodeRule = farm.sensors['$nodeId'];
  assert.ok(nodeRule['.read'].includes('auth != null'), 'sensors .read requires auth != null');
  assert.ok(nodeRule['.read'].includes("root.child('farms').child($farmId).child('members').child(auth.uid).child('active').val() === true"), 'sensors .read requires active farm member');
  assert.ok(!nodeRule['.read'].includes('home01'), 'sensors .read must not hardcode home01 bypass');
  assert.ok(!nodeRule['.read'].includes('farmName'), 'sensors .read must not use farmName bypass');
  assert.equal(nodeRule['.write'], false, 'sensors/$nodeId .write must be false (backend-only)');
  assert.equal(farm.sensors['.write'], undefined, 'sensors container must not allow client .write');
});

// ──────────────────────────────────────────────────────────────
// EMULATOR-BASED TESTS (only run if @firebase/rules-unit-testing available)
// ──────────────────────────────────────────────────────────────

if (!rulesTestingAvailable) {
  test('SKIPPED: Emulator-based rules tests require @firebase/rules-unit-testing', { skip: true }, () => {
    // Install with: npm install --save-dev @firebase/rules-unit-testing
    // Then run the Firebase RTDB emulator: firebase emulators:start --only database
    // These tests will then run against the live emulator.
  });
} else {
  // These tests require:
  // 1. npm install --save-dev @firebase/rules-unit-testing
  // 2. Firebase RTDB Emulator running on port 9000
  //    OR the test environment auto-provisions one (requires Java)

  let testEnv;

  test('Emulator: Setup test environment', async () => {
    try {
      testEnv = await initializeTestEnvironment({
        projectId: 'sinchai-rules-test',
        database: {
          rules: rulesContent,
          host: 'localhost',
          port: 9000,
        },
      });
    } catch (err) {
      // If emulator isn't running, skip gracefully
      console.log(`[Rules Test] Cannot connect to RTDB emulator: ${err.message}`);
      console.log('[Rules Test] Start the emulator with: firebase emulators:start --only database');
      testEnv = null;
    }
  });

  test('Emulator: Unauthenticated user denied', async (t) => {
    if (!testEnv) return t.skip('Emulator not available');

    const unauthed = testEnv.unauthenticatedContext();
    const dbRef = unauthed.database();

    // Cannot read state
    await assertFails(dbRef.ref('farms/home01/hardware/home01/state').get());
    // Cannot read connection
    await assertFails(dbRef.ref('farms/home01/hardware/home01/connection').get());
    // Cannot read diagnostics
    await assertFails(dbRef.ref('farms/home01/hardware/home01/diagnostics').get());
    // Cannot read members
    await assertFails(dbRef.ref('farms/home01/members').get());
  });

  test('Emulator: Authenticated non-member denied for home01', async (t) => {
    if (!testEnv) return t.skip('Emulator not available');

    // Seed membership data
    const admin = testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.database();
      await db.ref('farms/home01/members/real_member').set({ role: 'owner' });
    });
    await admin;

    const stranger = testEnv.authenticatedContext('stranger_uid', { email: 'stranger@test.com' });
    const db = stranger.database();

    // Non-member cannot read state (no home01 bypass)
    await assertFails(db.ref('farms/home01/hardware/home01/state').get());
    await assertFails(db.ref('farms/home01/hardware/home01/connection').get());
    await assertFails(db.ref('farms/home01/hardware/home01/diagnostics').get());
  });

  test('Emulator: Authenticated non-member denied for another farm', async (t) => {
    if (!testEnv) return t.skip('Emulator not available');

    const admin = testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref('farms/farm_xyz/members/owner_xyz').set({ role: 'owner' });
    });
    await admin;

    const stranger = testEnv.authenticatedContext('stranger_uid');
    const db = stranger.database();

    await assertFails(db.ref('farms/farm_xyz/hardware/home01/state').get());
  });

  test('Emulator: Authorised member can read permitted hardware data', async (t) => {
    if (!testEnv) return t.skip('Emulator not available');

    const memberUid = 'authorized_farmer';
    const admin = testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.database();
      await db.ref('farms/home01/members/' + memberUid).set({ role: 'member' });
      await db.ref('farms/home01/hardware/home01/state').set({ outputs: { DO1: { state: 'ON' } } });
      await db.ref('farms/home01/hardware/home01/connection').set({ status: 'online' });
      await db.ref('farms/home01/hardware/home01/diagnostics').set([{ message: 'test' }]);
    });
    await admin;

    const member = testEnv.authenticatedContext(memberUid);
    const db = member.database();

    await assertSucceeds(db.ref('farms/home01/hardware/home01/state').get());
    await assertSucceeds(db.ref('farms/home01/hardware/home01/connection').get());
    await assertSucceeds(db.ref('farms/home01/hardware/home01/diagnostics').get());
  });

  test('Emulator: Client cannot write state, requests, locks, or memberships', async (t) => {
    if (!testEnv) return t.skip('Emulator not available');

    const memberUid = 'authorized_farmer';
    // Ensure member exists
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref('farms/home01/members/' + memberUid).set({ role: 'member' });
    });

    const member = testEnv.authenticatedContext(memberUid);
    const db = member.database();

    // Cannot write state
    await assertFails(db.ref('farms/home01/hardware/home01/state').set({ hacked: true }));
    // Cannot write connection
    await assertFails(db.ref('farms/home01/hardware/home01/connection').set({ hacked: true }));
    // Cannot write inFlightLock
    await assertFails(db.ref('farms/home01/hardware/home01/inFlightLock').set({ active: true }));
    // Cannot write requests
    await assertFails(db.ref('farms/home01/hardware/home01/requests/fake-req').set({ command: 'DO1_ON' }));
    // Cannot write diagnostics (no .write rule)
    await assertFails(db.ref('farms/home01/hardware/home01/diagnostics').set([{ fake: true }]));
  });

  test('Emulator: User cannot grant themselves membership/admin', async (t) => {
    if (!testEnv) return t.skip('Emulator not available');

    const attackerUid = 'attacker_uid';
    const attacker = testEnv.authenticatedContext(attackerUid);
    const db = attacker.database();

    // Cannot write to members to add self (unless they're the first user creating the farm)
    // With existing data, .write requires owner role in existing data
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref('farms/home01/members/real_owner').set({ role: 'owner' });
    });

    // Attacker tries to add themselves
    await assertFails(db.ref('farms/home01/members/' + attackerUid).set({ role: 'admin' }));
    await assertFails(db.ref('farms/home01/members/' + attackerUid).set({ role: 'owner' }));
  });

  test('Emulator: inFlightLock not readable by any client', async (t) => {
    if (!testEnv) return t.skip('Emulator not available');

    const memberUid = 'authorized_farmer';
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await ctx.database().ref('farms/home01/members/' + memberUid).set({ role: 'owner' });
      await ctx.database().ref('farms/home01/hardware/home01/inFlightLock').set({ active: false });
    });

    const member = testEnv.authenticatedContext(memberUid);
    const db = member.database();

    await assertFails(db.ref('farms/home01/hardware/home01/inFlightLock').get());
  });

  test('Emulator: Cleanup', async (t) => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });
}
