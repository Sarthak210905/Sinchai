import mqtt, { MqttClient } from 'mqtt';
import {
  MqttOutputs,
  ExtensionOutputs,
  MqttOutputState,
  HomeConnectionStatus,
  RequestStatus,
  DiagnosticLogEntry,
  MqttCommand,
  JsonCommandRequest,
  JsonCommandResponse,
  LastCommandOutcome,
} from '../types';
import { isExpectedPumpAck, isPumpCommand } from '../utils/pumpState';

export const BROKER_CONFIG = {
  host: 'z9befe1c.ala.asia-southeast1.emqxsl.com',
  port: 8084,
  path: '/mqtt',
  url: 'wss://z9befe1c.ala.asia-southeast1.emqxsl.com:8084/mqtt',
  topics: {
    cmd: 'farm/home01/cmd',
    reply: 'farm/home01/reply',
    connection: 'farm/home01/connection',
  },
  timeoutMs: 8000,      // 8-second local UI timeout
  commandTtlMs: 10000,   // 10-second command TTL (<= 15000 ms limit)
  settlingIntervalMs: 1000, // 1-second settling interval enforced after transactions
};

const INITIAL_OUTPUTS: MqttOutputs = {
  DO1: { state: 'UNKNOWN', source: 'NONE' },
  DO2: { state: 'UNKNOWN', source: 'NONE' },
  DO3: { state: 'UNKNOWN', source: 'NONE' },
  DO4: { state: 'UNKNOWN', source: 'NONE' },
  DO5: { state: 'UNKNOWN', source: 'NONE' },
  DO6: { state: 'UNKNOWN', source: 'NONE' },
  DO7: { state: 'UNKNOWN', source: 'NONE' },
  DO8: { state: 'UNKNOWN', source: 'NONE' },
};

const INITIAL_EXTENSIONS: ExtensionOutputs = {
  V9: { state: 'UNKNOWN', source: 'NONE' },
  V10: { state: 'UNKNOWN', source: 'NONE' },
  P1: {
    state: 'UNKNOWN',
    source: 'NONE',
    ackAt: null,
    lastConfirmedState: null,
    lastConfirmedAt: null,
  },
};

function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface MqttServiceListener {
  onConnectionChange: (connected: boolean, connecting: boolean) => void;
  onReplySubscribedChange: (subscribed: boolean) => void;
  onHomeStatusChange: (status: HomeConnectionStatus) => void;
  onOutputsChange: (
    outputs: MqttOutputs,
    extensions: ExtensionOutputs,
    isStale: boolean,
    lastValidTime: number | null
  ) => void;
  onRequestStatusChange: (status: RequestStatus, pendingCommand?: MqttCommand) => void;
  onRequiresStatusRefreshChange: (required: boolean) => void;
  onSettlingChange: (isSettling: boolean) => void;
  onLastCommandOutcome: (outcome: LastCommandOutcome) => void;
  onDiagnostic: (entry: DiagnosticLogEntry) => void;
}

class MqttService {
  private client: MqttClient | null = null;
  private listeners: Set<MqttServiceListener> = new Set();

  private isConnected = false;
  private isConnecting = false;
  private replySubscribed = false;
  private homeStatus: HomeConnectionStatus = 'unknown';

  private outputs: MqttOutputs = JSON.parse(JSON.stringify(INITIAL_OUTPUTS));
  private extensions: ExtensionOutputs = JSON.parse(JSON.stringify(INITIAL_EXTENSIONS));
  private isStale = false;
  private lastValidReplyTime: number | null = null;

  // Single transaction lock: exactly ONE pending request across all channels
  private activePendingRequest: JsonCommandRequest | null = null;
  private requestStatus: RequestStatus = 'idle';
  private requestTimeoutTimer: ReturnType<typeof setTimeout> | null = null;

