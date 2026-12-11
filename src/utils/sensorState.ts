import type {
  BackendSensorRecord,
  FarmMemberRole,
  RequestStatus,
  SensorFieldValue,
  SensorNodeId,
  SensorNodeStatus,
} from '../types';
import type { Language, TranslationKey } from '../localization/translations';
import { formatTimestamp } from './helpers';
import { formatRelativeAge } from './pumpState';

export const SENSOR_NODE_IDS: readonly SensorNodeId[] = [1, 2, 3, 4, 5, 6, 7];

export type SensorFieldKind = 'temp' | 'hum' | 'soil' | 'soil2' | 'light';

export interface FormattedSensorField {
  text: string;
  isError: boolean;
  isEmpty: boolean;
}

export interface SensorAgeDisplay {
  ageText: string;
  lastGoodTimeText: string | null;
}

export interface SensorNodeDisplay {
  nodeId: SensorNodeId;
  cardState: SensorNodeStatus;
  badgeLabel: string;
  badgeBg: string;
  badgeColor: string;
  hasPreservedValues: boolean;
  temp: FormattedSensorField;
  hum: FormattedSensorField;
  soil: FormattedSensorField;
  soil2: FormattedSensorField;
  light: FormattedSensorField;
  age: SensorAgeDisplay;
  detailText: string | null;
}

export interface SensorRefreshCheckParams {
  nodeId: number;
  isDemoMode: boolean;
  isDirectMqttMode: boolean;
  backendReachable: boolean;
  farmRole: FarmMemberRole | null;
  actuatorRequestStatus: RequestStatus;
  sensorReadPendingNode: number | null;
  isSettling: boolean;
  rateLimitRemainingSec: number;
}

export interface SensorRefreshAvailability {
  enabled: boolean;
  disabledReasonKey: TranslationKey | null;
}

const BADGE_STYLE: Record<SensorNodeStatus, { key: TranslationKey; bg: string; color: string }> = {
  ok: { key: 'sensorStatusOk', bg: '#DCFCE7', color: '#166534' },
  stale: { key: 'sensorStatusStale', bg: '#FEF3C7', color: '#B45309' },
  no_data: { key: 'sensorStatusNoData', bg: '#F1F5F9', color: '#475569' },
  controller_error: { key: 'sensorStatusControllerError', bg: '#FEE2E2', color: '#991B1B' },
  unconfirmed: { key: 'sensorStatusUnconfirmed', bg: '#FEF3C7', color: '#92400E' },
};

/**
 * Checks whether a temp or humidity reading represents the DHT22 -999 error sentinel.
 */
export function isDhtSensorError(value: SensorFieldValue | undefined): boolean {
  if (value === 'sensor_error') return true;
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value - -999) < 0.05;
}

/**
 * Formats a single sensor reading field without computing calibrated moisture percentages.
 */
export function formatSensorField(
  kind: SensorFieldKind,
  value: SensorFieldValue | number | undefined,
  t: (key: TranslationKey) => string
): FormattedSensorField {
  if (value === null || value === undefined) {
    return { text: t('sensorNoData'), isError: false, isEmpty: true };
  }

  if ((kind === 'temp' || kind === 'hum') && isDhtSensorError(value)) {
    return { text: t('sensorFieldError'), isError: true, isEmpty: false };
  }

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { text: t('sensorNoData'), isError: false, isEmpty: true };
  }

  if (kind === 'temp') {
    return { text: `${value.toFixed(1)} °C`, isError: false, isEmpty: false };
  }
  if (kind === 'hum') {
    return { text: `${value.toFixed(1)} %`, isError: false, isEmpty: false };
  }
  return { text: `${Math.round(value)} (${t('sensorRawUnit')})`, isError: false, isEmpty: false };
}

/**
 * Resolves the high-level card state, surfacing controller_error / unconfirmed from lastResult
 * even when prior good values are preserved in storage.
 */
export function resolveSensorCardState(record: BackendSensorRecord | undefined | null): SensorNodeStatus {
  if (!record) return 'no_data';
  if (record.lastResult === 'controller_error' || record.status === 'controller_error') {
    return 'controller_error';
  }
  if (record.lastResult === 'unconfirmed' || record.status === 'unconfirmed') {
    return 'unconfirmed';
  }
  if (record.status === 'stale') return 'stale';
  if (record.status === 'ok') return 'ok';
  return 'no_data';
}

/**
 * Returns true if any sensor field in the record holds a non-null stored reading.
 */
export function hasStoredSensorValues(record: BackendSensorRecord | undefined | null): boolean {
  if (!record) return false;
  return (
    record.temp !== null ||
    record.hum !== null ||
    record.soil !== null ||
    record.light !== null ||
    record.soil2 !== null
  );
}

