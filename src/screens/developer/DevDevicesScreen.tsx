import React from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
} from 'react-native';
import { Text, Card, Divider } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { FEATURES } from '../../config/features';

export const DevDevicesScreen: React.FC = () => {
  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {/* Dev Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Device Topology & Firmware Contracts</Text>
        <Text style={styles.headerSubtitle}>
          Farm: {FEATURES.FARM_ID} • Target Device: {FEATURES.DEVICE_ID}
        </Text>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {/* Device 1: Home ESP32 Gateway */}
        <Card style={styles.deviceCard} elevation={2}>
          <Card.Content>
            <View style={styles.cardHeader}>
              <View style={styles.iconBox}>
                <MaterialCommunityIcons name="router-wireless" size={24} color="#38BDF8" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.deviceTitle}>Home ESP32 Gateway</Text>
                <Text style={styles.deviceSubtitle}>Role: MQTT to LoRa Protocol Bridge</Text>
              </View>
              <View style={styles.statusPill}>
                <Text style={styles.statusPillText}>GATEWAY</Text>
              </View>
            </View>

            <Divider style={styles.divider} />

            <View style={styles.specsGrid}>
              <View style={styles.specItem}>
                <Text style={styles.specLabel}>Radio Protocol</Text>
                <Text style={styles.specVal}>433MHz / LoRa</Text>
              </View>
              <View style={styles.specItem}>
                <Text style={styles.specLabel}>Duplicate Cache</Text>
                <Text style={styles.specVal}>RAM-only (latest 64 IDs)</Text>
              </View>
              <View style={styles.specItem}>
                <Text style={styles.specLabel}>In-Flight Gate</Text>
                <Text style={styles.specVal}>1 command at a time</Text>
              </View>
              <View style={styles.specItem}>
                <Text style={styles.specLabel}>Timeout Window</Text>
                <Text style={styles.specVal}>5000 ms</Text>
              </View>
            </View>

            <View style={styles.contractBox}>
              <Text style={styles.contractTitle}>Firmware Limitation Contract:</Text>
              <Text style={styles.contractText}>
                • Main radio protocol does not carry request IDs.{'\n'}
                • Home matches received ACK to its current in-flight pending request.{'\n'}
                • Reconnect replay and offline buffering are strictly disabled in backend.
              </Text>
            </View>
          </Card.Content>
        </Card>

        {/* Device 2: Main ESP32 Field Controller */}
        <Card style={styles.deviceCard} elevation={2}>
          <Card.Content>
            <View style={styles.cardHeader}>
              <View style={[styles.iconBox, { backgroundColor: 'rgba(34, 197, 94, 0.15)' }]}>
                <MaterialCommunityIcons name="chip" size={24} color="#22C55E" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.deviceTitle}>Main ESP32 Field Controller</Text>
                <Text style={styles.deviceSubtitle}>Role: Local Relay Driver & RS485 Master</Text>
              </View>
              <View style={[styles.statusPill, { backgroundColor: 'rgba(34, 197, 94, 0.2)' }]}>
                <Text style={[styles.statusPillText, { color: '#4ADE80' }]}>MAIN CONTROLLER</Text>
              </View>
            </View>

            <Divider style={styles.divider} />

            <View style={styles.specsGrid}>
              <View style={styles.specItem}>
                <Text style={styles.specLabel}>Channels Owned</Text>
                <Text style={styles.specVal}>DO1 to DO8</Text>
              </View>
              <View style={styles.specItem}>
                <Text style={styles.specLabel}>Bus Master</Text>
                <Text style={styles.specVal}>RS485 Half-Duplex</Text>
              </View>
              <View style={styles.specItem}>
                <Text style={styles.specLabel}>Radio Quiet Period</Text>
                <Text style={styles.specVal}>1000 ms between TX</Text>
              </View>
              <View style={styles.specItem}>
                <Text style={styles.specLabel}>Status Payload</Text>
                <Text style={styles.specVal}>DO1–DO8 only (no V9/V10)</Text>
              </View>
            </View>

            <View style={styles.contractBox}>
              <Text style={styles.contractTitle}>STATUS Scope Contract:</Text>
              <Text style={styles.contractText}>
                • Main STATUS contains DO1–DO8 only.{'\n'}
                • Main STATUS must NEVER overwrite V9/V10 state or clear their uncertainty.
              </Text>
            </View>
          </Card.Content>
        </Card>

        {/* Device 3: Extension RS485 Module */}
        <Card style={styles.deviceCard} elevation={2}>
          <Card.Content>
            <View style={styles.cardHeader}>
              <View style={[styles.iconBox, { backgroundColor: 'rgba(168, 85, 247, 0.15)' }]}>
                <MaterialCommunityIcons name="expansion-card" size={24} color="#A855F7" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.deviceTitle}>Extension RS485 Module</Text>
                <Text style={styles.deviceSubtitle}>Role: Remote Field Valves (V9, V10) & Pump (P1)</Text>
              </View>
              <View style={[styles.statusPill, { backgroundColor: 'rgba(168, 85, 247, 0.2)' }]}>
                <Text style={[styles.statusPillText, { color: '#C084FC' }]}>EXTENSION</Text>
              </View>
            </View>

            <Divider style={styles.divider} />

            <View style={styles.specsGrid}>
              <View style={styles.specItem}>
                <Text style={styles.specLabel}>Channels Supported</Text>
                <Text style={styles.specVal}>V9, V10, P1</Text>
              </View>
              <View style={styles.specItem}>
                <Text style={styles.specLabel}>Bus Interface</Text>
                <Text style={styles.specVal}>RS485 Slave Node</Text>
              </View>
              <View style={styles.specItem}>
                <Text style={styles.specLabel}>Expected ACKs</Text>
                <Text style={styles.specVal}>ACK,V9/V10/P1,ON/OFF</Text>
              </View>
              <View style={styles.specItem}>
                <Text style={styles.specLabel}>Error Signals</Text>
                <Text style={styles.specVal}>EXTENSION_NO/BAD_RESPONSE</Text>
              </View>
            </View>

            <View style={styles.contractBox}>
              <Text style={styles.contractTitle}>Controller Error Contract:</Text>
              <Text style={styles.contractText}>
                • Main forwards V9/V10 requests over RS485.{'\n'}
                • If no reply or invalid frame, Main returns controller_error.{'\n'}
                • V9/V10 are initialized as UNKNOWN, never assumed OFF.
              </Text>
            </View>
          </Card.Content>
        </Card>

        {/* Device 4: Solar Sensor Nodes (Future) */}
        <Card style={styles.deviceCard} elevation={2}>
          <Card.Content>
            <View style={styles.cardHeader}>
              <View style={[styles.iconBox, { backgroundColor: 'rgba(234, 179, 8, 0.15)' }]}>
                <MaterialCommunityIcons name="solar-power" size={24} color="#EAB308" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.deviceTitle}>Solar Sensor Nodes (Future)</Text>
                <Text style={styles.deviceSubtitle}>Role: Soil moisture & solar bank telemetry</Text>
              </View>
              <View style={[styles.statusPill, { backgroundColor: 'rgba(234, 179, 8, 0.2)' }]}>
                <Text style={[styles.statusPillText, { color: '#FDE047' }]}>PROPOSED</Text>
              </View>
            </View>

            <Divider style={styles.divider} />

            <Text style={styles.contractText}>
              • Architecture: Shared battery/solar bank grouping.{'\n'}
              • Telemetry packet forwarded separately from actuator bus.{'\n'}
              • Pre-commissioning state: "Not commissioned / No data" (never default to 0%).
            </Text>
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
  headerTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#F8FAFC',
  },
  headerSubtitle: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 2,
  },
  scroll: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 36 },
  deviceCard: {
    backgroundColor: '#1E293B',
    borderRadius: 12,
    marginBottom: 16,
    borderColor: '#334155',
    borderWidth: 1,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconBox: {
    width: 42,
    height: 42,
    borderRadius: 8,
    backgroundColor: 'rgba(56, 189, 248, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  deviceTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  deviceSubtitle: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 1,
  },
  statusPill: {
    backgroundColor: 'rgba(56, 189, 248, 0.2)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  statusPillText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#38BDF8',
  },
  divider: {
    backgroundColor: '#334155',
    marginVertical: 12,
  },
  specsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  specItem: {
    width: '48%',
    backgroundColor: '#0F172A',
    borderRadius: 6,
    padding: 8,
  },
  specLabel: {
    fontSize: 10,
    color: '#64748B',
  },
  specVal: {
    fontSize: 11,
    fontWeight: '700',
    color: '#E2E8F0',
    marginTop: 2,
  },
  contractBox: {
    backgroundColor: '#0F172A',
    borderLeftWidth: 3,
    borderLeftColor: '#38BDF8',
    padding: 8,
    borderRadius: 6,
  },
  contractTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: '#38BDF8',
    marginBottom: 4,
  },
  contractText: {
    fontSize: 11,
    color: '#94A3B8',
    lineHeight: 16,
  },
});

export default DevDevicesScreen;