  // 1-second settling interval tracking after each transaction
  private settlingUntil = 0;
  private settlingTimer: ReturnType<typeof setTimeout> | null = null;

  // Status refresh required on initial startup and after uncertain outcomes
  private requiresStatusRefresh = true;
  private lastOutcome: LastCommandOutcome | null = null;

  public subscribeListener(listener: MqttServiceListener): () => void {
    this.listeners.add(listener);
    listener.onConnectionChange(this.isConnected, this.isConnecting);
    listener.onReplySubscribedChange(this.replySubscribed);
    listener.onHomeStatusChange(this.homeStatus);
    listener.onOutputsChange(this.outputs, this.extensions, this.isStale, this.lastValidReplyTime);
    listener.onRequestStatusChange(this.requestStatus, this.activePendingRequest?.command);
    listener.onRequiresStatusRefreshChange(this.requiresStatusRefresh);
    listener.onSettlingChange(Date.now() < this.settlingUntil);
    if (this.lastOutcome) {
      listener.onLastCommandOutcome(this.lastOutcome);
    }

    return () => {
      this.listeners.delete(listener);
    };
  }

  private addDiagnostic(type: DiagnosticLogEntry['type'], message: string) {
    const entry: DiagnosticLogEntry = {
      id: Math.random().toString(36).substring(2, 9),
      timestamp: Date.now(),
      type,
      message,
    };
    this.listeners.forEach((l) => l.onDiagnostic(entry));
  }

  public connect(username: string, password: string) {
    if (this.client || this.isConnecting || this.isConnected) {
      return;
    }

    this.isConnecting = true;
    this.listeners.forEach((l) => l.onConnectionChange(false, true));
    this.addDiagnostic('info', 'Connecting to EMQX Cloud broker over WSS (clean session)...');

    const clientId = `sinchai_app_${Math.random().toString(36).substring(2, 10)}`;

    try {
      this.client = mqtt.connect(BROKER_CONFIG.url, {
        clientId,
        username,
        password,
        clean: true,
        queueQoSZero: false, // Never queue QoS 0 offline
        reconnectPeriod: 0,  // Never automatically replay commands after reconnect
        connectTimeout: 10000,
        keepalive: 60,
      });

      this.client.on('connect', () => {
        this.isConnected = true;
        this.isConnecting = false;
        // Startup requires deliberate STATUS before actuator commands
        this.requiresStatusRefresh = true;
        this.listeners.forEach((l) => {
          l.onConnectionChange(true, false);
          l.onRequiresStatusRefreshChange(this.requiresStatusRefresh);
        });
        this.addDiagnostic('info', `Broker connected. Client ID: ${clientId}`);
        this.subscribeTopics();
      });

      this.client.on('message', (topic, payload) => {
        const text = payload.toString().trim();
        this.handleIncomingMessage(topic, text);
      });

      this.client.on('error', (err) => {
        this.isConnecting = false;
        this.addDiagnostic('error', `MQTT Error: ${err.message || 'Connection failure'}`);
        this.listeners.forEach((l) => l.onConnectionChange(this.isConnected, false));
      });

      this.client.on('close', () => {
        const wasConnected = this.isConnected;
        this.isConnected = false;
        this.isConnecting = false;
        this.replySubscribed = false;
        this.clearPendingTimeout();
        this.clearSettlingTimer();
        this.activePendingRequest = null;
        this.requestStatus = 'idle';

        this.listeners.forEach((l) => {
          l.onConnectionChange(false, false);
          l.onReplySubscribedChange(false);
          l.onRequestStatusChange(this.requestStatus);
          l.onSettlingChange(false);
        });
        if (wasConnected) {
          this.addDiagnostic('warn', 'Broker connection closed.');
        }
      });
    } catch (err: any) {
      this.isConnecting = false;
      this.listeners.forEach((l) => l.onConnectionChange(false, false));
      this.addDiagnostic('error', `Connect exception: ${err?.message || 'Unknown'}`);
    }
  }

