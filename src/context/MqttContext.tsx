import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import {
  MqttOutputs,
  ExtensionOutputs,
  HomeConnectionStatus,
  RequestStatus,
  DiagnosticLogEntry,
  MqttCommand,
  LastCommandOutcome,
  AppHardwareMode,
  FarmMemberRole,
  BackendSensorRecord,
  SensorNodeId,
  SensorNodesMap,
} from '../types';
import { mqttService, MqttServiceListener } from '../services/mqttService';
import { useAuth } from './AuthContext';
import { auth, db } from '../firebase/config';
import { ref, onValue, off } from 'firebase/database';
import { FEATURES } from '../config/features';
import { isExpectedPumpAck, isPumpCommand, isPumpControlRole } from '../utils/pumpState';

function generateRequestId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

interface MqttContextValue {
  appMode: AppHardwareMode;
  setAppMode: (mode: AppHardwareMode) => void;
  backendUrl: string;
  setBackendUrl: (url: string) => void;
  isBackendMode: boolean;
  isDemoMode: boolean;
  isLivePrototypeMode: boolean;
  backendReachable: boolean;
  farmRole: FarmMemberRole | null;
  canControlPump: boolean;
  isConnected: boolean;
  isConnecting: boolean;
  replySubscribed: boolean;
  homeStatus: HomeConnectionStatus;
  outputs: MqttOutputs;
  extensions: ExtensionOutputs;
  isStale: boolean;
  lastValidReplyTime: number | null;
  requestStatus: RequestStatus;
  pendingCommand?: MqttCommand;
  requiresStatusRefresh: boolean;
  isSettling: boolean;
  lastCommandOutcome: LastCommandOutcome | null;
  diagnostics: DiagnosticLogEntry[];
  sensorsByNode: SensorNodesMap;
  sensorsLoading: boolean;
  sensorReadPendingNode: SensorNodeId | null;
  sensorRateLimitUntil: Record<number, number>;
  sensorNodeError: Record<number, string | null>;
  sensorsLoadError: string | null;
  connect: (username: string, password: string) => void;
  disconnect: () => void;
  sendCommand: (cmd: MqttCommand) => { success: boolean; reason?: string };
  readStatus: () => { success: boolean; reason?: string };
  loadStoredSensors: () => Promise<void>;
  refreshSensorNode: (nodeId: SensorNodeId) => Promise<{ success: boolean; reason?: string }>;
  clearDiagnostics: () => void;
}

const MqttContext = createContext<MqttContextValue | null>(null);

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

