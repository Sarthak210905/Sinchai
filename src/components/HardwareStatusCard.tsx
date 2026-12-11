import React, { useState, useEffect } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
} from 'react-native';
import { Card, Text, Button, Divider, Chip } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useMqtt } from '../context/MqttContext';
import { useLanguage } from '../context/LanguageContext';
import {
  MqttOutputs,
  OutputItemState,
  MqttCommand,
} from '../types';
import { formatTimestamp } from '../utils/helpers';
import {
  getPumpDisplayInfo,
  isPumpCommand,
  normalizeClientPumpItem,
} from '../utils/pumpState';
import { MqttConnectModal } from '../screens/mqtt/MqttConnectModal';

export const HardwareStatusCard: React.FC = () => {
  const { t, language } = useLanguage();
  const {
    appMode,
    backendUrl,
    isBackendMode,
    isDemoMode,
    isLivePrototypeMode,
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
    sendCommand,
    readStatus,
    clearDiagnostics,
  } = useMqtt();

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

  const [settingsModalVisible, setSettingsModalVisible] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [showLimitations, setShowLimitations] = useState(false);

  // Confirmation Modal State (Required before each ON/OFF action)
  const [confirmModalVisible, setConfirmModalVisible] = useState(false);
  const [selectedCommand, setSelectedCommand] = useState<MqttCommand | null>(null);

  const canIssueRequest = isDemoMode
    ? requestStatus !== 'pending' && !isSettling
    : appMode === 'BACKEND_READ_ONLY'
    ? false
    : isConnected && replySubscribed && requestStatus !== 'pending' && !isSettling;

  const canSendActuator = isDemoMode
    ? canIssueRequest
    : appMode === 'BACKEND_READ_ONLY'
    ? false
    : canIssueRequest && !requiresStatusRefresh;

  const handlePromptCommand = (cmd: MqttCommand) => {
    setSelectedCommand(cmd);
    setConfirmModalVisible(true);
  };

  const handleConfirmSend = () => {
    if (selectedCommand) {
      sendCommand(selectedCommand);
    }
    setConfirmModalVisible(false);
    setSelectedCommand(null);
  };

  // DO Card item in 2-column layout with dedicated ON & OFF buttons
  const renderDoItem = (key: keyof MqttOutputs) => {
    const item = outputs[key];
    const isDo1 = key === 'DO1';
    const isChannelEnabled = isDemoMode || appMode === 'DIRECT_MQTT_DEV' || appMode === 'BACKEND_LIVE_PROTOTYPE';

    const isStateOn = item.state === 'ON';
    const isStateOff = item.state === 'OFF';
    const isUncertain = item.state === 'UNCERTAIN';

    let cardBg = '#F8FAFC';
    let cardBorder = isDo1 ? '#2E7D32' : '#E2E8F0';
    let textColor = '#64748B';
    let iconName: React.ComponentProps<typeof MaterialCommunityIcons>['name'] = 'power-standby';
    let statusPillBg = '#F1F5F9';
    let statusPillText = '#475569';

    if (isStateOn) {
      cardBg = '#F0FDF4';
      cardBorder = '#86EFAC';
      textColor = '#15803D';
      iconName = 'water-pump';
      statusPillBg = '#DCFCE7';
      statusPillText = '#166534';
    } else if (isStateOff) {
      cardBg = '#FEF2F2';
      cardBorder = '#FECACA';
      textColor = '#B91C1C';
      iconName = 'water-pump-off';
      statusPillBg = '#FEE2E2';
      statusPillText = '#991B1B';
    } else if (isUncertain) {
      cardBg = '#FFFBEB';
      cardBorder = '#FDE68A';
      textColor = '#B45309';
      iconName = 'alert-circle-outline';
      statusPillBg = '#FEF3C7';
      statusPillText = '#92400E';
    }

    const sourceTag =
      item.source === 'STATUS'
        ? t('statusBadge')
        : item.source === 'ACK'
        ? t('ackBadge')
        : item.state === 'UNCERTAIN'
        ? t('uncertainBadge')
        : '';

    return (
      <View
        key={key}
        style={[
          styles.doCard,
          {
            backgroundColor: cardBg,
            borderColor: cardBorder,
            borderWidth: isDo1 ? 1.8 : 1.2,
          },
        ]}
      >
        {/* Top: Channel Label & Icon */}
        <View style={styles.doCardHeader}>
          <View style={styles.doLabelRow}>
            <Text style={styles.doLabel}>{key}</Text>
            {isDo1 ? (
              <View style={[styles.confirmedBadge, { backgroundColor: '#DCFCE7' }]}>
                <Text style={[styles.confirmedBadgeText, { color: '#166534' }]}>MAIN</Text>
              </View>
            ) : isLivePrototypeMode ? (
              <View style={[styles.confirmedBadge, { backgroundColor: '#E0F2FE' }]}>
                <Text style={[styles.confirmedBadgeText, { color: '#0369A1' }]}>ACTIVE</Text>
              </View>
            ) : !isChannelEnabled ? (
              <View style={[styles.confirmedBadge, { backgroundColor: '#ECEFF1' }]}>
                <Text style={[styles.confirmedBadgeText, { color: '#78909C' }]}>LOCKED</Text>
              </View>
            ) : null}
          </View>
          <MaterialCommunityIcons name={iconName} size={20} color={textColor} />
        </View>

        {/* State & Source Pill */}
        <View style={styles.doStateRow}>
          <View style={[styles.statePill, { backgroundColor: statusPillBg }]}>
            <View style={[styles.stateDot, { backgroundColor: textColor }]} />
            <Text style={[styles.doStateText, { color: textColor }]}>
              {item.state}
            </Text>
          </View>
          {sourceTag ? (
            <Text style={[styles.doSourceTag, { color: textColor }]} numberOfLines={1}>
              {sourceTag}
            </Text>
          ) : null}
        </View>

        {/* Dedicated Action Buttons */}
        <View style={styles.doButtonsRow}>
          <Button
            mode={isStateOn ? 'contained' : 'outlined'}
            buttonColor={isStateOn ? '#16A34A' : 'transparent'}
            textColor={isStateOn ? '#FFFFFF' : '#16A34A'}
            disabled={!canSendActuator || !isChannelEnabled}
            onPress={() => handlePromptCommand(`${key}_ON` as MqttCommand)}
            style={[
              styles.channelBtn,
              !isStateOn && { borderColor: '#86EFAC', borderWidth: 1.2 },
            ]}
            contentStyle={styles.channelBtnContent}
            labelStyle={styles.channelBtnLabel}
            compact
          >
            {t('turnOn')}
          </Button>

          <Button
            mode={isStateOff ? 'contained' : 'outlined'}
            buttonColor={isStateOff ? '#DC2626' : 'transparent'}
            textColor={isStateOff ? '#FFFFFF' : '#DC2626'}
            disabled={!canSendActuator || !isChannelEnabled}
            onPress={() => handlePromptCommand(`${key}_OFF` as MqttCommand)}
            style={[
              styles.channelBtn,
              !isStateOff && { borderColor: '#FECACA', borderWidth: 1.2 },
            ]}
            contentStyle={styles.channelBtnContent}
            labelStyle={styles.channelBtnLabel}
            compact
          >
            {t('turnOff')}
          </Button>
        </View>
      </View>
    );
  };

  // Extension item (V9 / V10 via RS485)
  const renderExtensionItem = (label: 'V9' | 'V10', item: OutputItemState) => {
    const isChannelEnabled = isDemoMode || appMode === 'DIRECT_MQTT_DEV' || appMode === 'BACKEND_LIVE_PROTOTYPE';
    const isStateOn = item.state === 'ON';
    const isStateOff = item.state === 'OFF';
    const isUnknown = item.state === 'UNKNOWN';
    const isUncertain = item.state === 'UNCERTAIN';

    let cardBg = '#F8FAFC';
    let cardBorder = '#CBD5E1';
    let textColor = '#64748B';
    let iconName: React.ComponentProps<typeof MaterialCommunityIcons>['name'] = 'power-plug-outline';
    let statusPillBg = '#F1F5F9';

    if (isStateOn) {
      cardBg = '#F0FDF4';
      cardBorder = '#86EFAC';
      textColor = '#15803D';
      iconName = 'valve';
      statusPillBg = '#DCFCE7';
    } else if (isStateOff) {
      cardBg = '#FEF2F2';
      cardBorder = '#FECACA';
      textColor = '#B91C1C';
      iconName = 'valve-closed';
      statusPillBg = '#FEE2E2';
    } else if (isUncertain || isUnknown) {
      cardBg = '#FFFBEB';
      cardBorder = '#FDE68A';
      textColor = '#B45309';
      iconName = 'help-circle-outline';
      statusPillBg = '#FEF3C7';
    }

    const sourceTag =
      item.source === 'ACK'
        ? 'Controller ACK'
        : item.state === 'UNCERTAIN'
        ? 'Uncertain'
        : '';

    return (
      <View
        key={label}
        style={[
          styles.doCard,
          {
            backgroundColor: cardBg,
            borderColor: cardBorder,
            borderWidth: 1.2,
          },
        ]}
      >
        <View style={styles.doCardHeader}>
          <View style={styles.doLabelRow}>
            <Text style={styles.doLabel}>{label}</Text>
            <View style={[styles.confirmedBadge, { backgroundColor: '#E0F2FE' }]}>
              <Text style={[styles.confirmedBadgeText, { color: '#0369A1' }]}>RS485</Text>
            </View>
          </View>
          <MaterialCommunityIcons name={iconName} size={20} color={textColor} />
        </View>

        <View style={styles.doStateRow}>
          <View style={[styles.statePill, { backgroundColor: statusPillBg }]}>
            <View style={[styles.stateDot, { backgroundColor: textColor }]} />
            <Text style={[styles.doStateText, { color: textColor }]}>
              {item.state}
            </Text>
          </View>
          {sourceTag ? (
            <Text style={[styles.doSourceTag, { color: textColor }]} numberOfLines={1}>
              {sourceTag}
            </Text>
          ) : null}
        </View>

        <View style={styles.doButtonsRow}>
          <Button
            mode={isStateOn ? 'contained' : 'outlined'}
            buttonColor={isStateOn ? '#16A34A' : 'transparent'}
            textColor={isStateOn ? '#FFFFFF' : '#16A34A'}
            disabled={!canSendActuator || !isChannelEnabled}
            onPress={() => handlePromptCommand(`${label}_ON` as MqttCommand)}
            style={[
              styles.channelBtn,
              !isStateOn && { borderColor: '#86EFAC', borderWidth: 1.2 },
            ]}
            contentStyle={styles.channelBtnContent}
            labelStyle={styles.channelBtnLabel}
            compact
          >
            {t('turnOn')}
          </Button>

          <Button
            mode={isStateOff ? 'contained' : 'outlined'}
            buttonColor={isStateOff ? '#DC2626' : 'transparent'}
            textColor={isStateOff ? '#FFFFFF' : '#DC2626'}
            disabled={!canSendActuator || !isChannelEnabled}
            onPress={() => handlePromptCommand(`${label}_OFF` as MqttCommand)}
            style={[
              styles.channelBtn,
              !isStateOff && { borderColor: '#FECACA', borderWidth: 1.2 },
            ]}
            contentStyle={styles.channelBtnContent}
            labelStyle={styles.channelBtnLabel}
            compact
          >
            {t('turnOff')}
          </Button>
        </View>
      </View>
    );
  };

  // Home ESP32 status presentation
  const getHomeBadge = () => {
    if (homeStatus === 'online') {
      return { text: t('homeOnline'), color: '#2E7D32', bg: '#E8F5E9', icon: 'wifi-check' as const };
    }
    if (homeStatus === 'offline') {
      return { text: t('homeOffline'), color: '#C62828', bg: '#FFEBEE', icon: 'wifi-off' as const };
    }
    return { text: t('homeUnknown'), color: '#757575', bg: '#F5F5F5', icon: 'wifi-alert' as const };
  };

  // Request status presentation
  const getRequestBadge = () => {
    if (isSettling) {
      return { text: 'Settling (1s)...', color: '#0277BD', bg: '#E1F5FE' };
    }
    switch (requestStatus) {
      case 'pending':
        return {
          text: `${t('statusPending')}${pendingCommand ? ` (${pendingCommand})` : ''}`,
          color: '#E65100',
          bg: '#FFF3E0',
        };
      case 'received':
        return { text: t('statusReceived'), color: '#2E7D32', bg: '#E8F5E9' };
      case 'busy':
        return { text: 'Busy (Not Forwarded)', color: '#F57C00', bg: '#FFF8E1' };
      case 'rejected':
        return { text: 'Rejected (Not Forwarded)', color: '#D84315', bg: '#FBE9E7' };
      case 'duplicate':
        return { text: 'Duplicate Request', color: '#5D4037', bg: '#EFEBE9' };
      case 'unconfirmed':
        return { text: 'Unconfirmed Outcome', color: '#E65100', bg: '#FFF3E0' };
      case 'timeout':
        return { text: t('statusTimeout'), color: '#C62828', bg: '#FFEBEE' };
      case 'error':
        return { text: 'Error / Partial', color: '#B71C1C', bg: '#FFCDD2' };
      default:
        return { text: t('statusIdle'), color: '#616161', bg: '#F5F5F5' };
    }
  };

  const homeBadge = getHomeBadge();
  const reqBadge = getRequestBadge();

  return (
    <>
      <Card style={styles.card}>
        <Card.Content>
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={styles.titleWithIcon}>
              <MaterialCommunityIcons name="chip" size={24} color="#2E7D32" />
              <View>
                <Text style={styles.cardTitle}>{t('hardwareTitle')}</Text>
                <Text style={styles.devSubtitle}>
                  {appMode === 'DEMO'
                    ? 'DEMO Mode (Simulated Data)'
                    : appMode === 'BACKEND_READ_ONLY'
                    ? 'Backend Read-Only (Stage A)'
                    : appMode === 'BACKEND_LIVE_PROTOTYPE'
                    ? 'Stage B Live Prototype'
                    : 'Direct MQTT (WebSocket Dev)'}
                </Text>
              </View>
            </View>

            <TouchableOpacity
              onPress={() => setSettingsModalVisible(true)}
              style={[
                styles.brokerPill,
                {
                  backgroundColor:
                    appMode === 'DEMO'
                      ? '#EDE7F6'
                      : appMode === 'BACKEND_READ_ONLY'
                      ? '#E1F5FE'
                      : isConnected
                      ? '#E8F5E9'
                      : '#FFEBEE',
                },
              ]}
            >
              <View
                style={[
                  styles.brokerDot,
                  {
                    backgroundColor:
                      appMode === 'DEMO'
                        ? '#7B1FA2'
                        : appMode === 'BACKEND_READ_ONLY'
                        ? '#0288D1'
                        : isConnected
                        ? '#2E7D32'
                        : '#C62828',
                  },
                ]}
              />
              <Text
                style={[
                  styles.brokerPillText,
                  {
                    color:
                      appMode === 'DEMO'
                        ? '#7B1FA2'
                        : appMode === 'BACKEND_READ_ONLY'
                        ? '#0288D1'
                        : isConnected
                        ? '#2E7D32'
                        : '#C62828',
                  },
                ]}
              >
                {appMode === 'DEMO'
                  ? 'DEMO ACTIVE'
                  : appMode === 'BACKEND_READ_ONLY'
                  ? 'READ-ONLY RTDB'
                  : isConnecting
                  ? t('brokerConnecting')
                  : isConnected
                  ? isLivePrototypeMode
                    ? 'STAGE B CONNECTED'
                    : t('brokerConnected')
                  : t('brokerDisconnected')}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Mode Banner */}
          {appMode === 'DEMO' && (
            <View style={[styles.warningBox, { backgroundColor: '#EDE7F6', borderColor: '#D1C4E9', marginTop: 10 }]}>
              <MaterialCommunityIcons name="play-box-outline" size={18} color="#7B1FA2" />
              <Text style={[styles.warningBoxText, { color: '#4A148C' }]}>
                DEMO Mode: Visual simulation active. Actions are executed locally without MQTT or backend API publishing.
              </Text>
            </View>
          )}

          {appMode === 'BACKEND_READ_ONLY' && (
            <View style={[styles.warningBox, { backgroundColor: '#E1F5FE', borderColor: '#B3E5FC', marginTop: 10 }]}>
              <MaterialCommunityIcons name="eye-outline" size={18} color="#0288D1" />
              <Text style={[styles.warningBoxText, { color: '#01579B' }]}>
                Backend Read-Only (Stage A): Real-time hardware status is mirrored from Firebase RTDB. All command publishing (including Read Status) is disabled.
              </Text>
            </View>
          )}

          {appMode === 'BACKEND_LIVE_PROTOTYPE' && (
            <View style={[styles.warningBox, { backgroundColor: '#FFF3E0', borderColor: '#FFE0B2', marginTop: 10 }]}>
              <MaterialCommunityIcons name="shield-check-outline" size={18} color="#E65100" />
              <Text style={[styles.warningBoxText, { color: '#BF360C' }]}>
                Stage B Live Prototype: Authenticated HTTPS commands. DO1–DO8 valves and STATUS are active. Live testing requires backend ENABLE_COMMAND_STAGE_B=true.
              </Text>
            </View>
          )}

          <Divider style={styles.divider} />

          {/* Connection Overview */}
          <View style={styles.statusRow}>
            <View style={styles.statusCol}>
              <Text style={styles.sectionLabel}>{t('homeStatusLabel')}</Text>
              <View style={[styles.badge, { backgroundColor: homeBadge.bg }]}>
                <MaterialCommunityIcons name={homeBadge.icon} size={14} color={homeBadge.color} />
                <Text style={[styles.badgeText, { color: homeBadge.color }]}>
                  {homeBadge.text}
                </Text>
              </View>
            </View>

            <View style={styles.statusCol}>
              <Text style={styles.sectionLabel}>Request State</Text>
              <View style={[styles.badge, { backgroundColor: reqBadge.bg }]}>
                {requestStatus === 'pending' ? (
                  <ActivityIndicator size={12} color={reqBadge.color} style={{ marginRight: 4 }} />
                ) : null}
                <Text style={[styles.badgeText, { color: reqBadge.color }]}>
                  {reqBadge.text}
                </Text>
              </View>
            </View>
          </View>

          <Text style={styles.disclaimerText}>
            ℹ️ {t('homeDisclaimer')}
          </Text>

          {/* Read Status Button & Settings */}
          <View style={styles.actionContainer}>
            <Button
              mode="contained"
              icon="sync"
              onPress={() => readStatus()}
              loading={requestStatus === 'pending' && pendingCommand === 'STATUS'}
              disabled={!canIssueRequest}
              buttonColor="#2E7D32"
              textColor="#FFFFFF"
              style={styles.readStatusButton}
            >
              {t('readStatusBtn')}
            </Button>

            {!isConnected && (
              <Button
                mode="outlined"
                icon="cog"
                onPress={() => setSettingsModalVisible(true)}
                textColor="#2E7D32"
                style={styles.settingsButton}
              >
                {t('connectHardware')}
              </Button>
            )}
          </View>

          {/* Status Refresh Required Alert */}
          {requiresStatusRefresh && isConnected && (
            <View style={styles.warningBox}>
              <MaterialCommunityIcons name="alert" size={18} color="#E65100" />
              <Text style={styles.warningBoxText}>
                {t('statusRefreshRequired')}
              </Text>
            </View>
          )}

          {/* Reply Timestamp & Stale Chip */}
          <View style={styles.timestampRow}>
            <Text style={styles.timestampLabel}>
              {t('lastReplyLabel')}:{' '}
              <Text style={styles.timestampValue}>
                {lastValidReplyTime ? formatTimestamp(lastValidReplyTime) : t('noRepliesYet')}
              </Text>
            </Text>
            {isStale && (
              <Chip
                compact
                style={styles.staleChip}
                textStyle={styles.staleChipText}
                icon="clock-alert-outline"
              >
                {t('staleBadge')}
              </Chip>
            )}
          </View>

          <Divider style={styles.divider} />

          {/* ── Section: DO1–DO8 Channels Active ── */}
          <View style={styles.activeChannelsBanner}>
            <View style={styles.activeChannelsHeader}>
              <MaterialCommunityIcons name="valve" size={20} color="#2E7D32" />
              <Text style={styles.activeChannelsTitle}>{t('do1to8Title')}</Text>
            </View>
            <Text style={styles.activeChannelsSubtitle}>{t('do1to8Subtitle')}</Text>
          </View>

          {/* ── 2-Column Responsive DO1–DO8 Control Grid ── */}
          <View style={styles.doGrid}>
            {(['DO1', 'DO2', 'DO3', 'DO4', 'DO5', 'DO6', 'DO7', 'DO8'] as (keyof MqttOutputs)[]).map(
              (key) => renderDoItem(key)
            )}
          </View>

          <Text style={styles.disclaimerText}>
            ⚠️ {t('valveAckDisclaimer')}
          </Text>

          <Divider style={styles.divider} />

          {/* ── Extension Valves V9 / V10 (RS485 Extension) ── */}
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionTitle}>Extension Valves (V9 & V10 via RS485)</Text>
            <Chip compact style={[styles.lockedChip, { backgroundColor: '#E0F2FE' }]}>
              <Text style={{ color: '#0369A1', fontSize: 10, fontWeight: '700' }}>ACTIVE (RS485)</Text>
            </Chip>
          </View>

          <View style={styles.doGrid}>
            {renderExtensionItem('V9', extensions.V9)}
            {renderExtensionItem('V10', extensions.V10)}
          </View>

          {(() => {
            const normalizedP1 = normalizeClientPumpItem(extensions.P1, nowMs);
            const p1Info = getPumpDisplayInfo(extensions.P1, nowMs, language, t);
            const isP1On = normalizedP1.state === 'ON';
            const isP1Off = normalizedP1.state === 'OFF';
            const p1Allowed =
              canControlPump &&
              requestStatus !== 'pending' &&
              !isSettling &&
              (isDemoMode || !requiresStatusRefresh);
            return (
              <View
                style={[
                  styles.doCard,
                  {
                    width: '100%',
                    marginTop: 10,
                    backgroundColor: isP1On ? '#F0FDF4' : isP1Off ? '#FEF2F2' : '#FFFBEB',
                    borderColor: isP1On ? '#86EFAC' : isP1Off ? '#FECACA' : '#FDE68A',
                    borderWidth: 1.4,
                  },
                ]}
              >
                <View style={styles.doCardHeader}>
                  <View style={styles.doLabelRow}>
                    <Text style={styles.doLabel}>P1 ({t('p1CardTitle')})</Text>
                    <View style={[styles.confirmedBadge, { backgroundColor: '#F3E8FF' }]}>
                      <Text style={[styles.confirmedBadgeText, { color: '#7E22CE' }]}>RS485</Text>
                    </View>
                  </View>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: isP1On ? '#15803D' : isP1Off ? '#B91C1C' : '#B45309' }}>
                    {p1Info.stateLabel}
                  </Text>
                </View>
                <Text style={{ fontSize: 11, color: '#475569', marginTop: 4 }}>
                  {t('pumpSourceLabel')}: {p1Info.sourceLabel} • {t('pumpLastAckLabel')}: {p1Info.lastAckTimeText}
                </Text>
                {p1Info.lastConfirmedAgeText ? (
                  <Text style={{ fontSize: 11, color: '#334155', fontWeight: '600', marginTop: 2 }}>
                    {p1Info.lastConfirmedAgeText}
                  </Text>
                ) : null}
                <View style={[styles.doButtonsRow, { marginTop: 8 }]}>
                  <Button
                    mode={isP1On ? 'contained' : 'outlined'}
                    buttonColor={isP1On ? '#16A34A' : 'transparent'}
                    textColor={isP1On ? '#FFFFFF' : '#16A34A'}
                    disabled={!p1Allowed}
                    onPress={() => handlePromptCommand('P1_ON')}
                    style={[styles.channelBtn, !isP1On && { borderColor: '#86EFAC', borderWidth: 1.2 }]}
                    contentStyle={styles.channelBtnContent}
                    labelStyle={styles.channelBtnLabel}
                    compact
                  >
                    {t('turnOn')}
                  </Button>
                  <Button
                    mode={isP1Off ? 'contained' : 'outlined'}
                    buttonColor={isP1Off ? '#DC2626' : 'transparent'}
                    textColor={isP1Off ? '#FFFFFF' : '#DC2626'}
                    disabled={!p1Allowed}
                    onPress={() => handlePromptCommand('P1_OFF')}
                    style={[styles.channelBtn, !isP1Off && { borderColor: '#FECACA', borderWidth: 1.2 }]}
                    contentStyle={styles.channelBtnContent}
                    labelStyle={styles.channelBtnLabel}
                    compact
                  >
                    {t('turnOff')}
                  </Button>
                </View>
              </View>
            );
          })()}

          <Text style={styles.disclaimerText}>
            ℹ️ Extension states show last acknowledged command only (Controller ACK). Not verified by Main STATUS or physical valve feedback.
          </Text>

          <Divider style={styles.divider} />

          {/* ── Bulk ALL Commands (Explicitly Locked) ── */}
          <View style={styles.bulkLockedRow}>
            <MaterialCommunityIcons name="lock-outline" size={16} color="#757575" />
            <Text style={styles.bulkLockedText}>{t('allLockedNotice')}</Text>
          </View>

          {/* ── Last Command Result Card ── */}
          {lastCommandOutcome && (
            <View style={styles.lastOutcomeBox}>
              <View style={styles.lastOutcomeHeader}>
                <Text style={styles.lastOutcomeLabel}>{t('lastCommandLabel')}:</Text>
                <Chip compact style={styles.outcomeResultChip}>
                  {lastCommandOutcome.result}
                </Chip>
              </View>
              <Text style={styles.lastOutcomeCmd}>Command: {lastCommandOutcome.command}</Text>
              {lastCommandOutcome.id ? (
                <Text style={styles.lastOutcomeCmd}>Request ID: {lastCommandOutcome.id}</Text>
              ) : null}
              {lastCommandOutcome.detail ? (
                <Text style={styles.lastOutcomeDetail}>Detail: {lastCommandOutcome.detail}</Text>
              ) : null}
              <Text style={{ fontSize: 11, color: '#757575', marginTop: 4 }}>
                {formatTimestamp(lastCommandOutcome.timestamp)}
              </Text>
              <Text style={[styles.disclaimerText, { marginTop: 6, fontStyle: 'italic' }]}>
                ℹ️ API acceptance is not controller acknowledgement. Controller ACK acknowledges reception, not physical feedback of valve movement or water flow.
              </Text>
            </View>
          )}

          <Divider style={styles.divider} />

          {/* ── Limitations Documentation Toggle ── */}
          <TouchableOpacity
            style={styles.diagToggleRow}
            onPress={() => setShowLimitations(!showLimitations)}
          >
            <View style={styles.diagToggleLeft}>
              <MaterialCommunityIcons name="information" size={18} color="#0277BD" />
              <Text style={[styles.diagToggleText, { color: '#0277BD' }]}>
                {t('limitationsTitle')}
              </Text>
            </View>
            <MaterialCommunityIcons
              name={showLimitations ? 'chevron-up' : 'chevron-down'}
              size={20}
              color="#0277BD"
            />
          </TouchableOpacity>

          {showLimitations && (
            <View style={styles.limitationsBox}>
              <Text style={styles.limitationsText}>{t('limitationsText')}</Text>
            </View>
          )}

          <Divider style={styles.divider} />

          {/* ── Diagnostics Section Toggle ── */}
          <TouchableOpacity
            style={styles.diagToggleRow}
            onPress={() => setShowDiagnostics(!showDiagnostics)}
          >
            <View style={styles.diagToggleLeft}>
              <MaterialCommunityIcons name="clipboard-pulse-outline" size={18} color="#616161" />
              <Text style={styles.diagToggleText}>{t('diagnosticsTitle')}</Text>
              {diagnostics.length > 0 && (
                <View style={styles.diagCountBadge}>
                  <Text style={styles.diagCountText}>{diagnostics.length}</Text>
                </View>
              )}
            </View>
            <MaterialCommunityIcons
              name={showDiagnostics ? 'chevron-up' : 'chevron-down'}
              size={20}
              color="#616161"
            />
          </TouchableOpacity>

          {showDiagnostics && (
            <View style={styles.diagContainer}>
              <View style={styles.diagHeader}>
                <Text style={styles.diagHeaderTitle}>Events ({diagnostics.length})</Text>
                {diagnostics.length > 0 && (
                  <TouchableOpacity onPress={clearDiagnostics}>
                    <Text style={styles.clearDiagText}>{t('clearDiagnostics')}</Text>
                  </TouchableOpacity>
                )}
              </View>

              {diagnostics.length === 0 ? (
                <Text style={styles.noDiagText}>{t('noDiagnostics')}</Text>
              ) : (
                <View style={styles.diagList}>
                  {diagnostics.slice(0, 10).map((item) => (
                    <View key={item.id} style={styles.diagItem}>
                      <View style={styles.diagItemTop}>
                        <Text style={[styles.diagTypeTag, getDiagTypeStyle(item.type)]}>
                          {item.type.toUpperCase()}
                        </Text>
                        <Text style={styles.diagTime}>
                          {new Date(item.timestamp).toLocaleTimeString()}
                        </Text>
                      </View>
                      <Text style={styles.diagMessage} numberOfLines={2}>
                        {item.message}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          )}
        </Card.Content>
      </Card>

      {/* Confirmation Modal */}
      <Modal
        visible={confirmModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmModalVisible(false)}
      >
        <View style={styles.confirmOverlay}>
          <View style={styles.confirmBox}>
            <View style={styles.confirmHeader}>
              <MaterialCommunityIcons name="alert-circle" size={24} color="#E65100" />
              <Text style={styles.confirmTitle}>{t('confirmCommandTitle')}</Text>
            </View>

            <Text style={styles.confirmMessage}>
              Are you sure you want to send command "{selectedCommand}"?
              {"\n\n"}
              {isPumpCommand(selectedCommand)
                ? `⚠️ ${t('pumpStarterWarning')}`
                : '⚠️ Notice: Controller ACK acknowledges command transmission, not physical confirmation of valve movement or water flow.'}
            </Text>

            <View style={styles.confirmActions}>
              <Button
                mode="text"
                onPress={() => setConfirmModalVisible(false)}
                textColor="#757575"
              >
                {t('cancelBtn')}
              </Button>
              <Button
                mode="contained"
                onPress={handleConfirmSend}
                buttonColor="#2E7D32"
              >
                {t('confirmBtn')}
              </Button>
            </View>
          </View>
        </View>
      </Modal>

      {/* MQTT Configuration Modal */}
      <MqttConnectModal
        visible={settingsModalVisible}
        onDismiss={() => setSettingsModalVisible(false)}
      />
    </>
  );
};

const getDiagTypeStyle = (type: string) => {
  switch (type) {
    case 'error':
      return { backgroundColor: '#FFEBEE', color: '#C62828' };
    case 'warn':
      return { backgroundColor: '#FFF3E0', color: '#E65100' };
    case 'tx':
      return { backgroundColor: '#E3F2FD', color: '#1565C0' };
    case 'rx':
      return { backgroundColor: '#E8F5E9', color: '#2E7D32' };
    default:
      return { backgroundColor: '#F5F5F5', color: '#616161' };
  }
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    marginHorizontal: 16,
    marginBottom: 16,
    elevation: 3,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  titleWithIcon: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#1B5E20',
  },
  devSubtitle: {
    fontSize: 11,
    color: '#757575',
    fontWeight: '500',
  },
  brokerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
    gap: 6,
  },
  brokerDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  brokerPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  divider: {
    backgroundColor: '#EEEEEE',
    marginVertical: 12,
  },
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  statusCol: {
    flex: 1,
  },
  sectionLabel: {
    fontSize: 11,
    color: '#757575',
    fontWeight: '600',
    marginBottom: 4,
    textTransform: 'uppercase',
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    gap: 4,
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  disclaimerText: {
    fontSize: 11,
    color: '#757575',
    lineHeight: 15,
    marginTop: 6,
    fontStyle: 'italic',
  },
  actionContainer: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  readStatusButton: {
    flex: 1,
    borderRadius: 8,
  },
  settingsButton: {
    borderRadius: 8,
    borderColor: '#2E7D32',
  },
  warningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFF3E0',
    borderWidth: 1,
    borderColor: '#FFE0B2',
    padding: 10,
    borderRadius: 8,
    marginTop: 10,
  },
  warningBoxText: {
    fontSize: 12,
    color: '#E65100',
    fontWeight: '600',
    flex: 1,
    lineHeight: 16,
  },
  timestampRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
  },
  timestampLabel: {
    fontSize: 12,
    color: '#757575',
  },
  timestampValue: {
    fontWeight: '600',
    color: '#212121',
  },
  staleChip: {
    backgroundColor: '#FFF3E0',
    height: 24,
  },
  staleChipText: {
    fontSize: 10,
    color: '#E65100',
    fontWeight: '700',
  },
  activeChannelsBanner: {
    backgroundColor: '#E8F5E9',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#C8E6C9',
    marginBottom: 10,
  },
  activeChannelsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  activeChannelsTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1B5E20',
  },
  activeChannelsSubtitle: {
    fontSize: 11,
    color: '#388E3C',
    lineHeight: 15,
  },
  doGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6,
  },
  doCard: {
    width: '48.5%',
    padding: 10,
    borderRadius: 12,
    borderWidth: 1.2,
    borderColor: '#E2E8F0',
    elevation: 2,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    marginBottom: 6,
  },
  do1CardBorder: {
    borderColor: '#16A34A',
    borderWidth: 1.8,
  },
  doCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  doLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  doLabel: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  confirmedBadge: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  confirmedBadgeText: {
    fontSize: 8,
    fontWeight: '800',
    color: '#166534',
  },
  doStateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  statePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  stateDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  doStateText: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  doSourceTag: {
    fontSize: 8,
    fontWeight: '600',
    color: '#64748B',
  },
  doButtonsRow: {
    flexDirection: 'row',
    gap: 5,
  },
  channelBtn: {
    flex: 1,
    borderRadius: 8,
  },
  channelBtnContent: {
    height: 32,
  },
  channelBtnLabel: {
    fontSize: 10,
    fontWeight: '800',
    marginVertical: 0,
    marginHorizontal: 0,
  },

  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#212121',
  },
  lockedChip: {
    backgroundColor: '#EEEEEE',
    height: 20,
  },
  extensionRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 6,
  },
  extCard: {
    flex: 1,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E0E0E0',
  },
  extCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 2,
  },
  extLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#424242',
  },
  extStateText: {
    fontSize: 13,
    fontWeight: '800',
  },
  extSourceTag: {
    fontSize: 9,
    fontWeight: '600',
    marginTop: 2,
  },
  lockedNoticeText: {
    fontSize: 11,
    color: '#757575',
    lineHeight: 15,
  },
  bulkLockedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FAFAFA',
    padding: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#EEEEEE',
  },
  bulkLockedText: {
    fontSize: 11,
    color: '#757575',
    flex: 1,
  },
  lastOutcomeBox: {
    marginTop: 12,
    backgroundColor: '#F5F5F5',
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E0E0E0',
  },
  lastOutcomeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  lastOutcomeLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#616161',
  },
  outcomeResultChip: {
    height: 22,
    backgroundColor: '#E0E0E0',
  },
  lastOutcomeCmd: {
    fontSize: 11,
    fontWeight: '600',
    color: '#212121',
  },
  lastOutcomeDetail: {
    fontSize: 11,
    color: '#424242',
    marginTop: 2,
    fontFamily: 'monospace',
  },
  limitationsBox: {
    backgroundColor: '#E1F5FE',
    padding: 10,
    borderRadius: 8,
    marginTop: 6,
  },
  limitationsText: {
    fontSize: 11,
    color: '#01579B',
    lineHeight: 16,
  },
  diagToggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  diagToggleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  diagToggleText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#616161',
  },
  diagCountBadge: {
    backgroundColor: '#E0E0E0',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 10,
  },
  diagCountText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#424242',
  },
  diagContainer: {
    marginTop: 8,
    backgroundColor: '#F9F9F9',
    borderRadius: 8,
    padding: 10,
    borderWidth: 1,
    borderColor: '#EEEEEE',
  },
  diagHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  diagHeaderTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#757575',
  },
  clearDiagText: {
    fontSize: 11,
    color: '#C62828',
    fontWeight: '600',
  },
  noDiagText: {
    fontSize: 11,
    color: '#9E9E9E',
    textAlign: 'center',
    paddingVertical: 8,
    fontStyle: 'italic',
  },
  diagList: {
    gap: 6,
  },
  diagItem: {
    backgroundColor: '#FFFFFF',
    padding: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#EEEEEE',
  },
  diagItemTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 2,
  },
  diagTypeTag: {
    fontSize: 9,
    fontWeight: '800',
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 3,
  },
  diagTime: {
    fontSize: 10,
    color: '#9E9E9E',
  },
  diagMessage: {
    fontSize: 11,
    color: '#424242',
    fontFamily: 'monospace',
  },
  confirmOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  confirmBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 20,
    width: '100%',
    maxWidth: 340,
    elevation: 6,
  },
  confirmHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  confirmTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#212121',
  },
  confirmMessage: {
    fontSize: 13,
    color: '#424242',
    lineHeight: 18,
    marginBottom: 20,
  },
  confirmActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 12,
  },
});