  private subscribeTopics() {
    if (!this.client || !this.isConnected) return;

    this.client.subscribe(BROKER_CONFIG.topics.reply, { qos: 0 }, (err) => {
      if (err) {
        this.addDiagnostic('error', `Failed to subscribe to reply topic: ${err.message}`);
        this.replySubscribed = false;
      } else {
        this.replySubscribed = true;
        this.addDiagnostic('info', `Subscribed to ${BROKER_CONFIG.topics.reply}`);
      }
      this.listeners.forEach((l) => l.onReplySubscribedChange(this.replySubscribed));
    });

    this.client.subscribe(BROKER_CONFIG.topics.connection, { qos: 0 }, (err) => {
      if (err) {
        this.addDiagnostic('error', `Failed to subscribe to connection topic: ${err.message}`);
      } else {
        this.addDiagnostic('info', `Subscribed to ${BROKER_CONFIG.topics.connection}`);
      }
    });
  }

  /**
   * Main incoming message dispatcher
   */
  private handleIncomingMessage(topic: string, rawText: string) {
    if (topic === BROKER_CONFIG.topics.connection) {
      const lower = rawText.toLowerCase();
      if (lower.includes('online')) {
        this.homeStatus = 'online';
      } else if (lower.includes('offline')) {
        this.homeStatus = 'offline';
      } else {
        this.homeStatus = 'unknown';
      }
      this.addDiagnostic('rx', `[Home Announcement] ${rawText}`);
      this.listeners.forEach((l) => l.onHomeStatusChange(this.homeStatus));
      return;
    }

    if (topic !== BROKER_CONFIG.topics.reply) {
      return;
    }

    // Try parsing as JSON command response first
    if (rawText.startsWith('{') && rawText.endsWith('}')) {
      try {
        const jsonResponse = JSON.parse(rawText) as JsonCommandResponse;
        if (jsonResponse.type === 'command_result') {
          this.handleJsonCommandResult(jsonResponse);
          return;
        }
      } catch {
        // Fall back to plain text handling
      }
    }

    // Raw STATUS reply parsing (e.g. STATUS,MAIN,DO1=OFF,...)
    if (rawText.startsWith('STATUS,MAIN')) {
      this.handleRawStatusReply(rawText);
      return;
    }

    // Unformatted diagnostics: log strictly without overwriting tracked requests
    this.addDiagnostic('rx', `[Unformatted Reply] ${rawText}`);
  }

