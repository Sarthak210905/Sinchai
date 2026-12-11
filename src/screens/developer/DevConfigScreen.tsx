import React, { useState } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
} from 'react-native';
import { Text, Card, TextInput, Button, Divider, Snackbar } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useMqtt } from '../../context/MqttContext';
import { FEATURES } from '../../config/features';

export const DevConfigScreen: React.FC = () => {
  const { backendUrl, setBackendUrl, appMode } = useMqtt();
  const [urlInput, setUrlInput] = useState(backendUrl);
  const [snackMessage, setSnackMessage] = useState('');
  const [snackVisible, setSnackVisible] = useState(false);

  const handleSaveUrl = () => {
    if (!urlInput.trim()) {
      setSnackMessage('Backend URL cannot be empty.');
      setSnackVisible(true);
      return;
    }
    setBackendUrl(urlInput.trim());
    setSnackMessage('Backend URL updated successfully.');
    setSnackVisible(true);
  };

  const handleResetDefaultUrl = () => {
    setUrlInput(FEATURES.DEFAULT_BACKEND_URL);
    setBackendUrl(FEATURES.DEFAULT_BACKEND_URL);
    setSnackMessage('Reset to default backend URL.');
    setSnackVisible(true);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {/* Dev Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Development Configuration</Text>
        <Text style={styles.headerSubtitle}>
          Backend routing & restricted protocol settings
        </Text>
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {/* Notice */}
        <View style={styles.warningBox}>
          <MaterialCommunityIcons name="shield-lock-outline" size={20} color="#F59E0B" style={{ marginRight: 8 }} />
          <Text style={styles.warningText}>
            Arbitrary firmware flashing, raw broker credential storage, and service-account key inputs are strictly prohibited for hardware security.
          </Text>
        </View>

        {/* Backend Endpoint Config */}
        <Text style={styles.sectionHeading}>Backend Endpoint Settings</Text>
        <Card style={styles.card} elevation={2}>
          <Card.Content>
            <Text style={styles.cardDesc}>
              Configure the active backend bridge URL for development (e.g. ngrok tunnel or LAN IP):
            </Text>

            <TextInput
              label="Backend Bridge URL"
              value={urlInput}
              onChangeText={setUrlInput}
              mode="outlined"
              autoCapitalize="none"
              autoCorrect={false}
              textColor="#F8FAFC"
              outlineColor="#334155"
              activeOutlineColor="#38BDF8"
              style={styles.input}
            />

            <View style={styles.btnRow}>
              <Button
                mode="outlined"
                onPress={handleResetDefaultUrl}
                textColor="#94A3B8"
                style={styles.resetBtn}
              >
                Reset Default
              </Button>
              <Button
                mode="contained"
                onPress={handleSaveUrl}
                buttonColor="#0284C7"
                style={styles.saveBtn}
              >
                Save Endpoint
              </Button>
            </View>
          </Card.Content>
        </Card>

        {/* Direct MQTT Dev Mode Policy */}
        <Text style={styles.sectionHeading}>Direct MQTT Policy & Restrictions</Text>
        <Card style={styles.card} elevation={2}>
          <Card.Content>
            <View style={styles.policyRow}>
              <MaterialCommunityIcons name="lock-check" size={20} color="#22C55E" style={{ marginRight: 8 }} />
              <Text style={styles.policyTitle}>In-Memory Credentials Only</Text>
            </View>
            <Text style={styles.policyDesc}>
              Direct MQTT broker credentials are never persisted to disk or cloud. They exist strictly in transient RAM and are discarded immediately on logout.
            </Text>

            <Divider style={styles.divider} />

            <View style={styles.policyRow}>
              <MaterialCommunityIcons name="server-network-off" size={20} color="#F59E0B" style={{ marginRight: 8 }} />
              <Text style={styles.policyTitle}>Mutual Exclusion Guarantee</Text>
            </View>
            <Text style={styles.policyDesc}>
              Direct MQTT dev publishing is never active simultaneously alongside backend bridge commands, preventing command collision or race conditions.
            </Text>
          </Card.Content>
        </Card>
      </ScrollView>

      <Snackbar
        visible={snackVisible}
        onDismiss={() => setSnackVisible(false)}
        duration={2500}
        style={{ backgroundColor: '#1E293B' }}
      >
        {snackMessage}
      </Snackbar>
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
  warningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    borderLeftWidth: 3,
    borderLeftColor: '#F59E0B',
    padding: 10,
    borderRadius: 8,
    marginBottom: 16,
  },
  warningText: {
    flex: 1,
    fontSize: 11,
    color: '#FBBF24',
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
  cardDesc: {
    fontSize: 12,
    color: '#94A3B8',
    marginBottom: 12,
  },
  input: {
    backgroundColor: '#0F172A',
    marginBottom: 12,
  },
  btnRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  resetBtn: {
    borderColor: '#475569',
    borderRadius: 8,
  },
  saveBtn: {
    borderRadius: 8,
  },
  policyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  policyTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#F8FAFC',
  },
  policyDesc: {
    fontSize: 11,
    color: '#94A3B8',
    lineHeight: 15,
  },
  divider: {
    backgroundColor: '#334155',
    marginVertical: 12,
  },
});

export default DevConfigScreen;