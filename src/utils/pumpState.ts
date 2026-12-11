import type { FarmMemberRole, LastCommandOutcome, MqttCommand, OutputItemState } from '../types';
import type { Language, TranslationKey } from '../localization/translations';
import { formatTimestamp } from './helpers';

export const PUMP_CONTROL_ROLES: readonly FarmMemberRole[] = ['owner', 'admin'];
export const DEFAULT_P1_MAX_AGE_MS = 30 * 60 * 1000;

export function normalizeClientPumpItem(
  p1: OutputItemState | undefined,
  nowMs: number = Date.now(),
  maxAgeMs: number = DEFAULT_P1_MAX_AGE_MS
): OutputItemState {
  if (!p1) {
    return {
      state: 'UNKNOWN',
      source: 'NONE',
      ackAt: null,
      lastConfirmedState: null,
      lastConfirmedAt: null,
    };
  }

  if (
    maxAgeMs > 0 &&
    (p1.state === 'ON' || p1.state === 'OFF') &&
    typeof p1.ackAt === 'number' &&
    nowMs - p1.ackAt >= maxAgeMs
  ) {
    return {
      state: 'UNKNOWN',
      source: 'NONE',
      ackAt: null,
      lastConfirmedState: p1.lastConfirmedState ?? p1.state,
      lastConfirmedAt: p1.lastConfirmedAt ?? p1.ackAt,
    };
  }

  return p1;
}

export function isPumpControlRole(role: FarmMemberRole | null | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

export function isPumpCommand(cmd: MqttCommand | string | null | undefined): boolean {
  return cmd === 'P1_ON' || cmd === 'P1_OFF';
}

export function isExpectedPumpAck(cmd: MqttCommand | string, detail?: string): boolean {
  if (cmd === 'P1_ON') return detail === 'ACK,P1,ON';
  if (cmd === 'P1_OFF') return detail === 'ACK,P1,OFF';
  return false;
}

export function formatRelativeAge(
  timestampMs: number,
  nowMs: number = Date.now(),
  lang: Language = 'en'
): string {
  const diffMs = Math.max(0, nowMs - timestampMs);
  const totalSeconds = Math.floor(diffMs / 1000);

  if (totalSeconds < 60) {
    return lang === 'hi' ? 'अभी' : 'just now';
  }

  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) {
    return lang === 'hi' ? `${totalMinutes} मि. पहले` : `${totalMinutes}m ago`;
  }

  const hours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (hours < 24) {
    if (lang === 'hi') {
      return remMinutes > 0 ? `${hours} घं. ${remMinutes} मि. पहले` : `${hours} घं. पहले`;
    }
    return remMinutes > 0 ? `${hours}h ${remMinutes}m ago` : `${hours}h ago`;
  }

  const days = Math.floor(hours / 24);
  return lang === 'hi' ? `${days} दिन पहले` : `${days}d ago`;
}

export interface PumpDisplayInfo {
  stateLabel: string;
  sourceLabel: string;
  lastAckTimeText: string;
  lastConfirmedAgeText: string | null;
}

export function getPumpDisplayInfo(
  rawP1: OutputItemState | undefined,
  nowMs: number,
  lang: Language,
  t: (key: TranslationKey) => string
): PumpDisplayInfo {
  const p1 = normalizeClientPumpItem(rawP1, nowMs);
  const state = p1.state || 'UNKNOWN';
  const source = p1.source || 'NONE';

  let stateLabel = t('pumpStateUnknown');
  if (state === 'ON') stateLabel = t('pumpStateOn');
  else if (state === 'OFF') stateLabel = t('pumpStateOff');
  else if (state === 'UNCERTAIN') stateLabel = t('pumpStateUncertain');

  const sourceLabel = source === 'ACK' ? t('pumpSourceAck') : t('pumpSourceNone');

  const lastConfirmedAt = p1?.lastConfirmedAt ?? p1?.ackAt ?? null;
  const lastConfirmedState =
    p1?.lastConfirmedState ?? (state === 'ON' || state === 'OFF' ? state : null);

  const lastAckTimeText =
    typeof lastConfirmedAt === 'number' && lastConfirmedAt > 0
      ? formatTimestamp(lastConfirmedAt, t)
      : t('pumpNeverConfirmed');

  let lastConfirmedAgeText: string | null = null;
  if (
    typeof lastConfirmedAt === 'number' &&
    lastConfirmedAt > 0 &&
    (lastConfirmedState === 'ON' || lastConfirmedState === 'OFF')
  ) {
    const age = formatRelativeAge(lastConfirmedAt, nowMs, lang);
    const stateWord =
      lastConfirmedState === 'ON' ? t('turnOn') : t('turnOff');
    lastConfirmedAgeText =
      lang === 'hi'
        ? `${t('pumpLastConfirmedPrefix')} ${stateWord} (${lastConfirmedState}), ${age}`
        : `${t('pumpLastConfirmedPrefix')} ${lastConfirmedState}, ${age}`;
  }

  return {
    stateLabel,
    sourceLabel,
    lastAckTimeText,
    lastConfirmedAgeText,
  };
}

export interface PumpOutcomeSummary {
  resultBadge: string;
  explanation: string;
  tone: 'success' | 'warn' | 'error';
}

export function describePumpOutcome(
  outcome: LastCommandOutcome | null,
  t: (key: TranslationKey) => string
): PumpOutcomeSummary | null {
  if (!outcome || !isPumpCommand(outcome.command)) {
    return null;
  }

  const detail = outcome.detail || '';
  const result = outcome.result || '';

  if (detail.includes('P1_NOT_CONFIGURED')) {
    return {
      resultBadge: 'controller_error',
      explanation: t('pumpNotConfiguredError'),
      tone: 'error',
    };
  }

  if (result.startsWith('acknowledged')) {
    return {
      resultBadge: 'acknowledged',
      explanation: t('pumpAckConfirmedOutcome'),
      tone: 'success',
    };
  }

  if (result === 'unconfirmed') {
    return {
      resultBadge: 'unconfirmed',
      explanation: t('pumpUnconfirmedOutcome'),
      tone: 'warn',
    };
  }

  if (detail.includes('EXTENSION_NO_RESPONSE')) {
    return {
      resultBadge: 'controller_error',
      explanation: t('pumpNoResponseError'),
      tone: 'error',
    };
  }

  if (detail.includes('EXTENSION_BAD_RESPONSE') || detail.includes('WRONG_ACK')) {
    return {
      resultBadge: 'controller_error',
      explanation: t('pumpBadResponseError'),
      tone: 'error',
    };
  }

  return {
    resultBadge: result || 'controller_error',
    explanation: detail || result,
    tone: result === 'busy' || result === 'duplicate' ? 'warn' : 'error',
  };
}