  /**
   * Handles structured JSON command_result response
   * Strictly enforces: Only matching non-empty request ID completes a tracked request
   */
  private handleJsonCommandResult(response: JsonCommandResponse) {
    const { id = '', command = '', result = '', detail = '' } = response;

    // Log exact result + detail + request ID + command with timestamp (no credentials)
    this.addDiagnostic(
      'rx',
      `[Command Result] result="${result}" id="${id}" cmd="${command}" detail="${detail}"`
    );

    // Rule: Complete an app-tracked request ONLY for a matching non-empty ID
    const isMatchingId =
      this.activePendingRequest &&
      id.trim() !== '' &&
      id === this.activePendingRequest.id;

    if (!isMatchingId) {
      this.addDiagnostic(
        'warn',
        `Ignored unmatched/unsolicited response: id="${id}", expected="${this.activePendingRequest?.id || 'none'}"`
      );
      return;
    }

    const currentReq = this.activePendingRequest!;
    this.clearPendingTimeout();
    this.activePendingRequest = null;

    // Start 1-second settling interval after the transaction completes
    this.triggerSettlingCooldown();

    let effectiveResult = result;
    let effectiveDetail = detail;

    if (
      effectiveResult === 'acknowledged' &&
      isPumpCommand(currentReq.command) &&
      !isExpectedPumpAck(currentReq.command, detail)
    ) {
      effectiveResult = 'controller_error';
      effectiveDetail = `WRONG_ACK: expected ACK,P1,${currentReq.command === 'P1_ON' ? 'ON' : 'OFF'}, got ${detail || '<empty>'}`;
    }

    const outcome: LastCommandOutcome = {
      command: currentReq.command,
      result: effectiveResult,
      detail: effectiveDetail,
      timestamp: Date.now(),
      id: currentReq.id,
    };
    this.lastOutcome = outcome;

    switch (effectiveResult) {
      case 'acknowledged': {
        // Controller ACK received
        this.requestStatus = 'received';
        this.applyAcknowledgedEffect(currentReq.command, effectiveDetail);
        break;
      }

      case 'status_received': {
        // Fresh status received from controller
        this.requestStatus = 'received';
        this.isStale = false;
        this.lastValidReplyTime = Date.now();
        this.requiresStatusRefresh = false;

        // Detail contains the raw snapshot
        if (detail && detail.includes('STATUS,MAIN')) {
          this.parseAndApplyRawStatus(detail);
        }

        this.listeners.forEach((l) => {
          l.onRequiresStatusRefreshChange(this.requiresStatusRefresh);
          l.onOutputsChange(this.outputs, this.extensions, this.isStale, this.lastValidReplyTime);
        });
        break;
      }

      case 'busy':
      case 'rejected': {
        // Request was NOT forwarded by Home to the controller.
        // Preserve previous output state and freshness; do NOT newly mark uncertain!
        // Preserve any pre-existing uncertainty.
        this.requestStatus = result === 'busy' ? 'busy' : 'rejected';

        // Do not require STATUS after every busy or expired request;
        // Only require STATUS if Home explicitly responded with a STATUS-required rejection.
        const detailLower = detail.toLowerCase();
        if (detailLower.includes('status_required') || detailLower.includes('status required')) {
          this.requiresStatusRefresh = true;
          this.listeners.forEach((l) => l.onRequiresStatusRefreshChange(true));
        }
        break;
      }

      case 'duplicate': {
        // Duplicate request: do not claim new execution or confirmed state
        this.requestStatus = 'duplicate';
        break;
      }

      case 'partial':
      case 'controller_error': {
        // Command was transmitted but resulted in an error or partial controller execution
        // Mark affected output information uncertain. Do not assume no effect.
        this.requestStatus = 'error';
        this.requiresStatusRefresh = true;
        this.markCommandOutputsUncertain(currentReq.command);

        this.listeners.forEach((l) => {
          l.onRequiresStatusRefreshChange(this.requiresStatusRefresh);
          l.onOutputsChange(this.outputs, this.extensions, this.isStale, this.lastValidReplyTime);
        });
        break;
      }

      case 'unconfirmed': {
        // Outcome unknown
        this.requestStatus = 'unconfirmed';
        this.requiresStatusRefresh = true;
        this.markCommandOutputsUncertain(currentReq.command);

        this.listeners.forEach((l) => {
          l.onRequiresStatusRefreshChange(this.requiresStatusRefresh);
          l.onOutputsChange(this.outputs, this.extensions, this.isStale, this.lastValidReplyTime);
        });
        break;
      }

      default: {
        this.requestStatus = 'error';
        break;
      }
    }

    this.listeners.forEach((l) => {
      l.onRequestStatusChange(this.requestStatus);
      l.onLastCommandOutcome(outcome);
    });
  }

