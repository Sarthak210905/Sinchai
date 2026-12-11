export type AppHardwareMode =
  | 'DEMO'
  | 'BACKEND_READ_ONLY'
  | 'BACKEND_LIVE_PROTOTYPE'
  | 'DIRECT_MQTT_DEV';

/**
 * Feature Flags and App Hardware Modes
 * 
 * MODES:
 * - DEMO: Safe preview mode with simulated hardware state and outcomes.
 *   Zero live publishing to MQTT or API. Default for preview/evaluation.
 * - BACKEND_READ_ONLY: Real mirrored hardware status from Firebase RTDB.
 *   All hardware commands (including STATUS) are strictly disabled.
 * - BACKEND_LIVE_PROTOTYPE: Authenticated HTTPS API commands (STATUS, DO1_ON, DO1_OFF).
 *   Requires backend ENABLE_COMMAND_STAGE_B=true.
 * - DIRECT_MQTT_DEV: In-memory direct MQTT WebSocket development mode.
 */
export const FEATURES = {
  // Default to DEMO mode for safety and evaluation delivery
  DEFAULT_MODE: (process.env.EXPO_PUBLIC_APP_MODE as AppHardwareMode) || 'DEMO',

  // Configurable backend URL. Uses ngrok HTTPS tunnel for global device reachability
  DEFAULT_BACKEND_URL: process.env.EXPO_PUBLIC_BACKEND_URL || 'https://distill-saint-glorify.ngrok-free.dev',

  FARM_ID: 'home01',
  DEVICE_ID: 'home01',

  // VERIFIED FIRMWARE SETTINGS (Confirmed from ESP32 Home & Main firmware source)
  firmware: {
    status: 'VERIFIED',
    homeTimeoutMs: 5000,
    radioQuietMs: 1000,
    maxTtlMs: 15000,
    allowedPrototypeCommands: [
      'STATUS',
      'DO1_ON', 'DO1_OFF',
      'DO2_ON', 'DO2_OFF',
      'DO3_ON', 'DO3_OFF',
      'DO4_ON', 'DO4_OFF',
      'DO5_ON', 'DO5_OFF',
      'DO6_ON', 'DO6_OFF',
      'DO7_ON', 'DO7_OFF',
      'DO8_ON', 'DO8_OFF',
      'V9_ON', 'V9_OFF',
      'V10_ON', 'V10_OFF',
      'P1_ON', 'P1_OFF',
    ] as const,
  },
};
