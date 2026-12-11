import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');

// Transpile pure-TS app modules into a temporary CJS directory so Node executes them directly
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinchai-sensor-test-'));
for (const relPath of [
  'src/localization/translations.ts',
  'src/utils/helpers.ts',
  'src/utils/pumpState.ts',
  'src/utils/sensorState.ts',
]) {
  const srcPath = path.join(appRoot, relPath);
  const outPath = path.join(tmpDir, relPath.replace(/\.ts$/, '.js'));
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const source = fs.readFileSync(srcPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  fs.writeFileSync(outPath, transpiled.outputText, 'utf8');
}

const {
  SENSOR_NODE_IDS,
  canRefreshSensorNode,
  formatRateLimitCountdown,
  formatSensorField,
  getSensorNodeDisplay,
} = require(path.join(tmpDir, 'src/utils/sensorState.js'));
const { translations } = require(path.join(tmpDir, 'src/localization/translations.js'));

test.after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function makeT(lang) {
  return (key) => translations[lang][key];
}

test('Sensor node list covers exactly nodes 1..7', () => {
  assert.deepEqual([...SENSOR_NODE_IDS], [1, 2, 3, 4, 5, 6, 7]);
});

test('ok state formats temp, hum, raw soil, raw soil2, raw light and age without moisture calibration', () => {
  const t = makeT('en');
  const now = 1_750_000_100_000;
  const display = getSensorNodeDisplay(
    1,
    {
      node: 1,
      temp: 28.4,
      hum: 61.5,
      soil: 2450,
      soil2: 2610,
      light: 890,
      age_s: 15,
      readAt: now - 5_000,
      lastSeenAt: now - 20_000,
      status: 'ok',
      lastResult: 'ok',
    },
    now,
    'en',
    t
  );

  assert.equal(display.cardState, 'ok');
  assert.equal(display.badgeLabel, 'OK');
  assert.equal(display.temp.text, '28.4 °C');
  assert.equal(display.hum.text, '61.5 %');
  assert.equal(display.soil.text, '2450 (raw ADC)');
  assert.equal(display.soil2.text, '2610 (raw ADC)');
  assert.equal(display.light.text, '890 (raw ADC)');
  assert.equal(display.age.ageText, '20s ago');
  assert.ok(display.age.lastGoodTimeText);
});

test('stale state displays Stale badge without hiding stored raw values', () => {
  const now = 1_750_000_500_000;
  const record = {
    node: 2,
    temp: 30.2,
    hum: 54.0,
    soil: 1990,
    soil2: 2010,
    light: 420,
    age_s: 185,
    readAt: now,
    lastSeenAt: now - 185_000,
    status: 'stale',
    lastResult: 'stale',
  };

  const enDisplay = getSensorNodeDisplay(2, record, now, 'en', makeT('en'));
  assert.equal(enDisplay.cardState, 'stale');
  assert.equal(enDisplay.badgeLabel, 'Stale');
  assert.equal(enDisplay.soil.text, '1990 (raw ADC)');
  assert.equal(enDisplay.age.ageText, '3m ago');

  const hiDisplay = getSensorNodeDisplay(2, record, now, 'hi', makeT('hi'));
  assert.equal(hiDisplay.badgeLabel, 'पुराना (Stale)');
  assert.equal(hiDisplay.soil.text, '1990 (रॉ ADC)');
  assert.equal(hiDisplay.age.ageText, '3 मि. पहले');
});

test('no_data and missing records display "No data" and never zero', () => {
  const tEn = makeT('en');
  const tHi = makeT('hi');
  const now = 1_750_000_000_000;

  const missingDisplay = getSensorNodeDisplay(3, undefined, now, 'en', tEn);
  assert.equal(missingDisplay.cardState, 'no_data');
  assert.equal(missingDisplay.badgeLabel, 'No data');
  assert.equal(missingDisplay.temp.text, 'No data');
  assert.equal(missingDisplay.soil.text, 'No data');
  assert.equal(missingDisplay.age.ageText, 'No data');

  const noDataRecord = getSensorNodeDisplay(
    3,
    {
      node: 3,
      temp: null,
      hum: null,
      soil: null,
      soil2: null,
      light: null,
      age_s: null,
      readAt: now,
      lastSeenAt: null,
      status: 'no_data',
      lastResult: 'no_data',
    },
    now,
    'hi',
    tHi
  );
  assert.equal(noDataRecord.cardState, 'no_data');
  assert.equal(noDataRecord.badgeLabel, 'कोई डेटा नहीं');
  assert.equal(noDataRecord.soil.text, 'कोई डेटा नहीं');
});

test('-999 or "sensor_error" marks only the affected temp/hum field as "Sensor error"', () => {
  const t = makeT('en');
  const now = 1_750_000_000_000;

  // Backend mapped "sensor_error" on temp, valid hum
  const mapped = getSensorNodeDisplay(
    4,
    {
      node: 4,
      temp: 'sensor_error',
      hum: 64.2,
      soil: 2200,
      soil2: 2300,
      light: 500,
      age_s: 5,
      readAt: now,
      lastSeenAt: now - 5_000,
      status: 'ok',
    },
    now,
    'en',
    t
  );
  assert.equal(mapped.temp.isError, true);
  assert.equal(mapped.temp.text, 'Sensor error');
  assert.equal(mapped.hum.isError, false);
  assert.equal(mapped.hum.text, '64.2 %');
  assert.equal(mapped.soil.text, '2200 (raw ADC)');

  // Raw -999 on hum, valid temp, localized Hindi
  const rawField = formatSensorField('hum', -999, makeT('hi'));
  assert.equal(rawField.isError, true);
  assert.equal(rawField.text, 'सेंसर त्रुटि');
});

test('controller_error and unconfirmed show their state and preserve last good values + timestamp when available', () => {
  const t = makeT('en');
  const now = 1_750_000_120_000;
  const lastSeenAt = now - 90_000;

  const ctrlErr = getSensorNodeDisplay(
    5,
    {
      node: 5,
      temp: 26.5,
      hum: 58.0,
      soil: 1800,
      soil2: 1820,
      light: 610,
      age_s: 30,
      readAt: now - 60_000,
      lastSeenAt,
      status: 'ok',
      lastResult: 'controller_error',
      lastResultDetail: 'ERROR,EXTENSION_NO_RESPONSE',
      lastResultAt: now - 10_000,
    },
    now,
    'en',
    t
  );
  assert.equal(ctrlErr.cardState, 'controller_error');
  assert.equal(ctrlErr.badgeLabel, 'Controller error');
  assert.equal(ctrlErr.hasPreservedValues, true);
  assert.equal(ctrlErr.temp.text, '26.5 °C');
  assert.equal(ctrlErr.soil.text, '1800 (raw ADC)');
  assert.ok(ctrlErr.age.lastGoodTimeText);
  assert.equal(ctrlErr.detailText, 'ERROR,EXTENSION_NO_RESPONSE');

  const unconf = getSensorNodeDisplay(
    6,
    {
      node: 6,
      temp: null,
      hum: null,
      soil: null,
      soil2: null,
      light: null,
      age_s: null,
      readAt: now,
      lastSeenAt: null,
      status: 'no_data',
      lastResult: 'unconfirmed',
      lastResultDetail: 'Timeout without reply',
    },
    now,
    'en',
    t
  );
  assert.equal(unconf.cardState, 'unconfirmed');
  assert.equal(unconf.badgeLabel, 'Unconfirmed');
  assert.equal(unconf.hasPreservedValues, false);
  assert.equal(unconf.soil.text, 'No data');
});

test('canRefreshSensorNode allows any active farm member and disables during pending actuator, pending sensor read, or 429 countdown', () => {
  const base = {
    nodeId: 1,
    isDemoMode: false,
    isDirectMqttMode: false,
    backendReachable: true,
    farmRole: 'member',
    actuatorRequestStatus: 'idle',
    sensorReadPendingNode: null,
    isSettling: false,
    rateLimitRemainingSec: 0,
  };

  for (const role of ['owner', 'admin', 'member', 'worker']) {
    const res = canRefreshSensorNode({ ...base, farmRole: role });
    assert.equal(res.enabled, true, `Role ${role} must be allowed to refresh sensors`);
  }

  assert.equal(canRefreshSensorNode({ ...base, farmRole: null }).enabled, false);
  assert.equal(canRefreshSensorNode({ ...base, isDemoMode: true }).enabled, false);
  assert.equal(canRefreshSensorNode({ ...base, backendReachable: false }).enabled, false);

  const actPending = canRefreshSensorNode({ ...base, actuatorRequestStatus: 'pending' });
  assert.equal(actPending.enabled, false);
  assert.equal(actPending.disabledReasonKey, 'sensorDisabledActuatorPending');

  const sameSensorPending = canRefreshSensorNode({ ...base, sensorReadPendingNode: 1 });
  assert.equal(sameSensorPending.enabled, false);
  assert.equal(sameSensorPending.disabledReasonKey, 'sensorRefreshing');

  const otherSensorPending = canRefreshSensorNode({ ...base, sensorReadPendingNode: 3 });
  assert.equal(otherSensorPending.enabled, false);
  assert.equal(otherSensorPending.disabledReasonKey, 'sensorDisabledOtherPending');

  const rateLimited = canRefreshSensorNode({ ...base, rateLimitRemainingSec: 7 });
  assert.equal(rateLimited.enabled, false);
  assert.equal(rateLimited.disabledReasonKey, 'sensorDisabledRateLimited');
  assert.equal(formatRateLimitCountdown(7, makeT('en')), 'Wait 7s before refreshing');
  assert.equal(
    formatRateLimitCountdown(7, makeT('hi')),
    'दोबारा पढ़ने के लिए 7 सेकंड प्रतीक्षा करें'
  );
});