  /**
   * Raw Main STATUS snapshot parser (e.g. STATUS,MAIN,DO1=OFF,...)
   * Clears uncertainty for all DO1–DO8 outputs from this snapshot.
   * Does NOT clear V9/V10 uncertainty.
   */
  private handleRawStatusReply(rawText: string) {
    this.addDiagnostic('rx', `[Raw Status] ${rawText}`);

    const success = this.parseAndApplyRawStatus(rawText);
    if (success) {
      this.isStale = false;
      this.lastValidReplyTime = Date.now();
      this.requiresStatusRefresh = false;

      // If a plain or tracked STATUS was pending, complete it
      if (this.activePendingRequest && this.activePendingRequest.command === 'STATUS') {
        this.clearPendingTimeout();
        this.activePendingRequest = null;
        this.requestStatus = 'received';
        this.triggerSettlingCooldown();
      }

      this.listeners.forEach((l) => {
        l.onRequestStatusChange(this.requestStatus);
        l.onRequiresStatusRefreshChange(this.requiresStatusRefresh);
        l.onOutputsChange(this.outputs, this.extensions, this.isStale, this.lastValidReplyTime);
      });
    }
  }

  /**
   * Updates all DO1–DO8 from a valid snapshot and clears their uncertainty.
   * Explicitly preserves V9/V10 states and pre-existing V9/V10 uncertainty.
   */
  private parseAndApplyRawStatus(text: string): boolean {
    const matches = text.match(/DO[1-8]=(?:ON|OFF)/g);
    if (!matches) return false;

    const newOutputs: Partial<Record<keyof MqttOutputs, MqttOutputState>> = {};
    for (const m of matches) {
      const [key, val] = m.split('=');
      newOutputs[key as keyof MqttOutputs] = val as MqttOutputState;
    }

    const requiredKeys: (keyof MqttOutputs)[] = [
      'DO1', 'DO2', 'DO3', 'DO4', 'DO5', 'DO6', 'DO7', 'DO8'
    ];
    const allValid = requiredKeys.every((k) => newOutputs[k] === 'ON' || newOutputs[k] === 'OFF');

    if (allValid) {
      for (const k of requiredKeys) {
        // Snapshot clears uncertainty for DO1-DO8
        this.outputs[k] = {
          state: newOutputs[k]!,
          source: 'STATUS',
        };
      }
      return true;
    }
    return false;
  }

  /**
   * On acknowledged: label resulting values as ACK-based until STATUS refresh.
   */
  private applyAcknowledgedEffect(cmd: MqttCommand, detail = '') {
    if (cmd.startsWith('DO')) {
      const match = cmd.match(/^(DO[1-8])_(ON|OFF)$/);
      if (match) {
        const key = match[1] as keyof MqttOutputs;
        const state = match[2] as MqttOutputState;
        this.outputs[key] = { state, source: 'ACK' };
      }
    } else if (cmd.startsWith('V9_')) {
      const state = cmd === 'V9_ON' ? 'ON' : 'OFF';
      this.extensions.V9 = { state, source: 'ACK' };
    } else if (cmd.startsWith('V10_')) {
      const state = cmd === 'V10_ON' ? 'ON' : 'OFF';
      this.extensions.V10 = { state, source: 'ACK' };
    } else if (isPumpCommand(cmd) && isExpectedPumpAck(cmd, detail)) {
      const now = Date.now();
      const state: 'ON' | 'OFF' = cmd === 'P1_ON' ? 'ON' : 'OFF';
      this.extensions.P1 = {
        state,
        source: 'ACK',
        ackAt: now,
        lastConfirmedState: state,
        lastConfirmedAt: now,
      };
    } else if (cmd === 'ALL_ON' || cmd === 'ALL_OFF') {
      // ALL_ON / ALL_OFF affects DO1-DO8 and V9/V10 only — never P1.
      const state: MqttOutputState = cmd === 'ALL_ON' ? 'ON' : 'OFF';
      (Object.keys(this.outputs) as (keyof MqttOutputs)[]).forEach((k) => {
        this.outputs[k] = { state, source: 'ACK' };
      });
      this.extensions.V9 = { state, source: 'ACK' };
      this.extensions.V10 = { state, source: 'ACK' };
    }

    this.listeners.forEach((l) =>
      l.onOutputsChange(this.outputs, this.extensions, this.isStale, this.lastValidReplyTime)
    );
  }

