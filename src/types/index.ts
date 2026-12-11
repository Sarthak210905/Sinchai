// ============================================================
// TypeScript interfaces for Sinchai
// ============================================================

/**
 * Sensor data snapshot from the hardware sensors
 */
export interface SensorData {
  soilMoisture: number;   // Percentage (0–100)
  temperature: number;    // Degrees Celsius
  humidity: number;       // Percentage (0–100)
  waterFlow: number;      // Litres per minute
  timestamp: number;      // Unix timestamp (ms)
}

/**
 * Current pump status written by either the app or hardware (Firebase RTDB)
 */
export interface PumpStatus {
  isOn: boolean;          // true = pump running, false = pump off
  lastChanged: number;    // Unix timestamp (ms)
  changedBy: string;      // User email or "hardware"
}

/**
 * Farmer user profile stored in Realtime DB under users/{uid}
 */
export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  farmName: string;
}

// ============================================================
// MQTT Hardware Integration Types (Valve Control Firmware)
// ============================================================

export type AppHardwareMode =
  | 'DEMO'
  | 'BACKEND_READ_ONLY'
  | 'BACKEND_LIVE_PROTOTYPE'
  | 'DIRECT_MQTT_DEV';

export type MqttOutputState = 'ON' | 'OFF' | 'UNKNOWN' | 'UNCERTAIN';
export type OutputSource = 'STATUS' | 'ACK' | 'NONE';
export type FarmMemberRole = 'owner' | 'admin' | 'member' | 'worker';

export interface OutputItemState {
  state: MqttOutputState;
  source: OutputSource;
  ackAt?: number | null;
  lastConfirmedState?: 'ON' | 'OFF' | null;
  lastConfirmedAt?: number | null;
}

export interface MqttOutputs {
  DO1: OutputItemState;
  DO2: OutputItemState;
  DO3: OutputItemState;
  DO4: OutputItemState;
  DO5: OutputItemState;
  DO6: OutputItemState;
  DO7: OutputItemState;
  DO8: OutputItemState;
}

export interface ExtensionOutputs {
  V9: OutputItemState;
  V10: OutputItemState;
  P1: OutputItemState;
}

export type HomeConnectionStatus = 'online' | 'offline' | 'unknown';

export type RequestStatus =
  | 'idle'
  | 'pending'
  | 'received'
  | 'timeout'
  | 'error'
  | 'busy'
  | 'rejected'
  | 'duplicate'
  | 'unconfirmed'
  | 'settling';

export type MqttCommand =
  | 'STATUS'
  | 'DO1_ON'
  | 'DO1_OFF'
  | 'DO2_ON'
  | 'DO2_OFF'
  | 'DO3_ON'
  | 'DO3_OFF'
  | 'DO4_ON'
  | 'DO4_OFF'
  | 'DO5_ON'
  | 'DO5_OFF'
  | 'DO6_ON'
  | 'DO6_OFF'
  | 'DO7_ON'
  | 'DO7_OFF'
  | 'DO8_ON'
  | 'DO8_OFF'
  | 'V9_ON'
  | 'V9_OFF'
  | 'V10_ON'
  | 'V10_OFF'
  | 'P1_ON'
  | 'P1_OFF'
  | 'ALL_ON'
  | 'ALL_OFF';

export interface JsonCommandRequest {
  id: string;
  command: MqttCommand;
  issuedAt: number;
  expiresAt: number;
}

export type CommandResponseResult =
  | 'acknowledged'
  | 'status_received'
  | 'partial'
  | 'controller_error'
  | 'unconfirmed'
  | 'rejected'
  | 'duplicate'
  | 'busy'
  | 'unsolicited'
  | 'unmatched_response';

export interface JsonCommandResponse {
  type: 'command_result';
  id?: string;
  command?: string;
  result: CommandResponseResult | string;
  detail?: string;
}

export interface LastCommandOutcome {
  command: MqttCommand;
  result: string;
  detail: string;
  timestamp: number;
  id: string;
}

export interface DiagnosticLogEntry {
  id: string;
  timestamp: number;
  type: 'info' | 'warn' | 'error' | 'rx' | 'tx';
  message: string;
}

export interface MqttCredentials {
  host: string;
  port: number;
  path: string;
  username: string;
  password: string;
}

// ── Role & Entry Separation ─────────────────────────────────
export type AppEntryMode = 'farmer' | 'developer';

// ── Soil Sensor Proposed Telemetry Schema ───────────────────
export interface SolarSensorReading {
  rawMoisture?: number;
  temperature?: number;
  unit?: string;
}

export interface SolarSensorNode {
  id: string;
  name: string;
  batteryVoltage?: number; // Volts (raw reading only when available)
  solarBankGroup?: string; // Association group (e.g., 'Bank-1')
  batteryGroup?: string; // Battery association group
  reading?: SolarSensorReading | number;
  lastSeen?: number; // Unix timestamp (ms)
  commissioned?: boolean;
}

// ── Soil Sensor Nodes 1..7 (Phase 8 Backend Read-Only) ──────
export type SensorNodeId = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type SensorFieldValue = number | 'sensor_error' | null;
export type SensorNodeStatus = 'ok' | 'stale' | 'no_data' | 'controller_error' | 'unconfirmed';

export interface BackendSensorRecord {
  node: number;
  temp: SensorFieldValue;
  hum: SensorFieldValue;
  soil: number | null;
  light: number | null;
  soil2: number | null;
  age_s: number | null;
  readAt: number | null;
  lastSeenAt: number | null;
  status: SensorNodeStatus;
  lastResult?: SensorNodeStatus | string;
  lastResultDetail?: string;
  lastResultAt?: number | null;
}

export type SensorNodesMap = Record<string, BackendSensorRecord>;

// ── Pump Auxiliary Relay State ──────────────────────────────
export interface PumpRelayState {
  id: string;
  label: string;
  configured: boolean; // false = "Mapping pending / Not configured"
  state: 'OFF' | 'ON' | 'UNKNOWN';
}
