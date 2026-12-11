import React, { useEffect, useState } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  Dimensions,
  ActivityIndicator,
  TouchableOpacity,
} from 'react-native';
import { Text, Card, Divider } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { LineChart } from 'react-native-chart-kit';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { ref, query, orderByChild, limitToLast, onValue } from 'firebase/database';
import { db } from '../../firebase/config';
import { useLanguage } from '../../context/LanguageContext';
import { useMqtt } from '../../context/MqttContext';
import { LanguageToggleButton } from '../../components/LanguageToggleButton';
import { SensorData } from '../../types';
import { formatTimestamp } from '../../utils/helpers';
import { FEATURES } from '../../config/features';
import { tokens } from '../../theme/tokens';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const CHART_WIDTH = SCREEN_WIDTH - 32;

export const HistoryScreen: React.FC = () => {
  const { t } = useLanguage();
  const { diagnostics, lastCommandOutcome } = useMqtt();

  const [activeTab, setActiveTab] = useState<'commands' | 'sensors'>('commands');
  const [history, setHistory] = useState<SensorData[]>([]);
  const [loading, setLoading] = useState(true);

  // Load sensor telemetry history from RTDB
  useEffect(() => {
    const historyRef = query(
      ref(db, 'sensors/history'),
      orderByChild('timestamp'),
      limitToLast(10)
    );

    const unsub = onValue(historyRef, (snapshot) => {
      const val = snapshot.val();
      if (val) {
        const entries: SensorData[] = Object.values(val) as SensorData[];
        entries.sort((a, b) => a.timestamp - b.timestamp);
        setHistory(entries);
      } else {
        setHistory([]);
      }
      setLoading(false);
    });

    return () => unsub();
  }, []);

  // Filter hardware command outcomes from diagnostics or last outcome
  const commandHistory = diagnostics.filter(
    (d) =>
      d.message.includes('Command') ||
      d.message.includes('ACK') ||
      d.message.includes('STATUS') ||
      d.message.includes('Result')
  );

  const labels =
    history.length > 0
      ? history.map((h) => {
          const d = new Date(h.timestamp);
          return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
        })
      : ['--'];

  const moistureData = history.length > 0 ? history.map((h) => h.soilMoisture) : [0];
  const tempData = history.length > 0 ? history.map((h) => h.temperature) : [0];

  const chartConfig = {
    backgroundColor: '#FFFFFF',
    backgroundGradientFrom: '#FFFFFF',
    backgroundGradientTo: '#FFFFFF',
    decimalPlaces: 1,
    color: (opacity = 1) => `rgba(46, 125, 50, ${opacity})`,
    labelColor: (opacity = 1) => `rgba(97, 97, 97, ${opacity})`,
    style: { borderRadius: 16 },
    propsForDots: {
      r: '4',
      strokeWidth: '2',
      stroke: '#2E7D32',
    },
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {/* Header */}
      <LinearGradient colors={[tokens.colors.brandDeep, tokens.colors.brandMid]} style={styles.header}>
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.headerTitle}>History & Logs</Text>
            <Text style={styles.headerSub}>Farm {FEATURES.DEVICE_ID || FEATURES.FARM_ID} Activities</Text>
          </View>
          <LanguageToggleButton variant="glass" />
        </View>

        {/* Tab switch */}
        <View style={styles.tabContainer}>
          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'commands' && styles.tabBtnActive]}
            onPress={() => setActiveTab('commands')}
            activeOpacity={0.8}
          >
            <MaterialCommunityIcons
              name="history"
              size={18}
              color={activeTab === 'commands' ? tokens.colors.brandDeep : tokens.colors.textOnBrand}
            />
            <Text style={[styles.tabBtnText, activeTab === 'commands' && styles.tabBtnTextActive]}>
              Command Transactions
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabBtn, activeTab === 'sensors' && styles.tabBtnActive]}
            onPress={() => setActiveTab('sensors')}
            activeOpacity={0.8}
          >
            <MaterialCommunityIcons
              name="chart-line"
              size={18}
              color={activeTab === 'sensors' ? tokens.colors.brandDeep : tokens.colors.textOnBrand}
            />
            <Text style={[styles.tabBtnText, activeTab === 'sensors' && styles.tabBtnTextActive]}>
              Sensor Telemetry
            </Text>
          </TouchableOpacity>
        </View>
      </LinearGradient>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {/* ── COMMANDS TAB ── */}
        {activeTab === 'commands' && (
          <View>
            {/* Disclaimer Callout */}
            <View style={styles.auditDisclaimer}>
              <MaterialCommunityIcons name="information" size={20} color="#0369A1" style={{ marginRight: 8 }} />
              <Text style={styles.auditDisclaimerText}>
                Hardware records show confirmed controller transactions and matching ACKs. Physical irrigation duration is not computed from app button taps.
              </Text>
            </View>

            {/* Last Command Result Highlight */}
            {lastCommandOutcome && (
              <Card style={styles.lastOutcomeCard} elevation={2}>
                <Card.Content>
                  <View style={styles.outcomeHeader}>
                    <Text style={styles.outcomeTitle}>Most Recent Transaction</Text>
                    <View
                      style={[
                        styles.outcomeBadge,
                        {
                          backgroundColor:
                            lastCommandOutcome.result === 'acknowledged' ||
                            lastCommandOutcome.result.includes('received')
                              ? '#DCFCE7'
                              : '#FEE2E2',
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.outcomeBadgeText,
                          {
                            color:
                              lastCommandOutcome.result === 'acknowledged' ||
                              lastCommandOutcome.result.includes('received')
                                ? '#166534'
                                : '#991B1B',
                          },
                        ]}
                      >
                        {lastCommandOutcome.result}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.outcomeCommand}>Command: {lastCommandOutcome.command}</Text>
                  <Text style={styles.outcomeDetail}>Evidence: {lastCommandOutcome.detail}</Text>
                  <Text style={styles.outcomeTime}>
                    Timestamp: {formatTimestamp(lastCommandOutcome.timestamp, t)}
                  </Text>
                </Card.Content>
              </Card>
            )}

            {/* Command History List */}
            <Text style={styles.sectionHeading}>Transaction Audit Trail</Text>
            {commandHistory.length === 0 ? (
              <View style={styles.emptyContainer}>
                <MaterialCommunityIcons name="clipboard-text-clock" size={48} color="#94A3B8" />
                <Text style={styles.emptyTitle}>No Recent Hardware Commands</Text>
                <Text style={styles.emptyDesc}>
                  Confirmed valve and actuator requests from authorized farm operators will be recorded here.
                </Text>
              </View>
            ) : (
              commandHistory.map((item, idx) => (
                <Card key={item.id ?? idx} style={styles.auditCard} elevation={1}>
                  <Card.Content style={styles.auditCardContent}>
                    <View style={styles.auditLeft}>
                      <View
                        style={[
                          styles.auditDot,
                          {
                            backgroundColor:
                              item.type === 'error'
                                ? '#EF4444'
                                : item.type === 'warn'
                                ? '#F59E0B'
                                : '#22C55E',
                          },
                        ]}
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.auditMsg}>{item.message}</Text>
                        <Text style={styles.auditTime}>{formatTimestamp(item.timestamp, t)}</Text>
                      </View>
                    </View>
                  </Card.Content>
                </Card>
              ))
            )}
          </View>
        )}

        {/* ── SENSORS TAB ── */}
        {activeTab === 'sensors' && (
          <View>
            {loading ? (
              <ActivityIndicator size="large" color="#2E7D32" style={{ marginTop: 48 }} />
            ) : history.length === 0 ? (
              <View style={styles.emptyContainer}>
                <Text style={styles.emptyEmoji}>📊</Text>
                <Text style={styles.emptyTitle}>{t('noHistory')}</Text>
                <Text style={styles.emptyDesc}>{t('noHistoryDesc')}</Text>
              </View>
            ) : (
              <>
                {/* Moisture Chart */}
                <Card style={styles.chartCard} elevation={3}>
                  <Card.Content>
                    <Text style={styles.chartTitle}>💧 {t('soilMoisture')} (%)</Text>
                    <LineChart
                      data={{
                        labels,
                        datasets: [{ data: moistureData }],
                      }}
                      width={CHART_WIDTH - 32}
                      height={180}
                      chartConfig={{
                        ...chartConfig,
                        color: (opacity = 1) => `rgba(33, 150, 243, ${opacity})`,
                        propsForDots: { r: '4', strokeWidth: '2', stroke: '#1976D2' },
                      }}
                      bezier
                      style={styles.chart}
                    />
                  </Card.Content>
                </Card>

                {/* Temperature Chart */}
                <Card style={styles.chartCard} elevation={3}>
                  <Card.Content>
                    <Text style={styles.chartTitle}>🌡️ {t('temperature')} (°C)</Text>
                    <LineChart
                      data={{
                        labels,
                        datasets: [{ data: tempData }],
                      }}
                      width={CHART_WIDTH - 32}
                      height={180}
                      chartConfig={{
                        ...chartConfig,
                        color: (opacity = 1) => `rgba(239, 108, 0, ${opacity})`,
                        propsForDots: { r: '4', strokeWidth: '2', stroke: '#E65100' },
                      }}
                      bezier
                      style={styles.chart}
                    />
                  </Card.Content>
                </Card>
              </>
            )}
          </View>
        )}
      </ScrollView>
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
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  headerTitle: {
    fontSize: 21,
    fontWeight: '800',
    color: tokens.colors.textOnBrand,
    letterSpacing: -0.3,
  },
  headerSub: {
    fontSize: 12,
    color: tokens.colors.textOnBrandMuted,
    marginTop: 2,
    fontWeight: '600',
  },
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: 14,
    padding: 4,
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: 10,
    gap: 6,
  },
  tabBtnActive: {
    backgroundColor: tokens.colors.surface,
  },
  tabBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: tokens.colors.textOnBrand,
  },
  tabBtnTextActive: {
    color: tokens.colors.brandDeep,
  },
  scroll: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 36 },
  auditDisclaimer: {
    flexDirection: 'row',
    backgroundColor: '#E0F2FE',
    borderLeftWidth: 3,
    borderLeftColor: '#0284C7',
    padding: 10,
    borderRadius: 8,
    marginBottom: 14,
    alignItems: 'center',
  },
  auditDisclaimerText: {
    flex: 1,
    fontSize: 11,
    color: '#075985',
    lineHeight: 15,
  },
  lastOutcomeCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  outcomeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  outcomeTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1E293B',
  },
  outcomeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  outcomeBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  outcomeCommand: {
    fontSize: 13,
    fontWeight: '700',
    color: '#2E7D32',
  },
  outcomeDetail: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  outcomeTime: {
    fontSize: 10,
    color: '#94A3B8',
    marginTop: 4,
  },
  sectionHeading: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 10,
  },
  auditCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    marginBottom: 8,
  },
  auditCardContent: {
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  auditLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  auditDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  auditMsg: {
    fontSize: 12,
    color: '#1E293B',
    fontWeight: '600',
  },
  auditTime: {
    fontSize: 10,
    color: '#94A3B8',
    marginTop: 2,
  },
  chartCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    marginBottom: 16,
  },
  chartTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1E293B',
    marginBottom: 8,
  },
  chart: {
    marginVertical: 4,
    borderRadius: 12,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    paddingHorizontal: 24,
  },
  emptyEmoji: {
    fontSize: 44,
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 6,
    marginTop: 8,
  },
  emptyDesc: {
    fontSize: 12,
    color: '#94A3B8',
    textAlign: 'center',
    lineHeight: 16,
  },
});

export default HistoryScreen;