  /**
   * On unconfirmed / partial / controller_error: conservatively mark affected output uncertain.
   */
  private markCommandOutputsUncertain(cmd: MqttCommand) {
    if (cmd.startsWith('DO')) {
      const match = cmd.match(/^(DO[1-8])_/);
      if (match) {
        const key = match[1] as keyof MqttOutputs;
        this.outputs[key] = { state: 'UNCERTAIN', source: 'NONE' };
      }
    } else if (cmd.startsWith('V9_')) {
      this.extensions.V9 = { state: 'UNCERTAIN', source: 'NONE' };
    } else if (cmd.startsWith('V10_')) {
      this.extensions.V10 = { state: 'UNCERTAIN', source: 'NONE' };
    } else if (isPumpCommand(cmd)) {
      const prev = this.extensions.P1;
      this.extensions.P1 = {
        state: 'UNCERTAIN',
        source: 'NONE',
        ackAt: null,
        lastConfirmedState: prev?.lastConfirmedState ?? null,
        lastConfirmedAt: prev?.lastConfirmedAt ?? null,
      };
    } else if (cmd === 'ALL_ON' || cmd === 'ALL_OFF') {
      (Object.keys(this.outputs) as (keyof MqttOutputs)[]).forEach((k) => {
        this.outputs[k] = { state: 'UNCERTAIN', source: 'NONE' };
      });
      this.extensions.V9 = { state: 'UNCERTAIN', source: 'NONE' };
      this.extensions.V10 = { state: 'UNCERTAIN', source: 'NONE' };
    }
  }

  /**
   * 1-Second Settling Cooldown Enforcement
   * Disables new requests for at least 1 second after transaction completion.
   */
  private triggerSettlingCooldown() {
    this.settlingUntil = Date.now() + BROKER_CONFIG.settlingIntervalMs;
    this.listeners.forEach((l) => l.onSettlingChange(true));

    this.clearSettlingTimer();
    this.settlingTimer = setTimeout(() => {
      this.listeners.forEach((l) => l.onSettlingChange(false));
      this.settlingTimer = null;
    }, BROKER_CONFIG.settlingIntervalMs);
  }

  private clearSettlingTimer() {
    if (this.settlingTimer) {
      clearTimeout(this.settlingTimer);
      this.settlingTimer = null;
    }
  }

