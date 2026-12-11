require('dotenv').config();

const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  nodeEnv: process.env.NODE_ENV || 'development',

  // Stage B Command Prototype Flag
  // MUST stay false by default until explicit approval for live hardware testing
  enableCommandStageB: process.env.ENABLE_COMMAND_STAGE_B === 'true',

  mqtt: {
    url: process.env.MQTT_BROKER_URL || 'mqtts://z9befe1c.ala.asia-southeast1.emqxsl.com:8883',
    username: process.env.MQTT_USERNAME || '',
    password: process.env.MQTT_PASSWORD || '',
    rejectUnauthorized: process.env.MQTT_REJECT_UNAUTHORIZED !== 'false',
    keepalive: 60,
    connectTimeout: 10000,
    clean: true,
  },

  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID || 'sinchai-2025',
    databaseURL:
      process.env.FIREBASE_DATABASE_URL ||
      'https://sinchai-2025-default-rtdb.asia-southeast1.firebasedatabase.app',
    serviceAccountPath: process.env.FIREBASE_SERVICE_ACCOUNT_PATH || '',
    serviceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '',
    useMock: process.env.FIREBASE_USE_MOCK === 'true' || process.env.NODE_ENV === 'test',
  },

  // VERIFIED: Firmware compatibility confirmed from Home & Main ESP32 source code:
  // - Home ESP32: REPLY_TIMEOUT_MS = 5000, RADIO_QUIET_MS = 1000, MAX_COMMAND_TTL_MS = 15000
  // - Main ESP32: TCA9554 Active LOW, RS485 wait = 1000ms, STATUS,MAIN,DO1=... format
  timing: {
    timeoutMs: 6500,          // 6.5s backend timeout (allows Home 5s timeout + network transit)
    commandTtlMs: 10000,      // 10s command TTL (Home allows <= 15000 ms)
    settlingIntervalMs: 1000, // 1s cooldown (exact match with Home RADIO_QUIET_MS = 1000)
    sensorHoldMaxMs: 6000,    // Max hold for actuator/STATUS arriving during in-flight sensor read
  },

  pump: {
    // Maximum age (ms) to trust a P1 ACK before marking P1 state UNKNOWN
    // (guards against assuming P1 is still ON after a hardware auto-stop).
    stateMaxAgeMs: parseInt(process.env.P1_STATE_MAX_AGE_MS || '1800000', 10),
  },

  sensors: {
    nodeCount: 7,
    rateLimitMs: parseInt(process.env.SENSOR_RATE_LIMIT_MS || '10000', 10),
    staleAgeSeconds: parseInt(process.env.SENSOR_STALE_AGE_S || '120', 10),
  },

  // Server-side mapping of farm and device IDs to MQTT topics
  // Prevents clients from supplying arbitrary MQTT topics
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
    const key = deviceId || farmId || 'home01';
    return this.deviceMap[key] || null;
  },
};

module.exports = config;
