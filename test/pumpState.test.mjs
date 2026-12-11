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

// Transpile pure-TS app modules into a temporary CJS directory so Node can execute them directly
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinchai-app-test-'));
for (const relPath of [
  'src/localization/translations.ts',
  'src/utils/helpers.ts',
  'src/utils/pumpState.ts',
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
  DEFAULT_P1_MAX_AGE_MS,
  describePumpOutcome,
  formatRelativeAge,
  getPumpDisplayInfo,
  isExpectedPumpAck,
  isPumpControlRole,
  normalizeClientPumpItem,
} = require(path.join(tmpDir, 'src/utils/pumpState.js'));
const { translations } = require(path.join(tmpDir, 'src/localization/translations.js'));

test.after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function makeT(lang) {
  return (key) => translations[lang][key];
}

test('P1 role helper allows owner and admin only', () => {
  assert.equal(isPumpControlRole('owner'), true);
  assert.equal(isPumpControlRole('admin'), true);
  assert.equal(isPumpControlRole('member'), false);
  assert.equal(isPumpControlRole('worker'), false);
  assert.equal(isPumpControlRole(null), false);
  assert.equal(isPumpControlRole(undefined), false);
});

test('isExpectedPumpAck strictly validates ACK,P1,ON and ACK,P1,OFF', () => {
  assert.equal(isExpectedPumpAck('P1_ON', 'ACK,P1,ON'), true);
  assert.equal(isExpectedPumpAck('P1_OFF', 'ACK,P1,OFF'), true);
  assert.equal(isExpectedPumpAck('P1_ON', 'ACK,P1,OFF'), false);
  assert.equal(isExpectedPumpAck('P1_ON', 'ACK,V9,ON'), false);
  assert.equal(isExpectedPumpAck('P1_OFF', ''), false);
});

test('UNKNOWN P1 state is labeled not confirmed and never shown as OFF', () => {
  const now = 1_750_000_000_000;
  const infoEn = getPumpDisplayInfo(
    { state: 'UNKNOWN', source: 'NONE', ackAt: null, lastConfirmedState: null, lastConfirmedAt: null },
    now,
    'en',
    makeT('en')
  );
  assert.equal(infoEn.stateLabel, 'UNKNOWN (Not confirmed)');
  assert.equal(infoEn.sourceLabel, 'Not confirmed');
  assert.equal(infoEn.lastAckTimeText, 'Never confirmed');
  assert.equal(infoEn.lastConfirmedAgeText, null);
});

test('Stale P1 ON (>30 min) reverts to UNKNOWN while showing Last confirmed ON, <age> ago', () => {
  const ackAt = 1_750_000_000_000;
  const now = ackAt + DEFAULT_P1_MAX_AGE_MS + 5 * 60 * 1000; // 35m later
  const raw = {
    state: 'ON',
    source: 'ACK',
    ackAt,
    lastConfirmedState: 'ON',
    lastConfirmedAt: ackAt,
  };

  const normalized = normalizeClientPumpItem(raw, now);
  assert.equal(normalized.state, 'UNKNOWN');
  assert.equal(normalized.source, 'NONE');

  const infoEn = getPumpDisplayInfo(raw, now, 'en', makeT('en'));
  assert.equal(infoEn.stateLabel, 'UNKNOWN (Not confirmed)');
  assert.equal(infoEn.lastConfirmedAgeText, 'Last confirmed ON, 35m ago');

  const infoHi = getPumpDisplayInfo(raw, now, 'hi', makeT('hi'));
  assert.equal(infoHi.stateLabel, 'अज्ञात (पुष्टि नहीं हुई)');
  assert.equal(infoHi.lastConfirmedAgeText, 'अंतिम पुष्टि: चालू (ON), 35 मि. पहले');
});

test('formatRelativeAge formats seconds, minutes, hours, and days', () => {
  const base = 1_750_000_000_000;
  assert.equal(formatRelativeAge(base, base + 15_000, 'en'), 'just now');
  assert.equal(formatRelativeAge(base, base + 12 * 60_000, 'en'), '12m ago');
  assert.equal(formatRelativeAge(base, base + 90 * 60_000, 'en'), '1h 30m ago');
  assert.equal(formatRelativeAge(base, base + 25 * 3600_000, 'en'), '1d ago');
});

test('describePumpOutcome handles acknowledged, unconfirmed, and ERROR,P1_NOT_CONFIGURED', () => {
  const t = makeT('en');

  const ack = describePumpOutcome(
    { command: 'P1_ON', result: 'acknowledged', detail: 'ACK,P1,ON', timestamp: 1, id: '1' },
    t
  );
  assert.equal(ack?.resultBadge, 'acknowledged');
  assert.equal(ack?.tone, 'success');

  const unconfirmed = describePumpOutcome(
    { command: 'P1_ON', result: 'unconfirmed', detail: 'Timeout', timestamp: 1, id: '2' },
    t
  );
  assert.equal(unconfirmed?.resultBadge, 'unconfirmed');
  assert.equal(unconfirmed?.tone, 'warn');

  const notCfg = describePumpOutcome(
    {
      command: 'P1_ON',
      result: 'controller_error',
      detail: 'ERROR,P1_NOT_CONFIGURED',
      timestamp: 1,
      id: '3',
    },
    t
  );
  assert.equal(notCfg?.resultBadge, 'controller_error');
  assert.equal(notCfg?.tone, 'error');
  assert.match(notCfg?.explanation || '', /P1_NOT_CONFIGURED/);
});

test('English and Hindi translation keys stay in sync', () => {
  const enKeys = Object.keys(translations.en).sort();
  const hiKeys = Object.keys(translations.hi).sort();
  assert.deepEqual(enKeys, hiKeys);
  assert.equal(
    translations.en.pumpStarterWarning,
    'This switches a pump starter. Make sure the pump and water source are safe to run.'
  );
  assert.ok(translations.hi.pumpStarterWarning.length > 0);
});