  /**
   * Send JSON command to Home ESP32.
   * Safeguards:
   * - Must be connected with active reply subscription
   * - Enforces 1-second settling interval
   * - Exactly ONE pending request across all channels
   * - Requires STATUS on startup and after uncertain outcomes
   */
  public sendCommand(command: MqttCommand): { success: boolean; reason?: string } {
    if (!this.client || !this.isConnected) {
      return { success: false, reason: 'Broker is disconnected' };
    }

    if (!this.replySubscribed) {
      return { success: false, reason: 'Reply subscription pending' };
    }

    // Enforce 1-second settling interval
    if (Date.now() < this.settlingUntil) {
      const waitRemaining = Math.ceil((this.settlingUntil - Date.now()) / 100) / 10;
      return {
        success: false,
        reason: `Settling interval active: Please wait ${waitRemaining}s before next request`,
      };
    }

    // Only one pending request across STATUS and all actuator channels
    if (this.activePendingRequest) {
      return { success: false, reason: 'Another request is currently in flight' };
    }

    // Require STATUS after startup or uncertain outcomes before actuator commands
    if (command !== 'STATUS' && this.requiresStatusRefresh) {
      return {
        success: false,
        reason: 'Uncertain state or initial startup: Deliberate Read Status required first',
      };
    }

    const issuedAt = Date.now();
    const expiresAt = issuedAt + BROKER_CONFIG.commandTtlMs;
    const request: JsonCommandRequest = {
      id: generateUUID(),
      command,
      issuedAt,
      expiresAt,
    };

    this.activePendingRequest = request;
    this.requestStatus = 'pending';
    this.listeners.forEach((l) => l.onRequestStatusChange('pending', command));

    const payloadString = JSON.stringify(request);
    this.addDiagnostic('tx', `Publish [${command}] id="${request.id.substring(0, 8)}..." -> ${BROKER_CONFIG.topics.cmd}`);

    this.client.publish(
      BROKER_CONFIG.topics.cmd,
      payloadString,
      { qos: 0, retain: false },
      (err) => {
        if (err) {
          this.clearPendingTimeout();
          this.activePendingRequest = null;
          this.requestStatus = 'error';
          this.triggerSettlingCooldown();
          this.addDiagnostic('error', `Publish failed: ${err.message}`);
          this.listeners.forEach((l) => l.onRequestStatusChange('error'));
        }
      }
    );

    // 8-second local UI timeout
    this.clearPendingTimeout();
    this.requestTimeoutTimer = setTimeout(() => {
      if (this.activePendingRequest && this.activePendingRequest.id === request.id) {
        this.activePendingRequest = null;
        this.requestStatus = 'timeout';
        this.isStale = true;
        this.requiresStatusRefresh = true;

        // Local timeout marks affected actuator output uncertain without resetting to OFF
        if (command !== 'STATUS') {
          this.markCommandOutputsUncertain(command);
        }

        this.triggerSettlingCooldown();

        const timeoutOutcome: LastCommandOutcome = {
          command,
          result: 'unconfirmed',
          detail: 'Local UI timeout (8s expired without matching reply from controller)',
          timestamp: Date.now(),
          id: request.id,
        };
        this.lastOutcome = timeoutOutcome;

        this.addDiagnostic(
          'warn',
          `[Local Timeout] result="unconfirmed" id="${request.id}" cmd="${command}" detail="8s timeout"`
        );

        this.listeners.forEach((l) => {
          l.onRequestStatusChange('timeout');
          l.onRequiresStatusRefreshChange(this.requiresStatusRefresh);
          l.onOutputsChange(this.outputs, this.extensions, this.isStale, this.lastValidReplyTime);
          l.onLastCommandOutcome(timeoutOutcome);
        });
      }
    }, BROKER_CONFIG.timeoutMs);

    return { success: true };
  }

  public readStatus(): { success: boolean; reason?: string } {
    return this.sendCommand('STATUS');
  }

  private clearPendingTimeout() {
    if (this.requestTimeoutTimer) {
      clearTimeout(this.requestTimeoutTimer);
      this.requestTimeoutTimer = null;
    }
  }

  public disconnect() {
    this.clearPendingTimeout();
    this.clearSettlingTimer();
    this.activePendingRequest = null;
    this.requestStatus = 'idle';

    if (this.client) {
      try {
        this.client.end(true);
      } catch {
        // ignore
      }
      this.client = null;
    }

    this.isConnected = false;
    this.isConnecting = false;
    this.replySubscribed = false;
    this.homeStatus = 'unknown';
    this.requiresStatusRefresh = true;
    this.settlingUntil = 0;
    this.lastOutcome = null;

    this.outputs = JSON.parse(JSON.stringify(INITIAL_OUTPUTS));
    this.extensions = JSON.parse(JSON.stringify(INITIAL_EXTENSIONS));
    this.isStale = false;
    this.lastValidReplyTime = null;

    this.listeners.forEach((l) => {
      l.onConnectionChange(false, false);
      l.onReplySubscribedChange(false);
      l.onHomeStatusChange(this.homeStatus);
      l.onRequestStatusChange('idle');
      l.onRequiresStatusRefreshChange(true);
      l.onSettlingChange(false);
      l.onOutputsChange(this.outputs, this.extensions, false, null);
    });

    this.addDiagnostic('info', 'Disconnected from broker.');
  }
}

export const mqttService = new MqttService();
