import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  Animated,
} from 'react-native';
import { Card, Text, Button, Divider, Switch } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRoute } from '@react-navigation/native';
import { ref, onValue, set } from 'firebase/database';
import { db } from '../../firebase/config';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useMqtt } from '../../context/MqttContext';
import { LanguageToggleButton } from '../../components/LanguageToggleButton';
import { PulsingDot } from '../../components/PulsingDot';
import {
  MqttOutputs,
  MqttCommand,
  PumpStatus,
} from '../../types';
import { formatTimestamp } from '../../utils/helpers';
import {
  describePumpOutcome,
  getPumpDisplayInfo,
  isPumpCommand,
  isPumpControlRole,
  normalizeClientPumpItem,
} from '../../utils/pumpState';
import { tokens } from '../../theme/tokens';

export const ControlsScreen: React.FC = () => {
  const route = useRoute<any>();
  const { user } = useAuth();
  const { t, language } = useLanguage();
  const {
    appMode,
    isDemoMode,
    isLivePrototypeMode,
    backendReachable,
    farmRole,
    canControlPump,
    isConnected,
    replySubscribed,
    outputs,
    extensions,
    requestStatus,
    pendingCommand,
    requiresStatusRefresh,
    isSettling,
    lastCommandOutcome,
    sendCommand,
    readStatus,
  } = useMqtt();

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

  // Segment selector: 'valves' or 'pumps'
  const initialSegment = route.params?.screen === 'Pumps' ? 'pumps' : 'valves';
  const [activeSegment, setActiveSegment] = useState<'valves' | 'pumps'>(initialSegment);

  // Sync route params if navigation pushes new target
  useEffect(() => {
    if (route.params?.screen === 'Pumps') {
      setActiveSegment('pumps');
    } else if (route.params?.screen === 'Valves') {
      setActiveSegment('valves');
    }
  }, [route.params?.screen]);

  // Confirmation Modal State for Valves
  const [confirmModalVisible, setConfirmModalVisible] = useState(false);
  const [selectedCommand, setSelectedCommand] = useState<MqttCommand | null>(null);

  // Legacy Cloud Pump Status (Firebase RTDB)
  const [legacyPumpStatus, setLegacyPumpStatus] = useState<PumpStatus | null>(null);
  const [legacyPumpLoading, setLegacyPumpLoading] = useState(false);
  const pumpCardScale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const pumpRef = ref(db, 'pump/status');
    const unsub = onValue(pumpRef, (snapshot) => {
      const data = snapshot.val() as PumpStatus | null;
      setLegacyPumpStatus(data);
    });
    return () => unsub();
  }, []);

  const toggleLegacyPump = async () => {
    if (!user) return;
    setLegacyPumpLoading(true);

    Animated.sequence([
      Animated.timing(pumpCardScale, {
        toValue: 0.98,
        duration: 100,
        useNativeDriver: true,
      }),
      Animated.timing(pumpCardScale, {
        toValue: 1,
        duration: 150,
        useNativeDriver: true,
      }),
    ]).start();

    try {
      const newStatus: PumpStatus = {
        isOn: !legacyPumpStatus?.isOn,
        lastChanged: Date.now(),
        changedBy: user.email ?? 'unknown',
      };
      await set(ref(db, 'pump/status'), newStatus);
    } catch {
      // ignore
    } finally {
      setLegacyPumpLoading(false);
    }
  };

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

  // Render a DO channel item
  const renderDoItem = (key: keyof MqttOutputs) => {
    const item = outputs[key];
    const isChannelEnabled = isDemoMode || isLivePrototypeMode || appMode === 'DIRECT_MQTT_DEV';

    const isStateOn = item.state === 'ON';
    const isStateOff = item.state === 'OFF';
    const isUncertain = item.state === 'UNCERTAIN';

    let cardBg: string = tokens.colors.surface;
    let cardBorder: string = tokens.colors.borderSubtle;
    let textColor: string = tokens.colors.neutralFg;
    let iconName: React.ComponentProps<typeof MaterialCommunityIcons>['name'] = 'power-standby';
    let statusPillBg: string = tokens.colors.neutralBg;

    if (isStateOn) {
      cardBg = tokens.colors.surface;
      cardBorder = tokens.colors.accentEmerald;
      textColor = tokens.colors.successFg;
      iconName = 'valve-open';
      statusPillBg = tokens.colors.successBg;
    } else if (isStateOff) {
      cardBg = tokens.colors.surface;
      cardBorder = tokens.colors.borderSubtle;
      textColor = tokens.colors.errorFg;
      iconName = 'valve-closed';
      statusPillBg = tokens.colors.errorBg;
    } else if (isUncertain) {
      cardBg = tokens.colors.surface;
      cardBorder = tokens.colors.warnBorder;
      textColor = tokens.colors.warnFg;
      iconName = 'alert-circle-outline';
      statusPillBg = tokens.colors.warnBg;
    }

    const sourceTag =
      item.source === 'STATUS'
        ? 'STATUS-verified'
        : item.source === 'ACK'
        ? 'Controller ACK'
        : item.state === 'UNCERTAIN'
        ? 'UNCERTAIN'
        : '';

    const cmdOn = `${key}_ON` as MqttCommand;
    const cmdOff = `${key}_OFF` as MqttCommand;

    const isPendingThisOn = pendingCommand === cmdOn;
    const isPendingThisOff = pendingCommand === cmdOff;
    const isThisPending = isPendingThisOn || isPendingThisOff;

    return (
      <View
        key={key}
        style={[
          styles.valveCard,
          {
            backgroundColor: cardBg,
            borderColor: cardBorder,
          },
        ]}
      >
        <View style={styles.valveCardHeader}>
          <View style={styles.valveLabelRow}>
            <Text style={styles.valveLabel}>{key}</Text>
            {isChannelEnabled ? (
              <View style={[styles.badgePill, { backgroundColor: '#E0F2FE' }]}>
                <Text style={[styles.badgePillText, { color: '#0369A1' }]}>ACTIVE</Text>
              </View>
            ) : (
              <View style={[styles.badgePill, { backgroundColor: '#ECEFF1' }]}>
                <Text style={[styles.badgePillText, { color: '#78909C' }]}>LOCKED</Text>
              </View>
            )}
          </View>
          <MaterialCommunityIcons name={iconName} size={22} color={textColor} />
        </View>

        <View style={styles.valveStateRow}>
          <View style={[styles.statePill, { backgroundColor: statusPillBg }]}>
            <View style={[styles.stateDot, { backgroundColor: textColor }]} />
            <Text style={[styles.stateText, { color: textColor }]}>
              {item.state}
            </Text>
          </View>
          {sourceTag ? (
            <Text style={[styles.sourceTag, { color: textColor }]} numberOfLines={1}>
              {sourceTag}
            </Text>
          ) : null}
        </View>

        <View style={styles.actionButtonsRow}>
          <TouchableOpacity
            style={[
              styles.actionBtn,
              styles.btnOn,
              (!canSendActuator || !isChannelEnabled || isThisPending) && styles.btnDisabled,
              isStateOn && styles.btnActiveOn,
            ]}
            disabled={!canSendActuator || !isChannelEnabled || isThisPending}
            onPress={() => handlePromptCommand(cmdOn)}
            activeOpacity={0.7}
          >
            {isPendingThisOn ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={[styles.actionBtnText, isStateOn && styles.actionBtnTextActive]}>
                ON
              </Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.actionBtn,
              styles.btnOff,
              (!canSendActuator || !isChannelEnabled || isThisPending) && styles.btnDisabled,
              isStateOff && styles.btnActiveOff,
            ]}
            disabled={!canSendActuator || !isChannelEnabled || isThisPending}
            onPress={() => handlePromptCommand(cmdOff)}
            activeOpacity={0.7}
          >
            {isPendingThisOff ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={[styles.actionBtnText, isStateOff && styles.actionBtnTextActive]}>
                OFF
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  // Render an Extension valve channel item (V9, V10)
  const renderExtItem = (key: 'V9' | 'V10') => {
    const item = extensions[key];
    const isChannelEnabled = isDemoMode || isLivePrototypeMode || appMode === 'DIRECT_MQTT_DEV';

    const isStateOn = item.state === 'ON';
    const isStateOff = item.state === 'OFF';
    const isUncertain = item.state === 'UNCERTAIN';

    let cardBg: string = tokens.colors.surface;
    let cardBorder: string = tokens.colors.borderSubtle;
    let textColor: string = tokens.colors.neutralFg;
    let iconName: React.ComponentProps<typeof MaterialCommunityIcons>['name'] = 'power-standby';
    let statusPillBg: string = tokens.colors.neutralBg;

    if (isStateOn) {
      cardBg = tokens.colors.surface;
      cardBorder = tokens.colors.accentEmerald;
      textColor = tokens.colors.successFg;
      iconName = 'valve-open';
      statusPillBg = tokens.colors.successBg;
    } else if (isStateOff) {
      cardBg = tokens.colors.surface;
      cardBorder = tokens.colors.borderSubtle;
      textColor = tokens.colors.errorFg;
      iconName = 'valve-closed';
      statusPillBg = tokens.colors.errorBg;
    } else if (isUncertain) {
      cardBg = tokens.colors.surface;
      cardBorder = tokens.colors.warnBorder;
      textColor = tokens.colors.warnFg;
      iconName = 'alert-circle-outline';
      statusPillBg = tokens.colors.warnBg;
    }

    const sourceTag =
      item.source === 'ACK'
        ? 'Controller ACK'
        : item.state === 'UNCERTAIN'
        ? 'UNCERTAIN'
        : '';

    const cmdOn = `${key}_ON` as MqttCommand;
    const cmdOff = `${key}_OFF` as MqttCommand;

    const isPendingThisOn = pendingCommand === cmdOn;
    const isPendingThisOff = pendingCommand === cmdOff;
    const isThisPending = isPendingThisOn || isPendingThisOff;

    return (
      <View
        key={key}
        style={[
          styles.valveCard,
          {
            backgroundColor: cardBg,
            borderColor: cardBorder,
          },
        ]}
      >
        <View style={styles.valveCardHeader}>
          <View style={styles.valveLabelRow}>
            <Text style={styles.valveLabel}>{key}</Text>
            <View style={[styles.badgePill, { backgroundColor: '#F3E8FF' }]}>
              <Text style={[styles.badgePillText, { color: '#7E22CE' }]}>RS485 EXT</Text>
            </View>
          </View>
          <MaterialCommunityIcons name={iconName} size={22} color={textColor} />
        </View>

        <View style={styles.valveStateRow}>
          <View style={[styles.statePill, { backgroundColor: statusPillBg }]}>
            <View style={[styles.stateDot, { backgroundColor: textColor }]} />
            <Text style={[styles.stateText, { color: textColor }]}>
              {item.state}
            </Text>
          </View>
          {sourceTag ? (
            <Text style={[styles.sourceTag, { color: textColor }]} numberOfLines={1}>
              {sourceTag}
            </Text>
          ) : null}
        </View>

        <View style={styles.actionButtonsRow}>
          <TouchableOpacity
            style={[
              styles.actionBtn,
              styles.btnOn,
              (!canSendActuator || !isChannelEnabled || isThisPending) && styles.btnDisabled,
              isStateOn && styles.btnActiveOn,
            ]}
            disabled={!canSendActuator || !isChannelEnabled || isThisPending}
            onPress={() => handlePromptCommand(cmdOn)}
            activeOpacity={0.7}
          >
            {isPendingThisOn ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={[styles.actionBtnText, isStateOn && styles.actionBtnTextActive]}>
                ON
              </Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.actionBtn,
              styles.btnOff,
              (!canSendActuator || !isChannelEnabled || isThisPending) && styles.btnDisabled,
              isStateOff && styles.btnActiveOff,
            ]}
            disabled={!canSendActuator || !isChannelEnabled || isThisPending}
            onPress={() => handlePromptCommand(cmdOff)}
            activeOpacity={0.7}
          >
            {isPendingThisOff ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={[styles.actionBtnText, isStateOff && styles.actionBtnTextActive]}>
                OFF
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {/* Header */}
      <LinearGradient colors={[tokens.colors.brandDeep, tokens.colors.brandMid]} style={styles.header}>
        <View style={styles.headerTitleRow}>
          <Text style={styles.headerTitle}>Equipment Controls</Text>
          <LanguageToggleButton variant="glass" />
        </View>

        {/* Top Segmented Selector */}
        <View style={styles.segmentContainer}>
          <TouchableOpacity
            style={[
              styles.segmentBtn,
              activeSegment === 'valves' && styles.segmentBtnActive,
            ]}
            onPress={() => setActiveSegment('valves')}
            activeOpacity={0.8}
          >
            <MaterialCommunityIcons
              name="valve"
              size={18}
              color={activeSegment === 'valves' ? tokens.colors.brandDeep : tokens.colors.textOnBrand}
            />
            <Text
              style={[
                styles.segmentBtnText,
                activeSegment === 'valves' && styles.segmentBtnTextActive,
              ]}
            >
              Irrigation Valves
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.segmentBtn,
              activeSegment === 'pumps' && styles.segmentBtnActive,
            ]}
            onPress={() => setActiveSegment('pumps')}
            activeOpacity={0.8}
          >
            <MaterialCommunityIcons
              name="water-pump"
              size={18}
              color={activeSegment === 'pumps' ? tokens.colors.brandDeep : tokens.colors.textOnBrand}
            />
            <Text
              style={[
                styles.segmentBtnText,
                activeSegment === 'pumps' && styles.segmentBtnTextActive,
              ]}
            >
              Water Pumps & Relays
            </Text>
          </TouchableOpacity>
        </View>
      </LinearGradient>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {/* ── VALVES VIEW ── */}
        {activeSegment === 'valves' && (
          <View>
            {/* Action Bar with Refresh STATUS */}
            <View style={styles.actionBar}>
              <View style={styles.actionBarInfo}>
                <Text style={styles.sectionTitle}>Main Field Valves (DO1–DO8)</Text>
                <Text style={styles.sectionSubtitle}>
                  Confirmed by STATUS or ACK. One request at a time.
                </Text>
              </View>
              <Button
                mode="outlined"
                icon="sync"
                onPress={() => readStatus()}
                disabled={!canIssueRequest}
                loading={requestStatus === 'pending' && pendingCommand === 'STATUS'}
                textColor={tokens.colors.brandDeep}
                style={styles.refreshBtn}
                contentStyle={{ height: 36 }}
              >
                Refresh
              </Button>
            </View>

            {/* Status Refresh Required Banner */}
            {!isDemoMode && requiresStatusRefresh && isConnected && (
              <View style={styles.safetyNotice}>
                <MaterialCommunityIcons name="alert-outline" size={18} color="#D97706" style={{ marginRight: 8 }} />
                <Text style={styles.safetyNoticeText}>
                  {t('statusRefreshRequired')}
                </Text>
              </View>
            )}

            {/* Pending Command Banner */}
            {requestStatus === 'pending' && (
              <View style={styles.pendingBanner}>
                <ActivityIndicator size="small" color="#B45309" style={{ marginRight: 8 }} />
                <Text style={styles.pendingBannerText}>
                  Command <Text style={{ fontWeight: '700' }}>{pendingCommand}</Text> in transit…
                </Text>
              </View>
            )}

            {/* Main DO1–DO8 Grid */}
            <View style={styles.valveGrid}>
              {(['DO1', 'DO2', 'DO3', 'DO4', 'DO5', 'DO6', 'DO7', 'DO8'] as (keyof MqttOutputs)[]).map(
                (key) => renderDoItem(key)
              )}
            </View>

            {/* Extension V9/V10 Section */}
            <View style={[styles.actionBar, { marginTop: 24 }]}>
              <View style={styles.actionBarInfo}>
                <Text style={styles.sectionTitle}>Extension Valves (V9 & V10)</Text>
                <Text style={styles.sectionSubtitle}>
                  RS485 bus modules. Main STATUS does not overwrite these states.
                </Text>
              </View>
            </View>

            <View style={styles.valveGrid}>
              {(['V9', 'V10'] as const).map((key) => renderExtItem(key))}
            </View>
          </View>
        )}

        {/* ── PUMPS VIEW ── */}
        {activeSegment === 'pumps' && (() => {
          const normalizedP1 = normalizeClientPumpItem(extensions.P1, nowMs);
          const pumpDisplay = getPumpDisplayInfo(extensions.P1, nowMs, language, t);
          const pumpOutcome = describePumpOutcome(lastCommandOutcome, t);

          const isPumpOn = normalizedP1.state === 'ON';
          const isPumpOff = normalizedP1.state === 'OFF';
          const isPumpUnknown = normalizedP1.state === 'UNKNOWN' || normalizedP1.state === 'UNCERTAIN';

          const pumpStateColor = isPumpOn
            ? '#15803D'
            : isPumpOff
            ? '#B91C1C'
            : '#B45309';
          const pumpPillBg = isPumpOn
            ? '#DCFCE7'
            : isPumpOff
            ? '#FEE2E2'
            : '#FEF3C7';

          const isPendingP1On = pendingCommand === 'P1_ON';
          const isPendingP1Off = pendingCommand === 'P1_OFF';
          const isP1Pending = isPendingP1On || isPendingP1Off;

          const pumpButtonsEnabled =
            canControlPump &&
            requestStatus !== 'pending' &&
            !isSettling &&
            (isDemoMode || !requiresStatusRefresh);

          let pumpDisabledReason: string | null = null;
          if (!isDemoMode && appMode === 'BACKEND_READ_ONLY') {
            pumpDisabledReason = t('pumpDisabledReadOnly');
          } else if (!isDemoMode && (!backendReachable || !isConnected)) {
            pumpDisabledReason = t('pumpDisabledOffline');
          } else if (
            (isDemoMode && (farmRole === 'member' || farmRole === 'worker')) ||
            (!isDemoMode && !isPumpControlRole(farmRole))
          ) {
            pumpDisabledReason = t('pumpDisabledRole');
          } else if (!isDemoMode && requiresStatusRefresh) {
            pumpDisabledReason = t('pumpDisabledStatusRequired');
          }

          return (
          <View>
            <View style={styles.actionBar}>
              <View style={styles.actionBarInfo}>
                <Text style={styles.sectionTitle}>{t('pumpsSectionTitle')}</Text>
                <Text style={styles.sectionSubtitle}>
                  {t('pumpsSectionSubtitle')}
                </Text>
              </View>
            </View>

            {/* Status Refresh Required Banner */}
            {!isDemoMode && requiresStatusRefresh && isConnected && (
              <View style={styles.safetyNotice}>
                <MaterialCommunityIcons name="alert-outline" size={18} color="#D97706" style={{ marginRight: 8 }} />
                <Text style={styles.safetyNoticeText}>
                  {t('statusRefreshRequired')}
                </Text>
              </View>
            )}

            {/* Pending Command Banner */}
            {requestStatus === 'pending' && (
              <View style={styles.pendingBanner}>
                <ActivityIndicator size="small" color="#B45309" style={{ marginRight: 8 }} />
                <Text style={styles.pendingBannerText}>
                  Command <Text style={{ fontWeight: '700' }}>{pendingCommand}</Text> in transit…
                </Text>
              </View>
            )}

            {/* Single P1 Pump Card */}
            <Card
              style={[
                styles.relayCard,
                {
                  borderWidth: 1.5,
                  borderColor: isPumpOn ? tokens.colors.successBorder : isPumpOff ? tokens.colors.errorBorder : tokens.colors.warnBorder,
                },
              ]}
              elevation={0}
            >
              <Card.Content>
                <View style={styles.relayCardHeader}>
                  <View style={styles.relayTitleBox}>
                    <View
                      style={[
                        styles.relayIconBg,
                        { backgroundColor: pumpPillBg },
                      ]}
                    >
                      <MaterialCommunityIcons
                        name={isPumpOn ? 'water-pump' : isPumpOff ? 'water-pump-off' : 'help-circle-outline'}
                        size={24}
                        color={pumpStateColor}
                      />
                    </View>
                    <View style={{ flexShrink: 1 }}>
                      <Text style={styles.relayCardTitle}>{t('p1CardTitle')}</Text>
                      <Text style={styles.relayCardRole}>{t('p1CardSubtitle')}</Text>
                    </View>
                  </View>
                  <View style={[styles.badgePill, { backgroundColor: '#F3E8FF', paddingHorizontal: 8, paddingVertical: 3 }]}>
                    <Text style={[styles.badgePillText, { color: '#7E22CE', fontSize: 10 }]}>RS485 EXT</Text>
                  </View>
                </View>

                <Divider style={{ marginVertical: 12 }} />

                {/* P1 Confirmed State, Last ACK, Source */}
                <View style={styles.p1MetaGrid}>
                  <View style={styles.p1MetaRow}>
                    <Text style={styles.relayStateLabel}>{t('pumpStateLabel')}</Text>
                    <View style={[styles.statePill, { backgroundColor: pumpPillBg }]}>
                      <View style={[styles.stateDot, { backgroundColor: pumpStateColor }]} />
                      <Text style={[styles.stateText, { color: pumpStateColor }]}>
                        {pumpDisplay.stateLabel}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.p1MetaRow}>
                    <Text style={styles.relayStateLabel}>{t('pumpSourceLabel')}</Text>
                    <Text style={styles.p1MetaValue}>{pumpDisplay.sourceLabel}</Text>
                  </View>

                  <View style={styles.p1MetaRow}>
                    <Text style={styles.relayStateLabel}>{t('pumpLastAckLabel')}</Text>
                    <Text style={styles.p1MetaValue}>{pumpDisplay.lastAckTimeText}</Text>
                  </View>

                  {pumpDisplay.lastConfirmedAgeText ? (
                    <View style={styles.p1AgePill}>
                      <MaterialCommunityIcons name="clock-outline" size={14} color="#475569" />
                      <Text style={styles.p1AgeText}>{pumpDisplay.lastConfirmedAgeText}</Text>
                    </View>
                  ) : null}
                </View>

                {isPumpUnknown ? (
                  <Text style={styles.p1UnknownNote}>
                    {t('pumpNoAutoExclusionNote')}
                  </Text>
                ) : (
                  <Text style={styles.p1UnknownNote}>
                    {t('pumpNoAutoExclusionNote')}
                  </Text>
                )}

                <Divider style={{ marginVertical: 12 }} />

                {/* P1 Action Buttons */}
                <View style={styles.p1ButtonsRow}>
                  <Button
                    mode="contained"
                    icon="play"
                    disabled={!pumpButtonsEnabled || isP1Pending}
                    loading={isPendingP1On}
                    onPress={() => handlePromptCommand('P1_ON')}
                    buttonColor={isPumpOn ? '#15803D' : '#16A34A'}
                    textColor="#FFFFFF"
                    style={styles.p1ActionBtn}
                  >
                    {t('pumpStartBtn')}
                  </Button>
                  <Button
                    mode="contained"
                    icon="stop"
                    disabled={!pumpButtonsEnabled || isP1Pending}
                    loading={isPendingP1Off}
                    onPress={() => handlePromptCommand('P1_OFF')}
                    buttonColor={isPumpOff ? '#B91C1C' : '#DC2626'}
                    textColor="#FFFFFF"
                    style={styles.p1ActionBtn}
                  >
                    {t('pumpStopBtn')}
                  </Button>
                </View>

                {pumpDisabledReason ? (
                  <View style={[styles.safetyNotice, { marginTop: 12, marginBottom: 0 }]}>
                    <MaterialCommunityIcons name="lock-outline" size={18} color="#B45309" style={{ marginRight: 8 }} />
                    <Text style={styles.safetyNoticeText}>{pumpDisabledReason}</Text>
                  </View>
                ) : null}

                {/* Honest Last P1 Command Result */}
                {pumpOutcome && lastCommandOutcome ? (
                  <View
                    style={[
                      styles.p1OutcomeBox,
                      pumpOutcome.tone === 'success'
                        ? { backgroundColor: '#F0FDF4', borderColor: '#86EFAC' }
                        : pumpOutcome.tone === 'warn'
                        ? { backgroundColor: '#FFFBEB', borderColor: '#FDE68A' }
                        : { backgroundColor: '#FEF2F2', borderColor: '#FECACA' },
                    ]}
                  >
                    <View style={styles.p1OutcomeHeader}>
                      <Text style={styles.p1OutcomeTitle}>
                        {lastCommandOutcome.command} → {pumpOutcome.resultBadge}
                      </Text>
                      <Text style={styles.p1OutcomeTime}>
                        {formatTimestamp(lastCommandOutcome.timestamp, t)}
                      </Text>
                    </View>
                    <Text style={styles.p1OutcomeDetail}>{pumpOutcome.explanation}</Text>
                    {lastCommandOutcome.detail ? (
                      <Text style={styles.p1OutcomeRaw}>
                        Detail: {lastCommandOutcome.detail}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </Card.Content>
            </Card>

            {/* Legacy Cloud Motor Card (Firebase RTDB) */}
            <Text style={[styles.sectionTitle, { marginTop: 28, marginBottom: 8 }]}>
              Cloud Motor (Legacy / Firebase)
            </Text>
            <Animated.View style={{ transform: [{ scale: pumpCardScale }] }}>
              <Card
                style={[
                  styles.pumpCard,
                  legacyPumpStatus?.isOn && styles.pumpCardActive,
                ]}
                elevation={0}
              >
                <Card.Content>
                  <View style={styles.pumpHeader}>
                    <View>
                      <View style={styles.pumpTitleRow}>
                        <MaterialCommunityIcons name="water-outline" size={18} color={tokens.colors.brandDeep} />
                        <Text style={styles.pumpTitle}>Primary Motor Switch</Text>
                        {legacyPumpStatus?.isOn && (
                          <View style={styles.activeBadge}>
                            <Text style={styles.activeBadgeText}>ACTIVE</Text>
                          </View>
                        )}
                      </View>
                      <View style={styles.statusRow}>
                        <PulsingDot
                          color={legacyPumpStatus?.isOn ? tokens.colors.accentEmerald : tokens.colors.errorFg}
                          active={legacyPumpStatus?.isOn ?? false}
                          size={10}
                        />
                        <Text
                          style={[
                            styles.statusLabel,
                            { color: legacyPumpStatus?.isOn ? tokens.colors.successFg : tokens.colors.errorFg },
                          ]}
                        >
                          {legacyPumpStatus?.isOn ? 'RUNNING' : 'STOPPED'}
                        </Text>
                      </View>
                    </View>
                    {legacyPumpLoading ? (
                      <ActivityIndicator size="large" color={tokens.colors.brandDeep} />
                    ) : (
                      <Switch
                        value={legacyPumpStatus?.isOn ?? false}
                        onValueChange={toggleLegacyPump}
                        disabled={legacyPumpLoading}
                        color={tokens.colors.brandDeep}
                      />
                    )}
                  </View>

                  <Divider style={{ marginVertical: 12, backgroundColor: tokens.colors.borderSubtle }} />

                  <View style={styles.pumpMeta}>
                    {legacyPumpStatus?.lastChanged ? (
                      <>
                        <Text style={styles.metaText}>
                          Last changed: {formatTimestamp(legacyPumpStatus.lastChanged, t)}
                        </Text>
                        <Text style={styles.metaText}>
                          Changed by: {legacyPumpStatus.changedBy}
                        </Text>
                      </>
                    ) : (
                      <Text style={styles.metaText}>No cloud motor transactions yet</Text>
                    )}
                  </View>
                </Card.Content>
              </Card>
            </Animated.View>
          </View>
          );
        })()}
      </ScrollView>

      {/* Confirmation Modal */}
      <Modal
        visible={confirmModalVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setConfirmModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <MaterialCommunityIcons name="alert-circle" size={28} color="#D97706" />
              <Text style={styles.modalTitle}>
                {isPumpCommand(selectedCommand) ? t('confirmPumpTitle') : t('confirmValveTitle')}
              </Text>
            </View>
            <Text style={styles.modalMessage}>
              {t('confirmCommandMessage').replace('%cmd%', String(selectedCommand || ''))}
            </Text>
            {isPumpCommand(selectedCommand) ? (
              <View style={[styles.safetyNotice, { marginBottom: 16 }]}>
                <MaterialCommunityIcons name="alert-outline" size={18} color="#D97706" style={{ marginRight: 8 }} />
                <Text style={styles.safetyNoticeText}>{t('pumpStarterWarning')}</Text>
              </View>
            ) : null}
            <View style={styles.modalButtons}>
              <Button
                mode="outlined"
                onPress={() => setConfirmModalVisible(false)}
                textColor="#64748B"
                style={styles.modalCancelBtn}
              >
                {t('cancelBtn')}
              </Button>
              <Button
                mode="contained"
                onPress={handleConfirmSend}
                buttonColor="#2E7D32"
                style={styles.modalConfirmBtn}
              >
                {t('confirmBtn')}
              </Button>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: tokens.colors.canvas },
  header: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 16,
  },
  headerTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  headerTitle: {
    fontSize: 21,
    fontWeight: '800',
    color: tokens.colors.textOnBrand,
    letterSpacing: -0.3,
  },
  segmentContainer: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 14,
    padding: 4,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: 10,
    gap: 6,
  },
  segmentBtnActive: {
    backgroundColor: tokens.colors.surface,
  },
  segmentBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: tokens.colors.textOnBrand,
  },
  segmentBtnTextActive: {
    color: tokens.colors.brandDeep,
  },
  scroll: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 36 },
  actionBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  actionBarInfo: { flex: 1, marginRight: 12 },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: tokens.colors.textPrimary,
  },
  sectionSubtitle: {
    fontSize: 11,
    color: tokens.colors.textMuted,
    marginTop: 2,
  },
  refreshBtn: {
    borderColor: tokens.colors.brandDeep,
    borderRadius: tokens.radii.pill,
  },
  pendingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: tokens.colors.warnBg,
    padding: 12,
    borderRadius: 12,
    marginBottom: 12,
  },
  pendingBannerText: {
    fontSize: 12,
    color: tokens.colors.warnFg,
  },
  valveGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  valveCard: {
    width: '48%',
    borderRadius: tokens.radii.md,
    padding: 12,
    borderWidth: 1.2,
    ...tokens.cardShadow,
  },
  valveCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  valveLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  valveLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: tokens.colors.textPrimary,
  },
  badgePill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: tokens.radii.pill,
  },
  badgePillText: {
    fontSize: 9,
    fontWeight: '700',
  },
  valveStateRow: {
    marginVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  statePill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: tokens.radii.pill,
    gap: 5,
  },
  stateDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  stateText: {
    fontSize: 11,
    fontWeight: '800',
  },
  sourceTag: {
    fontSize: 9,
    fontWeight: '600',
    maxWidth: '50%',
  },
  actionButtonsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  actionBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: tokens.radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnOn: {
    backgroundColor: tokens.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: tokens.colors.borderStrong,
  },
  btnOff: {
    backgroundColor: tokens.colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: tokens.colors.borderStrong,
  },
  btnActiveOn: {
    backgroundColor: tokens.colors.brandDeep,
    borderColor: tokens.colors.brandDeep,
  },
  btnActiveOff: {
    backgroundColor: tokens.colors.errorFg,
    borderColor: tokens.colors.errorFg,
  },
  btnDisabled: {
    opacity: 0.4,
  },
  actionBtnText: {
    fontSize: 11,
    fontWeight: '800',
    color: tokens.colors.textSecondary,
  },
  actionBtnTextActive: {
    color: tokens.colors.textOnBrand,
  },
  safetyNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: tokens.colors.warnBg,
    borderWidth: 1,
    borderColor: tokens.colors.warnBorder,
    padding: 11,
    borderRadius: 12,
    marginBottom: 14,
  },
  safetyNoticeText: {
    flex: 1,
    fontSize: 11,
    color: tokens.colors.warnFg,
    lineHeight: 16,
  },
  pumpsList: {
    gap: 12,
  },
  relayCard: {
    backgroundColor: tokens.colors.surface,
    borderRadius: tokens.radii.md,
    ...tokens.cardShadow,
  },
  relayCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  relayTitleBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  relayIconBg: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: tokens.colors.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  relayCardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: tokens.colors.textPrimary,
  },
  relayCardRole: {
    fontSize: 11,
    color: tokens.colors.textMuted,
    marginTop: 1,
  },
  pendingMappingBadge: {
    backgroundColor: tokens.colors.warnBg,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: tokens.radii.pill,
  },
  pendingMappingText: {
    fontSize: 10,
    fontWeight: '700',
    color: tokens.colors.warnFg,
  },
  relayActionsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  relayStateInfo: {
    flex: 1,
  },
  relayStateLabel: {
    fontSize: 10,
    color: tokens.colors.textMuted,
    textTransform: 'uppercase',
    fontWeight: '600',
  },
  relayStateVal: {
    fontSize: 11,
    fontWeight: '700',
    color: tokens.colors.textSecondary,
    marginTop: 2,
  },
  relayButtonsGroup: {
    flexDirection: 'row',
  },
  disabledRelayBtn: {
    borderRadius: 8,
  },
  p1MetaGrid: {
    gap: 8,
  },
  p1MetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  p1MetaValue: {
    fontSize: 12,
    fontWeight: '700',
    color: tokens.colors.textPrimary,
  },
  p1AgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: tokens.colors.surfaceSubtle,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    marginTop: 2,
  },
  p1AgeText: {
    fontSize: 12,
    fontWeight: '600',
    color: tokens.colors.textPrimary,
  },
  p1UnknownNote: {
    fontSize: 11,
    color: tokens.colors.textMuted,
    marginTop: 10,
    lineHeight: 15,
  },
  p1ButtonsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  p1ActionBtn: {
    flex: 1,
    borderRadius: 12,
  },
  p1OutcomeBox: {
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  p1OutcomeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  p1OutcomeTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: tokens.colors.textPrimary,
  },
  p1OutcomeTime: {
    fontSize: 10,
    color: tokens.colors.textMuted,
  },
  p1OutcomeDetail: {
    fontSize: 11,
    color: tokens.colors.textSecondary,
    lineHeight: 16,
  },
  p1OutcomeRaw: {
    fontSize: 10,
    color: tokens.colors.textMuted,
    marginTop: 4,
  },
  pumpCard: {
    backgroundColor: tokens.colors.surface,
    borderRadius: tokens.radii.md,
    borderWidth: 1,
    borderColor: tokens.colors.borderSubtle,
    ...tokens.cardShadow,
  },
  pumpCardActive: {
    borderColor: tokens.colors.accentEmerald,
    backgroundColor: tokens.colors.surface,
  },
  pumpHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  pumpTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pumpTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: tokens.colors.textPrimary,
  },
  activeBadge: {
    backgroundColor: tokens.colors.successBg,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: tokens.radii.pill,
  },
  activeBadgeText: {
    color: tokens.colors.successFg,
    fontSize: 9,
    fontWeight: '800',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  statusLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  pumpMeta: {
    gap: 3,
  },
  metaText: {
    fontSize: 11,
    color: tokens.colors.textMuted,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(16, 28, 22, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalCard: {
    backgroundColor: tokens.colors.surface,
    borderRadius: 20,
    padding: 22,
    width: '100%',
    maxWidth: 340,
    borderWidth: 1,
    borderColor: tokens.colors.borderSubtle,
    ...tokens.cardShadow,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: tokens.colors.textPrimary,
  },
  modalMessage: {
    fontSize: 13,
    color: tokens.colors.textSecondary,
    lineHeight: 19,
    marginBottom: 18,
  },
  modalCmdHighlight: {
    fontWeight: '800',
    color: tokens.colors.brandDeep,
  },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  modalCancelBtn: {
    borderRadius: 12,
  },
  modalConfirmBtn: {
    borderRadius: 12,
  },
});

export default ControlsScreen;