import React from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
} from 'react-native';
import { Text, Card, Button, Divider, Chip } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useAuth } from '../../context/AuthContext';
import { useMqtt } from '../../context/MqttContext';
import { AppHardwareMode } from '../../types';
import { FEATURES } from '../../config/features';

export const DevOverviewScreen: React.FC = () => {
  const { user, switchEntryMode } = useAuth();
  const {
    appMode,
    setAppMode,
    backendUrl,
    isConnected,
    isConnecting,
    replySubscribed,
    homeStatus,
    isDemoMode,
    isLivePrototypeMode,
  } = useMqtt();

  const handleModeSelect = (mode: AppHardwareMode) => {
    setAppMode(mode);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {/* Dev Header */}
      <View style={styles.header}>
        <View style={styles.headerRow}>
          <View>
            <View style={styles.titleBadgeRow}>
              <Text style={styles.headerTitle}>Developer Console</Text>
              <View style={styles.devPill}>
                <Text style={styles.devPillText}>DEV MODE</Text>
              </View>
            </View>
            <Text style={styles.headerSubtitle}>
              Signed in as {user?.email} • Claim: developer=true
            </Text>
          </View>

          <Button
            mode="outlined"
            onPress={() => switchEntryMode('farmer')}
            textColor="#FFFFFF"
            style={styles.switchFarmerBtn}
            icon="account-switch"
            compact
          >
            Farmer View
          </Button>
        </View>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {/* Safety Notice */}
        <View style={styles.noticeBanner}>
          <MaterialCommunityIcons name="information" size={20} color="#38BDF8" style={{ marginRight: 8 }} />
          <Text style={styles.noticeBannerText}>
            Viewing developer console pages never triggers hardware commands. Farm commands strictly require explicit farm permissions on backend.
          </Text>
        </View>

        {/* DEMO Mode Simulation Banner */}
        {isDemoMode && (
          <View style={styles.demoWarningBanner}>
            <MaterialCommunityIcons name="test-tube" size={22} color="#D97706" style={{ marginRight: 8 }} />
            <View style={{ flex: 1 }}>
              <Text style={styles.demoWarningTitle}>Active Mode: SIMULATION / DEMO</Text>
              <Text style={styles.demoWarningText}>
                All telemetry and ACK responses are simulated locally in memory. Zero network or MQTT packets are emitted.
              </Text>
            </View>
          </View>
        )}

        {/* Operational Hardware Mode Selector */}
        <Text style={styles.sectionHeading}>Hardware Operational Mode</Text>
        <Card style={styles.card} elevation={2}>
          <Card.Content>
            <Text style={styles.cardSubText}>
              Select the active communication pipeline for testing and verification:
            </Text>

            {/* Mode 1: DEMO */}
            <TouchableOpacity
              style={[
                styles.modeOption,
                appMode === 'DEMO' && styles.modeOptionActive,
              ]}
              onPress={() => handleModeSelect('DEMO')}
              activeOpacity={0.8}
            >
              <View style={styles.modeOptionRadio}>
                <View style={appMode === 'DEMO' ? styles.radioSelected : styles.radioUnselected} />
              </View>
              <View style={styles.modeOptionInfo}>
                <View style={styles.modeTitleRow}>
                  <Text style={styles.modeTitle}>DEMO (Simulated)</Text>
                  <Chip style={styles.modeChip} textStyle={{ fontSize: 9 }}>Safe Preview</Chip>
                </View>
                <Text style={styles.modeDesc}>
                  Pure client-side state machine. Zero real hardware interaction.
                </Text>
              </View>
            </TouchableOpacity>

            {/* Mode 2: BACKEND_READ_ONLY */}
            <TouchableOpacity
              style={[
                styles.modeOption,
                appMode === 'BACKEND_READ_ONLY' && styles.modeOptionActive,
              ]}
              onPress={() => handleModeSelect('BACKEND_READ_ONLY')}
              activeOpacity={0.8}
            >
              <View style={styles.modeOptionRadio}>
                <View style={appMode === 'BACKEND_READ_ONLY' ? styles.radioSelected : styles.radioUnselected} />
              </View>
              <View style={styles.modeOptionInfo}>
                <View style={styles.modeTitleRow}>
                  <Text style={styles.modeTitle}>Stage A: Backend Read-Only</Text>
                  <Chip style={styles.modeChip} textStyle={{ fontSize: 9 }}>Passive Observer</Chip>
                </View>
                <Text style={styles.modeDesc}>
                  Listens to Firebase RTDB & backend health. Command actuation is blocked.
                </Text>
              </View>
            </TouchableOpacity>

            {/* Mode 3: BACKEND_LIVE_PROTOTYPE */}
            <TouchableOpacity
              style={[
                styles.modeOption,
                appMode === 'BACKEND_LIVE_PROTOTYPE' && styles.modeOptionActive,
              ]}
              onPress={() => handleModeSelect('BACKEND_LIVE_PROTOTYPE')}
              activeOpacity={0.8}
            >
              <View style={styles.modeOptionRadio}>
                <View style={appMode === 'BACKEND_LIVE_PROTOTYPE' ? styles.radioSelected : styles.radioUnselected} />
              </View>
              <View style={styles.modeOptionInfo}>
                <View style={styles.modeTitleRow}>
                  <Text style={styles.modeTitle}>Stage B: Backend Live Prototype</Text>
                  <Chip style={[styles.modeChip, { backgroundColor: '#DCFCE7' }]} textStyle={{ fontSize: 9, color: '#166534' }}>
                    Active Control
                  </Chip>
                </View>
                <Text style={styles.modeDesc}>
                  Enables DO1–DO8, V9/V10 & P1 actuation via Phone → Backend → MQTT → Home → Main.
                </Text>
              </View>
            </TouchableOpacity>

            {/* Mode 4: DIRECT_MQTT_DEV */}
            <TouchableOpacity
              style={[
                styles.modeOption,
                appMode === 'DIRECT_MQTT_DEV' && styles.modeOptionActive,
              ]}
              onPress={() => handleModeSelect('DIRECT_MQTT_DEV')}
              activeOpacity={0.8}
            >
              <View style={styles.modeOptionRadio}>
                <View style={appMode === 'DIRECT_MQTT_DEV' ? styles.radioSelected : styles.radioUnselected} />
              </View>
              <View style={styles.modeOptionInfo}>
                <View style={styles.modeTitleRow}>
                  <Text style={styles.modeTitle}>DIRECT_MQTT_DEV (Direct WebSocket)</Text>
                  <Chip style={[styles.modeChip, { backgroundColor: '#FEE2E2' }]} textStyle={{ fontSize: 9, color: '#991B1B' }}>
                    Restricted Dev
                  </Chip>
                </View>
                <Text style={styles.modeDesc}>
                  Direct client MQTT broker connection. strictly isolated to authorized developers and dev builds.
                </Text>
              </View>
            </TouchableOpacity>
          </Card.Content>
        </Card>

        {/* Live Connectivity & Pipeline State */}
        <Text style={styles.sectionHeading}>Active Pipeline Diagnostics</Text>
        <Card style={styles.card} elevation={2}>
          <Card.Content>
            <View style={styles.diagRow}>
              <Text style={styles.diagLabel}>Backend Bridge URL:</Text>
              <Text style={styles.diagValue} numberOfLines={1}>{backendUrl}</Text>
            </View>
            <Divider style={styles.diagDivider} />

            <View style={styles.diagRow}>
              <Text style={styles.diagLabel}>Bridge Connection:</Text>
              <View style={styles.statusWithDot}>
                <View
                  style={[
                    styles.miniDot,
                    { backgroundColor: isConnected ? '#22C55E' : isConnecting ? '#F59E0B' : '#EF4444' },
                  ]}
                />
                <Text style={styles.diagValue}>
                  {isConnected ? 'ONLINE / CONNECTED' : isConnecting ? 'CONNECTING…' : 'DISCONNECTED'}
                </Text>
              </View>
            </View>
            <Divider style={styles.diagDivider} />

            <View style={styles.diagRow}>
              <Text style={styles.diagLabel}>Home Gateway LWT:</Text>
              <Text style={[styles.diagValue, { fontWeight: '700' }]}>
                {homeStatus.toUpperCase()}
              </Text>
            </View>
            <Divider style={styles.diagDivider} />

            <View style={styles.diagRow}>
              <Text style={styles.diagLabel}>Reply Channel Subscribed:</Text>
              <Text style={styles.diagValue}>{replySubscribed ? 'YES (Active)' : 'NO'}</Text>
            </View>
            <Divider style={styles.diagDivider} />

            <View style={styles.diagRow}>
              <Text style={styles.diagLabel}>Farm Scope Enforcement:</Text>
              <Text style={[styles.diagValue, { color: '#22C55E' }]}>ACTIVE (farm-scoped rules)</Text>
            </View>
          </Card.Content>
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0B0F19' },
  header: {
    backgroundColor: '#1E293B',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  titleBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#F8FAFC',
  },
  devPill: {
    backgroundColor: '#3B82F6',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  devPillText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
  headerSubtitle: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 2,
  },
  switchFarmerBtn: {
    borderColor: '#475569',
    borderRadius: 8,
  },
  scroll: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 36 },
  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(14, 165, 233, 0.1)',
    borderLeftWidth: 3,
    borderLeftColor: '#0EA5E9',
    padding: 10,
    borderRadius: 8,
    marginBottom: 14,
  },
  noticeBannerText: {
    flex: 1,
    fontSize: 11,
    color: '#38BDF8',
    lineHeight: 15,
  },
  demoWarningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    borderLeftWidth: 3,
    borderLeftColor: '#F59E0B',
    padding: 12,
    borderRadius: 8,
    marginBottom: 16,
  },
  demoWarningTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FBBF24',
  },
  demoWarningText: {
    fontSize: 11,
    color: '#FDE68A',
    marginTop: 2,
    lineHeight: 15,
  },
  sectionHeading: {
    fontSize: 12,
    fontWeight: '700',
    color: '#94A3B8',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
    marginTop: 6,
  },
  card: {
    backgroundColor: '#1E293B',
    borderRadius: 12,
    marginBottom: 16,
    borderColor: '#334155',
    borderWidth: 1,
  },
  cardSubText: {
    fontSize: 12,
    color: '#94A3B8',
    marginBottom: 12,
  },
  modeOption: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#334155',
    backgroundColor: '#0F172A',
    marginBottom: 10,
  },
  modeOptionActive: {
    borderColor: '#38BDF8',
    backgroundColor: 'rgba(56, 189, 248, 0.08)',
  },
  modeOptionRadio: {
    marginRight: 10,
    marginTop: 3,
  },
  radioSelected: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#38BDF8',
  },
  radioUnselected: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: '#64748B',
  },
  modeOptionInfo: {
    flex: 1,
  },
  modeTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  modeTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  modeChip: {
    backgroundColor: '#334155',
    height: 20,
  },
  modeDesc: {
    fontSize: 11,
    color: '#94A3B8',
    lineHeight: 15,
  },
  diagRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
  diagLabel: {
    fontSize: 12,
    color: '#94A3B8',
  },
  diagValue: {
    fontSize: 12,
    fontWeight: '600',
    color: '#F8FAFC',
  },
  diagDivider: {
    backgroundColor: '#334155',
    marginVertical: 4,
  },
  statusWithDot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  miniDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
});

export default DevOverviewScreen;