/**
 * Computes human-readable age and last good timestamp for a stored sensor record.
 */
export function formatSensorAge(
  record: BackendSensorRecord | undefined | null,
  nowMs: number,
  lang: Language,
  t: (key: TranslationKey) => string
): SensorAgeDisplay {
  if (!record) {
    return { ageText: t('sensorNoData'), lastGoodTimeText: null };
  }

  let effectiveLastSeenMs: number | null =
    typeof record.lastSeenAt === 'number' && Number.isFinite(record.lastSeenAt)
      ? record.lastSeenAt
      : null;

  if (
    effectiveLastSeenMs === null &&
    typeof record.readAt === 'number' &&
    typeof record.age_s === 'number' &&
    Number.isFinite(record.age_s)
  ) {
    effectiveLastSeenMs = record.readAt - record.age_s * 1000;
  }

  if (effectiveLastSeenMs === null) {
    return { ageText: t('sensorNoData'), lastGoodTimeText: null };
  }

  const elapsedSeconds = Math.max(0, Math.floor((nowMs - effectiveLastSeenMs) / 1000));
  const ageText =
    elapsedSeconds < 60
      ? lang === 'hi'
        ? `${elapsedSeconds} से. पहले`
        : `${elapsedSeconds}s ago`
      : formatRelativeAge(effectiveLastSeenMs, nowMs, lang);

  return {
    ageText,
    lastGoodTimeText: formatTimestamp(effectiveLastSeenMs, t),
  };
}

/**
 * Builds the complete read-only display model for one sensor node card (1..7).
 */
export function getSensorNodeDisplay(
  nodeId: SensorNodeId,
  record: BackendSensorRecord | undefined | null,
  nowMs: number,
  lang: Language,
  t: (key: TranslationKey) => string
): SensorNodeDisplay {
  const cardState = resolveSensorCardState(record);
  const badge = BADGE_STYLE[cardState];
  const hasPreservedValues =
    (cardState === 'controller_error' || cardState === 'unconfirmed') &&
    hasStoredSensorValues(record);

  return {
    nodeId,
    cardState,
    badgeLabel: t(badge.key),
    badgeBg: badge.bg,
    badgeColor: badge.color,
    hasPreservedValues,
    temp: formatSensorField('temp', record?.temp, t),
    hum: formatSensorField('hum', record?.hum, t),
    soil: formatSensorField('soil', record?.soil, t),
    soil2: formatSensorField('soil2', record?.soil2, t),
    light: formatSensorField('light', record?.light, t),
    age: formatSensorAge(record, nowMs, lang, t),
    detailText:
      record?.lastResultDetail && (cardState === 'controller_error' || cardState === 'unconfirmed')
        ? record.lastResultDetail
        : null,
  };
}

/**
 * Determines whether manual Refresh may be tapped for a given node.
 * Active farm members (owner/admin/member/worker) may refresh one node at a time
 * when no sensor read, actuator command, radio settling, or node cooldown is active.
 */
export function canRefreshSensorNode(params: SensorRefreshCheckParams): SensorRefreshAvailability {
  if (params.isDemoMode || params.isDirectMqttMode) {
    return { enabled: false, disabledReasonKey: 'sensorDisabledMode' };
  }
  if (!params.farmRole) {
    return { enabled: false, disabledReasonKey: 'sensorDisabledNoMembership' };
  }
  if (!params.backendReachable) {
    return { enabled: false, disabledReasonKey: 'sensorDisabledOffline' };
  }
  if (params.actuatorRequestStatus === 'pending') {
    return { enabled: false, disabledReasonKey: 'sensorDisabledActuatorPending' };
  }
  if (params.sensorReadPendingNode !== null) {
    return {
      enabled: false,
      disabledReasonKey:
        params.sensorReadPendingNode === params.nodeId
          ? 'sensorRefreshing'
          : 'sensorDisabledOtherPending',
    };
  }
  if (params.isSettling) {
    return { enabled: false, disabledReasonKey: 'sensorDisabledSettling' };
  }
  if (params.rateLimitRemainingSec > 0) {
    return { enabled: false, disabledReasonKey: 'sensorDisabledRateLimited' };
  }
  return { enabled: true, disabledReasonKey: null };
}

/**
 * Formats a localized 429 rate-limit countdown string.
 */
export function formatRateLimitCountdown(
  remainingSec: number,
  t: (key: TranslationKey) => string
): string {
  const sec = Math.max(1, Math.ceil(remainingSec));
  return t('sensorRateLimitCountdown').replace('%s', String(sec));
}
