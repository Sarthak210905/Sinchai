import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  View,
} from 'react-native';
import { Card, Divider, Text } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { LanguageToggleButton } from '../../components/LanguageToggleButton';
import { useLanguage } from '../../context/LanguageContext';
import { useMqtt } from '../../context/MqttContext';
import {
  SENSOR_NODE_IDS,
  canRefreshSensorNode,
  formatRateLimitCountdown,
  getSensorNodeDisplay,
} from '../../utils/sensorState';
import { tokens } from '../../theme/tokens';

export const SensorsScreen: React.FC = () => {
  const { language, t } = useLanguage();
  const {
    appMode,
    isDemoMode,
    backendReachable,
    farmRole,
    requestStatus,
    isSettling,
    sensorsByNode,
    sensorsLoading,
    sensorReadPendingNode,
    sensorRateLimitUntil,
    sensorNodeError,
    sensorsLoadError,
    loadStoredSensors,
    refreshSensorNode,
  } = useMqtt();

  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Opening/focusing the screen loads stored data via GET only (no auto-polling).
  useFocusEffect(
    useCallback(() => {
      setNowMs(Date.now());
      loadStoredSensors();
    }, [loadStoredSensors])
  );

  const hasActiveCooldown = Object.values(sensorRateLimitUntil).some(
    (until) => typeof until === 'number' && until > nowMs
  );

  // Local UI-only 1s ticker while a 429 countdown is active (zero network calls).
  useEffect(() => {
    if (!hasActiveCooldown) return;
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [hasActiveCooldown]);

  const isDirectMqttMode = appMode === 'DIRECT_MQTT_DEV';

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <LinearGradient colors={[tokens.colors.brandDeep, tokens.colors.brandMid]} style={styles.header}>
        <View style={styles.headerRow}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <Text style={styles.headerTitle}>{t('sensorsScreenTitle')}</Text>
            <Text style={styles.headerSubtitle}>{t('sensorsScreenSubtitle')}</Text>
          </View>
          <LanguageToggleButton variant="glass" />
        </View>
      </LinearGradient>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        <View style={styles.infoBanner}>
          <MaterialCommunityIcons
            name="information-outline"
            size={18}
            color={tokens.colors.brandDeep}
            style={{ marginRight: 10, marginTop: 1 }}
          />
          <View style={{ flex: 1 }}>
            <Text style={styles.infoBannerTitle}>{t('sensorsScreenTitle')}</Text>
            <Text style={styles.infoBannerText}>{t('sensorsReadOnlyNotice')}</Text>
            <Text style={[styles.infoBannerText, { marginTop: 4, fontWeight: '600' }]}>
              {t('sensorNoCalibrationNote')}
            </Text>
          </View>
        </View>

        {sensorsLoading ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color={tokens.colors.brandDeep} />
            <Text style={styles.loadingText}>{t('sensorsLoadingStored')}</Text>
          </View>
        ) : null}

        {sensorsLoadError ? (
          <View style={styles.errorBanner}>
            <MaterialCommunityIcons name="alert-circle-outline" size={18} color="#991B1B" />
            <Text style={styles.errorBannerText}>{sensorsLoadError}</Text>
          </View>
        ) : null}

        <Text style={styles.sectionTitle}>{t('sensorsSectionTitle')}</Text>

        {SENSOR_NODE_IDS.map((nodeId) => {
          const record = sensorsByNode[String(nodeId)];
          const display = getSensorNodeDisplay(nodeId, record, nowMs, language, t);
          const rateUntil = sensorRateLimitUntil[nodeId] || 0;
          const rateLimitRemainingSec =
            rateUntil > nowMs ? Math.ceil((rateUntil - nowMs) / 1000) : 0;

          const availability = canRefreshSensorNode({
            nodeId,
            isDemoMode,
            isDirectMqttMode,
            backendReachable,
            farmRole,
            actuatorRequestStatus: requestStatus,
            sensorReadPendingNode,
            isSettling,
            rateLimitRemainingSec,
          });

          const isThisRefreshing = sensorReadPendingNode === nodeId;
          const nodeErrorMsg = sensorNodeError[nodeId] || null;

          return (
            <Card key={nodeId} style={styles.nodeCard} elevation={0}>
              <Card.Content>
                <View style={styles.nodeCardHeader}>
                  <View style={styles.nodeTitleBox}>
                    <View style={styles.nodeIconBg}>
                      <MaterialCommunityIcons name="sprout" size={20} color={tokens.colors.successFg} />
                    </View>
                    <View>
                      <Text style={styles.nodeName}>
                        {t('sensorNodeLabel')} {nodeId}
                      </Text>
                      <Text style={styles.nodeId}>ID: SENSOR_{nodeId}</Text>
                    </View>
                  </View>

                  <View style={[styles.statusPill, { backgroundColor: display.badgeBg }]}>
                    <Text style={[styles.statusPillText, { color: display.badgeColor }]}>
                      {display.badgeLabel}
                    </Text>
                  </View>
                </View>

                <Divider style={{ marginVertical: 12, backgroundColor: tokens.colors.borderSubtle }} />

                {display.hasPreservedValues ? (
                  <View style={styles.preservedNotice}>
                    <MaterialCommunityIcons name="history" size={15} color="#92400E" />
                    <Text style={styles.preservedNoticeText}>
                      {t('sensorErrorPreservedNote')}
                      {display.age.lastGoodTimeText
                        ? ` (${t('sensorLastGoodAtLabel')}: ${display.age.lastGoodTimeText})`
                        : ''}
                    </Text>
                  </View>
                ) : null}

                {/* Row 1: Temperature & Humidity */}
                <View style={styles.metricsGrid}>
                  <View style={styles.metricBox}>
                    <Text style={styles.metricLabel}>{t('sensorTempLabel')}</Text>
                    <Text
                      style={[
                        styles.metricVal,
                        display.temp.isEmpty && styles.metricValEmpty,
                        display.temp.isError && styles.metricValError,
                      ]}
                    >
                      {display.temp.text}
                    </Text>
                  </View>

                  <View style={styles.metricBox}>
                    <Text style={styles.metricLabel}>{t('sensorHumLabel')}</Text>
                    <Text
                      style={[
                        styles.metricVal,
                        display.hum.isEmpty && styles.metricValEmpty,
                        display.hum.isError && styles.metricValError,
                      ]}
                    >
                      {display.hum.text}
                    </Text>
                  </View>
                </View>

                {/* Row 2: Raw Soil 1, Raw Soil 2, Raw Light */}
                <View style={[styles.metricsGrid, { marginTop: 8 }]}>
                  <View style={styles.metricBox}>
                    <Text style={styles.metricLabel}>{t('sensorSoil1Label')}</Text>
                    <Text
                      style={[
                        styles.metricVal,
                        display.soil.isEmpty && styles.metricValEmpty,
                      ]}
                    >
                      {display.soil.text}
                    </Text>
                  </View>

                  <View style={styles.metricBox}>
                    <Text style={styles.metricLabel}>{t('sensorSoil2Label')}</Text>
                    <Text
                      style={[
                        styles.metricVal,
                        display.soil2.isEmpty && styles.metricValEmpty,
                      ]}
                    >
                      {display.soil2.text}
                    </Text>
                  </View>

                  <View style={styles.metricBox}>
                    <Text style={styles.metricLabel}>{t('sensorLightLabel')}</Text>
                    <Text
                      style={[
                        styles.metricVal,
                        display.light.isEmpty && styles.metricValEmpty,
                      ]}
                    >
                      {display.light.text}
                    </Text>
                  </View>
                </View>

                {/* Age & Timestamp Footer + Manual Refresh Button */}
                <View style={styles.footerRow}>
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={styles.ageLabel}>
                      {t('sensorAgeLabel')}:{' '}
                      <Text style={styles.ageValue}>{display.age.ageText}</Text>
                    </Text>
                    {display.age.lastGoodTimeText ? (
                      <Text style={styles.timestampText}>
                        {t('sensorLastGoodAtLabel')}: {display.age.lastGoodTimeText}
                      </Text>
                    ) : null}
                  </View>

                  <TouchableOpacity
                    activeOpacity={0.8}
                    disabled={!availability.enabled}
                    onPress={() => refreshSensorNode(nodeId)}
                    style={[
                      styles.refreshBtn,
                      !availability.enabled && styles.refreshBtnDisabled,
                    ]}
                  >
                    {isThisRefreshing ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <MaterialCommunityIcons
                        name="refresh"
                        size={16}
                        color={availability.enabled ? '#FFFFFF' : '#94A3B8'}
                      />
                    )}
                    <Text
                      style={[
                        styles.refreshBtnText,
                        !availability.enabled && styles.refreshBtnTextDisabled,
                      ]}
                    >
                      {isThisRefreshing ? t('sensorRefreshing') : t('sensorRefreshBtn')}
                    </Text>
                  </TouchableOpacity>
                </View>

                {rateLimitRemainingSec > 0 ? (
                  <Text style={styles.countdownText}>
                    {formatRateLimitCountdown(rateLimitRemainingSec, t)}
                  </Text>
                ) : !availability.enabled && availability.disabledReasonKey && !isThisRefreshing ? (
                  <Text style={styles.disabledReasonText}>
                    {t(availability.disabledReasonKey)}
                  </Text>
                ) : null}

                {(display.detailText || nodeErrorMsg) ? (
                  <Text style={styles.nodeDetailError}>
                    {nodeErrorMsg || display.detailText}
                  </Text>
                ) : null}
              </Card.Content>
            </Card>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: tokens.colors.canvas,
  },
  header: {
    paddingHorizontal: 18,
    paddingVertical: 16,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 21,
    fontWeight: '800',
    color: tokens.colors.textOnBrand,
    letterSpacing: -0.3,
  },
  headerSubtitle: {
    fontSize: 12,
    color: tokens.colors.textOnBrandMuted,
    marginTop: 2,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  infoBanner: {
    flexDirection: 'row',
    backgroundColor: tokens.colors.surfaceSubtle,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: tokens.colors.borderSubtle,
    marginBottom: 14,
  },
  infoBannerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: tokens.colors.textPrimary,
    marginBottom: 2,
  },
  infoBannerText: {
    fontSize: 11,
    color: tokens.colors.textSecondary,
    lineHeight: 15,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  loadingText: {
    fontSize: 12,
    color: tokens.colors.brandDeep,
    fontWeight: '600',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: tokens.colors.errorBg,
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: tokens.colors.errorBorder,
    marginBottom: 12,
  },
  errorBannerText: {
    flex: 1,
    fontSize: 12,
    color: tokens.colors.errorFg,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: tokens.colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 12,
  },
  nodeCard: {
    backgroundColor: tokens.colors.surface,
    borderRadius: tokens.radii.md,
    borderWidth: 1,
    borderColor: tokens.colors.borderSubtle,
    marginBottom: 14,
    ...tokens.cardShadow,
  },
  nodeCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  nodeTitleBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  nodeIconBg: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: tokens.colors.brandTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nodeName: {
    fontSize: 15,
    fontWeight: '700',
    color: tokens.colors.textPrimary,
  },
  nodeId: {
    fontSize: 11,
    color: tokens.colors.textMuted,
    marginTop: 1,
  },
  statusPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: tokens.radii.pill,
  },
  statusPillText: {
    fontSize: 10,
    fontWeight: '700',
  },
  preservedNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: tokens.colors.warnBg,
    borderColor: tokens.colors.warnBorder,
    borderWidth: 1,
    borderRadius: 10,
    padding: 8,
    marginBottom: 10,
  },
  preservedNoticeText: {
    flex: 1,
    fontSize: 11,
    color: tokens.colors.warnFg,
    lineHeight: 15,
  },
  metricsGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  metricBox: {
    flex: 1,
    backgroundColor: tokens.colors.surfaceSubtle,
    borderRadius: tokens.radii.sm,
    padding: 9,
  },
  metricLabel: {
    fontSize: 10,
    color: tokens.colors.textMuted,
    fontWeight: '600',
  },
  metricVal: {
    fontSize: 13,
    fontWeight: '800',
    color: tokens.colors.textPrimary,
    marginTop: 3,
  },
  metricValEmpty: {
    color: tokens.colors.textMuted,
    fontStyle: 'italic',
    fontSize: 11,
  },
  metricValError: {
    color: tokens.colors.errorFg,
    fontWeight: '700',
    fontSize: 12,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  ageLabel: {
    fontSize: 12,
    color: tokens.colors.textSecondary,
    fontWeight: '600',
  },
  ageValue: {
    color: tokens.colors.textPrimary,
    fontWeight: '700',
  },
  timestampText: {
    fontSize: 11,
    color: tokens.colors.textMuted,
    marginTop: 2,
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: tokens.colors.brandDeep,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: tokens.radii.pill,
  },
  refreshBtnDisabled: {
    backgroundColor: tokens.colors.neutralBg,
  },
  refreshBtnText: {
    color: tokens.colors.textOnBrand,
    fontSize: 12,
    fontWeight: '700',
  },
  refreshBtnTextDisabled: {
    color: tokens.colors.textMuted,
  },
  countdownText: {
    marginTop: 8,
    fontSize: 11,
    fontWeight: '700',
    color: tokens.colors.warnFg,
  },
  disabledReasonText: {
    marginTop: 8,
    fontSize: 11,
    color: tokens.colors.textMuted,
  },
  nodeDetailError: {
    marginTop: 6,
    fontSize: 11,
    color: tokens.colors.errorFg,
  },
});

export default SensorsScreen;