export const MqttProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();

  // Active App Hardware Mode
  const [appMode, setAppMode] = useState<AppHardwareMode>(FEATURES.DEFAULT_MODE);
  const [backendUrl, setBackendUrl] = useState<string>(FEATURES.DEFAULT_BACKEND_URL);

  const isDemoMode = appMode === 'DEMO';
  const isBackendMode = appMode === 'BACKEND_READ_ONLY' || appMode === 'BACKEND_LIVE_PROTOTYPE';
  const isLivePrototypeMode = appMode === 'BACKEND_LIVE_PROTOTYPE';

  const [backendReachable, setBackendReachable] = useState(false);
  const [farmRole, setFarmRole] = useState<FarmMemberRole | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [replySubscribed, setReplySubscribed] = useState(false);
  const [homeStatus, setHomeStatus] = useState<HomeConnectionStatus>('unknown');
  const [outputs, setOutputs] = useState<MqttOutputs>(INITIAL_OUTPUTS);
  const [extensions, setExtensions] = useState<ExtensionOutputs>(INITIAL_EXTENSIONS);
  const [isStale, setIsStale] = useState(false);
  const [lastValidReplyTime, setLastValidReplyTime] = useState<number | null>(null);
  const [requestStatus, setRequestStatus] = useState<RequestStatus>('idle');
  const [pendingCommand, setPendingCommand] = useState<MqttCommand | undefined>(undefined);
  const [requiresStatusRefresh, setRequiresStatusRefresh] = useState(true);
  const [isSettling, setIsSettling] = useState(false);
  const [lastCommandOutcome, setLastCommandOutcome] = useState<LastCommandOutcome | null>(null);
  const [diagnostics, setDiagnostics] = useState<DiagnosticLogEntry[]>([]);
  const [sensorsByNode, setSensorsByNode] = useState<SensorNodesMap>({});
  const [sensorsLoading, setSensorsLoading] = useState(false);
  const [sensorReadPendingNode, setSensorReadPendingNode] = useState<SensorNodeId | null>(null);
  const [sensorRateLimitUntil, setSensorRateLimitUntil] = useState<Record<number, number>>({});
  const [sensorNodeError, setSensorNodeError] = useState<Record<number, string | null>>({});
  const [sensorsLoadError, setSensorsLoadError] = useState<string | null>(null);

  // Strictly in-memory credentials reference for DIRECT_MQTT_DEV mode
  const inMemoryCredsRef = useRef<{ username: string; password: string } | null>(null);

  // Subscribe to current user's farm membership role in RTDB
  useEffect(() => {
    if (!user?.uid) {
      setFarmRole(null);
      return;
    }

    const memberPath = `farms/${FEATURES.FARM_ID}/members/${user.uid}`;
    const memberRef = ref(db, memberPath);
    const unsubMember = onValue(
      memberRef,
      (snap) => {
        const data = snap.val();
        if (
          data &&
          typeof data === 'object' &&
          data.active === true &&
          (data.role === 'owner' ||
            data.role === 'admin' ||
            data.role === 'member' ||
            data.role === 'worker')
        ) {
          setFarmRole(data.role as FarmMemberRole);
        } else {
          setFarmRole(null);
        }
      },
      () => {
        setFarmRole(null);
      }
    );

    return () => {
      off(memberRef);
      unsubMember();
    };
  }, [user?.uid]);

  // ─────────────────────────────────────────────────────────────
  // MODE A: DEMO Mode (Safe preview; zero live network traffic)
  // ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!isDemoMode) return;

    setBackendReachable(false);
    setIsConnected(true);
    setIsConnecting(false);
    setReplySubscribed(true);
    setHomeStatus('online');
    setIsStale(false);
    setRequiresStatusRefresh(false);
    setLastValidReplyTime(Date.now());

    // Provide default known states for demo visualization
    setOutputs({
      DO1: { state: 'OFF', source: 'STATUS' },
      DO2: { state: 'OFF', source: 'STATUS' },
      DO3: { state: 'OFF', source: 'STATUS' },
      DO4: { state: 'OFF', source: 'STATUS' },
      DO5: { state: 'OFF', source: 'STATUS' },
      DO6: { state: 'OFF', source: 'STATUS' },
      DO7: { state: 'OFF', source: 'STATUS' },
      DO8: { state: 'OFF', source: 'STATUS' },
    });

    setDiagnostics([
      {
        id: 'demo-init',
        timestamp: Date.now(),
        type: 'info',
        message: '[DEMO MODE] Safe local preview initialized. Zero network/MQTT publishing.',
      },
    ]);
    if (isDemoMode) {
      setSensorsByNode({});
      setSensorNodeError({});
      setSensorsLoadError(null);
      setSensorsLoading(false);
    }
  }, [isDemoMode]);

  // ─────────────────────────────────────────────────────────────
  // MODE B & C: Backend Bridge Modes (Firebase RTDB listeners)
  // ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!isBackendMode) return;

    const farmId = FEATURES.FARM_ID;
    const deviceId = FEATURES.DEVICE_ID;

    const statePath = `farms/${farmId}/hardware/${deviceId}/state`;
    const connPath = `farms/${farmId}/hardware/${deviceId}/connection`;
    const diagPath = `farms/${farmId}/hardware/${deviceId}/diagnostics`;

    const stateRef = ref(db, statePath);
    const connRef = ref(db, connPath);
    const diagRef = ref(db, diagPath);

    const unsubState = onValue(stateRef, (snap) => {
      const data = snap.val();
      if (data) {
        if (data.outputs) setOutputs(data.outputs);
        if (data.extensions) {
          setExtensions((prev) => ({
            ...prev,
            ...data.extensions,
            P1: {
              ...INITIAL_EXTENSIONS.P1,
              ...(data.extensions.P1 || {}),
            },
          }));
        }
        if (data.requiresStatusRefresh !== undefined) setRequiresStatusRefresh(data.requiresStatusRefresh);
        if (data.lastValidSnapshotAt) setLastValidReplyTime(data.lastValidSnapshotAt);
        if (data.stateObservedAt) {
          const age = Date.now() - data.stateObservedAt;
          setIsStale(age > 30000);
        }
      }
    });

    const unsubConn = onValue(connRef, (snap) => {
      const data = snap.val();
      if (data) {
        const isBackendUp = !!data.backendMqttConnected;
        setIsConnected(isBackendUp);
        setReplySubscribed(isBackendUp);
        setHomeStatus(data.status || 'unknown');
      } else {
        setIsConnected(false);
        setReplySubscribed(false);
        setHomeStatus('unknown');
      }
    });

    // Also probe backend HTTP /health endpoint to verify direct phone-to-backend reachability
    const probeBackendHealth = async () => {
      try {
        const res = await fetch(`${backendUrl.replace(/\/+$/, '')}/health`, {
          method: 'GET',
          headers: { 'ngrok-skip-browser-warning': 'true' },
        });
        if (res.ok) {
          setBackendReachable(true);
          const data = await res.json();
          if (data && data.mqttConnected !== undefined) {
            setIsConnected(!!data.mqttConnected);
            setReplySubscribed(!!data.mqttConnected);
          }
          if (data && data.outputs) {
            setOutputs((prev) => ({
              ...prev,
              ...data.outputs,
            }));
          }
          if (data && data.extensions) {
            setExtensions((prev) => ({
              ...prev,
              ...data.extensions,
              P1: {
                ...INITIAL_EXTENSIONS.P1,
                ...(data.extensions.P1 || {}),
              },
            }));
          }
          if (data && data.requiresStatusRefresh !== undefined) {
            setRequiresStatusRefresh(!!data.requiresStatusRefresh);
          }

          // Also fetch authenticated farm state/memberRole from backend (supports both REAL and MOCK backend modes)
          if (auth.currentUser) {
            try {
              const token = await auth.currentUser.getIdToken();
              const stateRes = await fetch(
                `${backendUrl.replace(/\/+$/, '')}/api/farm/${FEATURES.FARM_ID}/state?deviceId=${FEATURES.DEVICE_ID}`,
                {
                  method: 'GET',
                  headers: {
                    Authorization: `Bearer ${token}`,
                    'ngrok-skip-browser-warning': 'true',
                  },
                }
              );
              if (stateRes.ok) {
                const stateData = await stateRes.json();
                if (
                  stateData &&
                  (stateData.memberRole === 'owner' ||
                    stateData.memberRole === 'admin' ||
                    stateData.memberRole === 'member' ||
                    stateData.memberRole === 'worker')
                ) {
                  setFarmRole(stateData.memberRole);
                }
              } else if (stateRes.status === 403) {
                setFarmRole(null);
              }
            } catch {
              // Ignore transient state fetch failure; RTDB listener remains active
            }
          }
        } else {
          setBackendReachable(false);
        }
      } catch {
        setBackendReachable(false);
        // Network transit error or server not reachable from phone yet
      }
    };

    probeBackendHealth();
    const healthInterval = setInterval(probeBackendHealth, 4000);

    const unsubDiag = onValue(diagRef, (snap) => {
      const data = snap.val();
      if (data && typeof data === 'object') {
        const list = Object.values(data) as DiagnosticLogEntry[];
        list.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        setDiagnostics(list.slice(0, 50));
      }
    });

    return () => {
      setBackendReachable(false);
      clearInterval(healthInterval);
      off(stateRef);
      off(connRef);
      off(diagRef);
    };
  }, [isBackendMode, backendUrl]);

  // ─────────────────────────────────────────────────────────────
  // MODE D: DIRECT_MQTT_DEV Mode (Direct WebSocket TLS to EMQX)
  // ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (appMode !== 'DIRECT_MQTT_DEV') return;

    const listener: MqttServiceListener = {
      onConnectionChange: (conn, conning) => {
        setIsConnected(conn);
        setIsConnecting(conning);
      },
      onReplySubscribedChange: (subbed) => {
        setReplySubscribed(subbed);
      },
      onHomeStatusChange: (status) => {
        setHomeStatus(status);
      },
      onOutputsChange: (newOutputs, newExt, stale, time) => {
        setOutputs({ ...newOutputs });
        setExtensions({ ...newExt });
        setIsStale(stale);
        setLastValidReplyTime(time);
      },
      onRequestStatusChange: (status, cmd) => {
        setRequestStatus(status);
        setPendingCommand(cmd);
      },
      onRequiresStatusRefreshChange: (req) => {
        setRequiresStatusRefresh(req);
      },
      onSettlingChange: (settling) => {
        setIsSettling(settling);
      },
      onLastCommandOutcome: (outcome) => {
        setLastCommandOutcome(outcome);
      },
      onDiagnostic: (entry) => {
        setDiagnostics((prev) => [entry, ...prev].slice(0, 50));
      },
    };

    const unsubscribe = mqttService.subscribeListener(listener);

    return () => {
      unsubscribe();
      mqttService.disconnect();
      inMemoryCredsRef.current = null;
    };
  }, [appMode]);

  // Logout cleanup
  useEffect(() => {
    if (!user) {
      if (appMode === 'DIRECT_MQTT_DEV' && isConnected) {
        mqttService.disconnect();
      }
      inMemoryCredsRef.current = null;
      if (!isDemoMode) {
        setOutputs(INITIAL_OUTPUTS);
        setExtensions(INITIAL_EXTENSIONS);
        setLastCommandOutcome(null);
        setDiagnostics([]);
        setRequestStatus('idle');
        setPendingCommand(undefined);
      }
    }
  }, [user, isConnected, appMode, isDemoMode]);

  const connect = useCallback(
    (username: string, password: string) => {
      if (appMode !== 'DIRECT_MQTT_DEV') {
        // Backend and Demo modes manage their connection automatically
        return;
      }
      inMemoryCredsRef.current = { username, password };
      mqttService.connect(username, password);
    },
    [appMode]
  );

  const disconnect = useCallback(() => {
    if (appMode !== 'DIRECT_MQTT_DEV') {
      return;
    }
    mqttService.disconnect();
    inMemoryCredsRef.current = null;
    setLastCommandOutcome(null);
  }, [appMode]);

  // ─────────────────────────────────────────────────────────────
  // Command Dispatch Handler
  // ─────────────────────────────────────────────────────────────
  const sendCommand = useCallback(
    (cmd: MqttCommand): { success: boolean; reason?: string } => {
      // 1. DEMO MODE
      if (isDemoMode) {
        if (requestStatus === 'pending') {
          return { success: false, reason: 'A simulated command is already in progress.' };
        }

        setRequestStatus('pending');
        setPendingCommand(cmd);

        setTimeout(() => {
          const reqId = `demo-req-${Math.random().toString(36).substring(2, 8)}`;
          if (cmd === 'STATUS') {
            setOutputs({
              DO1: { state: 'OFF', source: 'STATUS' },
              DO2: { state: 'OFF', source: 'STATUS' },
              DO3: { state: 'OFF', source: 'STATUS' },
              DO4: { state: 'OFF', source: 'STATUS' },
              DO5: { state: 'OFF', source: 'STATUS' },
              DO6: { state: 'OFF', source: 'STATUS' },
              DO7: { state: 'OFF', source: 'STATUS' },
              DO8: { state: 'OFF', source: 'STATUS' },
            });
            setRequiresStatusRefresh(false);
            setLastValidReplyTime(Date.now());
            setLastCommandOutcome({
              command: cmd,
              result: 'status_received (DEMO)',
              detail: 'STATUS,MAIN,DO1=OFF,DO2=OFF,DO3=OFF,DO4=OFF,DO5=OFF,DO6=OFF,DO7=OFF,DO8=OFF',
              timestamp: Date.now(),
              id: reqId,
            });
          } else if (cmd.startsWith('DO')) {
            const match = cmd.match(/^(DO[1-8])_(ON|OFF)$/);
            if (match) {
              const channel = match[1] as keyof MqttOutputs;
              const targetState = match[2] as 'ON' | 'OFF';
              setOutputs((prev) => ({
                ...prev,
                [channel]: { state: targetState, source: 'ACK' },
              }));
              setLastCommandOutcome({
                command: cmd,
                result: 'acknowledged (DEMO)',
                detail: `Controller ACK simulated for ${cmd} (DEMO)`,
                timestamp: Date.now(),
                id: reqId,
              });
            }
          } else if (cmd.startsWith('V9_') || cmd.startsWith('V10_')) {
            const vMatch = cmd.match(/^(V9|V10)_(ON|OFF)$/);
            if (vMatch) {
              const vKey = vMatch[1] as 'V9' | 'V10';
              const targetState = vMatch[2] as 'ON' | 'OFF';
              setExtensions((prev) => ({
                ...prev,
                [vKey]: { state: targetState, source: 'ACK' },
              }));
              setLastCommandOutcome({
                command: cmd,
                result: 'acknowledged (DEMO)',
                detail: `ACK,${vKey},${targetState} (DEMO)`,
                timestamp: Date.now(),
                id: reqId,
              });
            }
          } else if (isPumpCommand(cmd)) {
            const targetState: 'ON' | 'OFF' = cmd === 'P1_ON' ? 'ON' : 'OFF';
            const now = Date.now();
            setExtensions((prev) => ({
              ...prev,
              P1: {
                state: targetState,
                source: 'ACK',
                ackAt: now,
                lastConfirmedState: targetState,
                lastConfirmedAt: now,
              },
            }));
            setLastCommandOutcome({
              command: cmd,
              result: 'acknowledged (DEMO)',
              detail: `ACK,P1,${targetState}`,
              timestamp: now,
              id: reqId,
            });
          }

          setDiagnostics((prev) => [
            {
              id: reqId,
              timestamp: Date.now(),
              type: 'info',
              message: `[DEMO] Simulated execution: ${cmd}`,
            },
            ...prev,
          ]);

          setRequestStatus('idle');
          setPendingCommand(undefined);
          setIsSettling(true);
          setTimeout(() => setIsSettling(false), 1000);
        }, 500);

        return { success: true };
      }

      // 2. BACKEND READ-ONLY MODE
      if (appMode === 'BACKEND_READ_ONLY') {
        return {
          success: false,
          reason: 'Backend is in Read-Only Mode. All hardware command publishing (including STATUS) is disabled.',
        };
      }

      // 3. DIRECT_MQTT_DEV MODE
      if (appMode === 'DIRECT_MQTT_DEV') {
        return mqttService.sendCommand(cmd);
      }

      // 4. BACKEND LIVE PROTOTYPE MODE (Stage B)
      const allowedCommands = FEATURES.firmware.allowedPrototypeCommands as readonly MqttCommand[];
      if (!allowedCommands.includes(cmd)) {
        return {
          success: false,
          reason: `Command "${cmd}" is not enabled in the Stage B prototype.`,
        };
      }

      if (isPumpCommand(cmd) && !isPumpControlRole(farmRole)) {
        return {
          success: false,
          reason: 'Owner or Admin farm role is required to control pump P1.',
        };
      }
      if (!backendReachable) {
        return { success: false, reason: 'Backend is unreachable.' };
      }
      if (requestStatus === 'pending') {
        return { success: false, reason: 'Another command is currently pending.' };
      }
      if (isSettling) {
        return { success: false, reason: 'Settling cooldown active (1s wait enforced).' };
      }
      if (requiresStatusRefresh && cmd !== 'STATUS') {
        return { success: false, reason: 'A status refresh is required before issuing an actuator command.' };
      }
      if (!isConnected) {
        return { success: false, reason: 'Backend is currently disconnected from MQTT broker.' };
      }
      if (!auth.currentUser) {
        return { success: false, reason: 'Authentication required. Please sign in.' };
      }

      const clientRequestId = generateRequestId();
      const issuedAt = Date.now();
      const expiresAt = issuedAt + 10000; // 10s TTL (within 15s firmware limit)

      setRequestStatus('pending');
      setPendingCommand(cmd);

      (async () => {
        try {
          const token = await auth.currentUser!.getIdToken();
          const targetUrl = `${backendUrl.replace(/\/+$/, '')}/api/farm/${FEATURES.FARM_ID}/command`;

          const response = await fetch(targetUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
              'ngrok-skip-browser-warning': 'true',
            },
            body: JSON.stringify({
              deviceId: FEATURES.DEVICE_ID,
              command: cmd,
              clientRequestId,
              expiresAt,
            }),
          });

          const data = await response.json();

          if (response.ok && data) {
            if (data.requestId && data.requestId !== clientRequestId) {
              setLastCommandOutcome({
                command: cmd,
                result: 'unconfirmed',
                detail: `Mismatched request ID (${data.requestId} != ${clientRequestId})`,
                timestamp: Date.now(),
                id: clientRequestId,
              });
              return;
            }

            let effectiveResult = data.result || 'acknowledged';
            let effectiveDetail = data.detail || 'Controller ACK received (not physical feedback)';
            if (
              effectiveResult === 'acknowledged' &&
              isPumpCommand(cmd) &&
              !isExpectedPumpAck(cmd, effectiveDetail)
            ) {
              effectiveResult = 'controller_error';
              effectiveDetail = `WRONG_ACK: expected ACK,P1,${cmd === 'P1_ON' ? 'ON' : 'OFF'}, got ${effectiveDetail || '<empty>'}`;
            }

            const outcome: LastCommandOutcome = {
              command: cmd,
              result: effectiveResult,
              detail: effectiveDetail,
              timestamp: data.resultReceivedAt || Date.now(),
              id: data.requestId || clientRequestId,
            };
            setLastCommandOutcome(outcome);

            // Update UI outputs immediately from server payload or command acknowledgment
            if (data.outputs) {
              setOutputs((prev) => ({
                ...prev,
                ...data.outputs,
              }));
            }
            if (data.extensions) {
              setExtensions((prev) => ({
                ...prev,
                ...data.extensions,
                P1: {
                  ...INITIAL_EXTENSIONS.P1,
                  ...(data.extensions.P1 || {}),
                },
              }));
            } else if (effectiveResult === 'acknowledged') {
              const match = cmd.match(/^(DO[1-8])_(ON|OFF)$/);
              if (match) {
                const doKey = match[1] as keyof MqttOutputs;
                const state = match[2] as 'ON' | 'OFF';
                setOutputs((prev) => ({
                  ...prev,
                  [doKey]: { state, source: 'ACK' },
                }));
              }
              const vMatch = cmd.match(/^(V9|V10)_(ON|OFF)$/);
              if (vMatch) {
                const vKey = vMatch[1] as 'V9' | 'V10';
                const state = vMatch[2] as 'ON' | 'OFF';
                setExtensions((prev) => ({
                  ...prev,
                  [vKey]: { state, source: 'ACK' },
                }));
              }
              if (isPumpCommand(cmd) && isExpectedPumpAck(cmd, effectiveDetail)) {
                const state: 'ON' | 'OFF' = cmd === 'P1_ON' ? 'ON' : 'OFF';
                const ackAt = data.resultReceivedAt || Date.now();
                setExtensions((prev) => ({
                  ...prev,
                  P1: {
                    state,
                    source: 'ACK',
                    ackAt,
                    lastConfirmedState: state,
                    lastConfirmedAt: ackAt,
                  },
                }));
              }
            }

            // On controller_error or unconfirmed, mark affected output uncertain
            if (effectiveResult === 'controller_error' || effectiveResult === 'unconfirmed') {
              const doMatch = cmd.match(/^(DO[1-8])_/);
              if (doMatch) {
                const doKey = doMatch[1] as keyof MqttOutputs;
                setOutputs((prev) => ({
                  ...prev,
                  [doKey]: { state: 'UNCERTAIN', source: 'NONE' },
                }));
              }
              const vMatch = cmd.match(/^(V9|V10)_/);
              if (vMatch) {
                const vKey = vMatch[1] as 'V9' | 'V10';
                setExtensions((prev) => ({
                  ...prev,
                  [vKey]: { state: 'UNCERTAIN', source: 'NONE' },
                }));
              }
              if (isPumpCommand(cmd)) {
                setExtensions((prev) => ({
                  ...prev,
                  P1: {
                    state: 'UNCERTAIN',
                    source: 'NONE',
                    ackAt: null,
                    lastConfirmedState: prev.P1?.lastConfirmedState ?? null,
                    lastConfirmedAt: prev.P1?.lastConfirmedAt ?? null,
                  },
                }));
              }
            }

            if (cmd === 'STATUS') {
              setRequiresStatusRefresh(false);
              setLastValidReplyTime(Date.now());
              if (data.detail && typeof data.detail === 'string' && data.detail.includes('STATUS,MAIN')) {
                const matches = data.detail.match(/DO[1-8]=(ON|OFF)/g);
                if (matches) {
                  setOutputs((prev) => {
                    const next = { ...prev };
                    matches.forEach((m: string) => {
                      const [k, v] = m.split('=');
                      if (k && (v === 'ON' || v === 'OFF')) {
                        next[k as keyof MqttOutputs] = { state: v, source: 'STATUS' };
                      }
                    });
                    return next;
                  });
                }
              }
            }
          } else {
            let errorDetail = data.message || 'Server rejected command';
            if (data.error === 'STAGE_B_DISABLED') {
              errorDetail = 'Backend Stage B is disabled. Set ENABLE_COMMAND_STAGE_B=true on backend for live testing.';
            } else if (data.error === 'FORBIDDEN') {
              errorDetail = data.message || 'Permission Denied: User is not authorized for this command.';
            } else if (data.error === 'MQTT_DISCONNECTED') {
              errorDetail = 'Backend Unavailable: Backend server is disconnected from MQTT broker.';
            }

            const outcome: LastCommandOutcome = {
              command: cmd,
              result: data.error || 'rejected',
              detail: errorDetail,
              timestamp: Date.now(),
              id: clientRequestId,
            };
            setLastCommandOutcome(outcome);
          }
        } catch (err: any) {
          setBackendReachable(false);
          const outcome: LastCommandOutcome = {
            command: cmd,
            result: 'unconfirmed',
            detail: `Backend Unavailable: Could not reach backend server at ${backendUrl}. Check server status and network.`,
            timestamp: Date.now(),
            id: clientRequestId,
          };
          setLastCommandOutcome(outcome);
        } finally {
          setRequestStatus('idle');
          setPendingCommand(undefined);
          setIsSettling(true);
          setTimeout(() => setIsSettling(false), 1000);
        }
      })();

      return { success: true };
    },
    [appMode, isDemoMode, requestStatus, isSettling, requiresStatusRefresh, isConnected, backendReachable, farmRole, backendUrl]
  );

  const canControlPump = isDemoMode
    ? farmRole === 'member' || farmRole === 'worker'
      ? false
      : true
    : appMode === 'BACKEND_READ_ONLY'
    ? false
    : appMode === 'DIRECT_MQTT_DEV'
    ? isConnected && replySubscribed && isPumpControlRole(farmRole)
    : isLivePrototypeMode && backendReachable && isConnected && isPumpControlRole(farmRole);

  const readStatus = useCallback(() => {
    return sendCommand('STATUS');
  }, [sendCommand]);

  // Explicit one-shot GET for stored sensor readings when opening the Sensors screen (no polling)
  const loadStoredSensors = useCallback(async () => {
    if (isDemoMode || appMode === 'DIRECT_MQTT_DEV' || !auth.currentUser) {
      setSensorsByNode({});
      setSensorsLoadError(null);
      return;
    }
    setSensorsLoading(true);
    setSensorsLoadError(null);
    try {
      const token = await auth.currentUser.getIdToken();
      const targetUrl = `${backendUrl.replace(/\/+$/, '')}/api/farm/${FEATURES.FARM_ID}/sensors`;
      const response = await fetch(targetUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'ngrok-skip-browser-warning': 'true',
        },
      });
      const data = await response.json();
      if (response.ok && data && data.sensors && typeof data.sensors === 'object') {
        setSensorsByNode(data.sensors as SensorNodesMap);
      } else {
        setSensorsLoadError(data?.message || data?.error || 'Failed to load stored sensor readings.');
      }
    } catch {
      setSensorsLoadError('Backend unavailable. Showing local state.');
    } finally {
      setSensorsLoading(false);
    }
  }, [isDemoMode, appMode, backendUrl]);

  // Explicit single-node manual refresh (no auto-retry, no queue, respects rate limit & pending actuator)
  const refreshSensorNode = useCallback(
    async (nodeId: SensorNodeId): Promise<{ success: boolean; reason?: string }> => {
      if (isDemoMode || appMode === 'DIRECT_MQTT_DEV') {
        return { success: false, reason: 'Live sensor reads require a backend mode.' };
      }
      if (!farmRole) {
        return { success: false, reason: 'Active farm membership required to refresh sensor nodes.' };
      }
      if (!backendReachable || !isConnected) {
        return { success: false, reason: 'Backend or MQTT broker unavailable.' };
      }
      if (requestStatus !== 'idle') {
        return { success: false, reason: 'Wait for active valve/pump request to finish.' };
      }
      if (sensorReadPendingNode !== null) {
        return { success: false, reason: `Sensor node ${sensorReadPendingNode} read already in progress.` };
      }
      if (isSettling) {
        return { success: false, reason: 'Radio settling window active (1s).' };
      }
      const cooldownUntil = sensorRateLimitUntil[nodeId] || 0;
      if (cooldownUntil > Date.now()) {
        return { success: false, reason: 'Rate limit countdown active for this node.' };
      }
      if (!auth.currentUser) {
        return { success: false, reason: 'Authentication required.' };
      }

      const clientRequestId = generateRequestId();
      const issuedAt = Date.now();
      const expiresAt = issuedAt + 10000;

      setSensorReadPendingNode(nodeId);
      setSensorNodeError((prev) => ({ ...prev, [nodeId]: null }));

      try {
        const token = await auth.currentUser.getIdToken();
        const targetUrl = `${backendUrl.replace(/\/+$/, '')}/api/farm/${FEATURES.FARM_ID}/sensors/${nodeId}/read`;
        const response = await fetch(targetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'ngrok-skip-browser-warning': 'true',
          },
          body: JSON.stringify({
            deviceId: FEATURES.DEVICE_ID,
            clientRequestId,
            expiresAt,
          }),
        });

        const data = await response.json();

        if (response.ok && data) {
          if (data.requestId && data.requestId !== clientRequestId) {
            setSensorNodeError((prev) => ({
              ...prev,
              [nodeId]: `Mismatched request ID (${data.requestId})`,
            }));
            return { success: false };
          }
          if (data.sensor) {
            setSensorsByNode((prev) => ({
              ...prev,
              [String(nodeId)]: data.sensor as BackendSensorRecord,
            }));
          }
          if (data.result === 'controller_error' || data.result === 'unconfirmed') {
            setSensorNodeError((prev) => ({
              ...prev,
              [nodeId]: data.detail || data.result,
            }));
          }
          return { success: true };
        }

        if (response.status === 429) {
          const retryMs =
            typeof data?.retryAfterMs === 'number' && data.retryAfterMs > 0
              ? data.retryAfterMs
              : 10000;
          setSensorRateLimitUntil((prev) => ({
            ...prev,
            [nodeId]: Date.now() + retryMs,
          }));
        }
        setSensorNodeError((prev) => ({
          ...prev,
          [nodeId]: data?.message || data?.error || 'Sensor read failed',
        }));
        return { success: false, reason: data?.message || data?.error };
      } catch {
        setBackendReachable(false);
        setSensorNodeError((prev) => ({
          ...prev,
          [nodeId]: 'Backend unavailable. Could not read sensor node.',
        }));
        return { success: false, reason: 'Backend unavailable' };
      } finally {
        setSensorReadPendingNode(null);
        setIsSettling(true);
        setTimeout(() => setIsSettling(false), 1000);
      }
    },
    [
      isDemoMode,
      appMode,
      farmRole,
      backendReachable,
      isConnected,
      requestStatus,
      sensorReadPendingNode,
      isSettling,
      sensorRateLimitUntil,
      backendUrl,
    ]
  );

  const clearDiagnostics = useCallback(() => {
    setDiagnostics([]);
  }, []);

  return (
    <MqttContext.Provider
      value={{
        appMode,
        setAppMode,
        backendUrl,
        setBackendUrl,
        isBackendMode,
        isDemoMode,
        isLivePrototypeMode,
        backendReachable,
        farmRole,
        canControlPump,
        isConnected,
        isConnecting,
        replySubscribed,
        homeStatus,
        outputs,
        extensions,
        isStale,
        lastValidReplyTime,
        requestStatus,
        pendingCommand,
        requiresStatusRefresh,
        isSettling,
        lastCommandOutcome,
        diagnostics,
        sensorsByNode,
        sensorsLoading,
        sensorReadPendingNode,
        sensorRateLimitUntil,
        sensorNodeError,
        sensorsLoadError,
        connect,
        disconnect,
        sendCommand,
        readStatus,
        loadStoredSensors,
        refreshSensorNode,
        clearDiagnostics,
      }}
    >
      {children}
    </MqttContext.Provider>
  );
};

export const useMqtt = (): MqttContextValue => {
  const context = useContext(MqttContext);
  if (!context) {
    throw new Error('useMqtt must be used within an MqttProvider');
  }
  return context;
};
