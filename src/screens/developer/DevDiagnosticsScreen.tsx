import React, { useState } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
} from 'react-native';
import { Text, Card, Button, Divider } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useMqtt } from '../../context/MqttContext';
import { DiagnosticLogEntry } from '../../types';
import { formatTimestamp } from '../../utils/helpers';
import { useLanguage } from '../../context/LanguageContext';

export const DevDiagnosticsScreen: React.FC = () => {
  const { t } = useLanguage();
  const { diagnostics, clearDiagnostics } = useMqtt();
  const [filter, setFilter] = useState<'ALL' | 'TX' | 'RX' | 'WARN' | 'ERROR'>('ALL');

  // Redact any tokens or credentials that might appear in raw strings
  const sanitizeMessage = (msg: string): string => {
    return msg
      .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED_TOKEN]')
      .replace(/password\s*[:=]\s*["']?[^"',\s]+["']?/gi, 'password:[REDACTED_PWD]')
      .replace(/key\s*[:=]\s*["']?[A-Za-z0-9\-_]{20,}["']?/gi, 'key:[REDACTED_KEY]');
  };

  const filteredDiagnostics = diagnostics.filter((entry) => {
    if (filter === 'ALL') return true;
    if (filter === 'TX') return entry.message.includes('TX') || entry.message.includes('Sent') || entry.message.includes('Publish');
    if (filter === 'RX') return entry.message.includes('RX') || entry.message.includes('ACK') || entry.message.includes('STATUS');
    if (filter === 'WARN') return entry.type === 'warn';
    if (filter === 'ERROR') return entry.type === 'error' || entry.message.includes('ERROR');
    return true;
  });

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {/* Dev Header */}
      <View style={styles.header}>
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.headerTitle}>Parsed Hardware Diagnostics</Text>
            <Text style={styles.headerSubtitle}>
              Secrets redacted • Live RTDB / WebSocket log stream
            </Text>
          </View>
          <Button
            mode="outlined"
            onPress={clearDiagnostics}
            textColor="#EF4444"
            style={styles.clearBtn}
            icon="trash-can-outline"
            compact
          >
            Clear
          </Button>
        </View>

        {/* Filter bar */}
        <View style={styles.filterBar}>
          {(['ALL', 'TX', 'RX', 'WARN', 'ERROR'] as const).map((tab) => (
            <TouchableOpacity
              key={tab}
              style={[
                styles.filterTab,
                filter === tab && styles.filterTabActive,
              ]}
              onPress={() => setFilter(tab)}
              activeOpacity={0.8}
            >
              <Text
                style={[
                  styles.filterTabText,
                  filter === tab && styles.filterTabTextActive,
                ]}
              >
                {tab}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {filteredDiagnostics.length === 0 ? (
          <View style={styles.emptyContainer}>
            <MaterialCommunityIcons name="code-tags-check" size={48} color="#64748B" />
            <Text style={styles.emptyTitle}>No Matching Log Entries</Text>
            <Text style={styles.emptyDesc}>
              Diagnostics emitted during command dispatch, state refresh, and radio ACK matching will appear here.
            </Text>
          </View>
        ) : (
          filteredDiagnostics.map((item, idx) => {
            const isError = item.type === 'error' || item.message.includes('ERROR');
            const isWarn = item.type === 'warn';
            const isSuccess = item.message.includes('ACK');

            const dotColor = isError ? '#EF4444' : isWarn ? '#F59E0B' : isSuccess ? '#22C55E' : '#38BDF8';

            return (
              <Card key={item.id ?? idx} style={styles.logCard} elevation={1}>
                <Card.Content style={styles.logCardContent}>
                  <View style={styles.logHeader}>
                    <View style={[styles.logDot, { backgroundColor: dotColor }]} />
                    <Text style={styles.logTypeTag}>{item.type?.toUpperCase() ?? 'LOG'}</Text>
                    <Text style={styles.logTimestamp}>{formatTimestamp(item.timestamp, t)}</Text>
                  </View>
                  <Text style={styles.logMessage}>{sanitizeMessage(item.message)}</Text>
                </Card.Content>
              </Card>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0B0F19' },
  header: {
    backgroundColor: '#1E293B',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#334155',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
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
  clearBtn: {
    borderColor: '#EF4444',
    borderRadius: 8,
  },
  filterBar: {
    flexDirection: 'row',
    backgroundColor: '#0F172A',
    borderRadius: 8,
    padding: 3,
    gap: 4,
  },
  filterTab: {
    flex: 1,
    paddingVertical: 6,
    alignItems: 'center',
    borderRadius: 6,
  },
  filterTabActive: {
    backgroundColor: '#334155',
  },
  filterTabText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#94A3B8',
  },
  filterTabTextActive: {
    color: '#38BDF8',
  },
  scroll: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 36 },
  logCard: {
    backgroundColor: '#1E293B',
    borderRadius: 8,
    marginBottom: 8,
    borderColor: '#334155',
    borderWidth: 1,
  },
  logCardContent: {
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  logHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  logDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  logTypeTag: {
    fontSize: 9,
    fontWeight: '800',
    color: '#94A3B8',
  },
  logTimestamp: {
    fontSize: 10,
    color: '#64748B',
    marginLeft: 'auto',
  },
  logMessage: {
    fontSize: 11,
    color: '#E2E8F0',
    fontFamily: 'monospace',
    lineHeight: 16,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
    paddingHorizontal: 24,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#CBD5E1',
    marginTop: 12,
  },
  emptyDesc: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 4,
    lineHeight: 16,
  },
});

export default DevDiagnosticsScreen;