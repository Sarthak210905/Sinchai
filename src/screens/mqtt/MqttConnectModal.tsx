import React, { useState } from 'react';
import {
  Modal,
  View,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Text, TextInput, Button, Card, Divider } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useMqtt } from '../../context/MqttContext';
import { useLanguage } from '../../context/LanguageContext';
import { AppHardwareMode } from '../../types';

interface MqttConnectModalProps {
  visible: boolean;
  onDismiss: () => void;
}

export const MqttConnectModal: React.FC<MqttConnectModalProps> = ({ visible, onDismiss }) => {
  const { t } = useLanguage();
  const {
    appMode,
    setAppMode,
    backendUrl,
    setBackendUrl,
    isConnected,
    isConnecting,
    connect,
    disconnect,
  } = useMqtt();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [tempBackendUrl, setTempBackendUrl] = useState(backendUrl);

  const handleConnectDirectMqtt = () => {
    if (!username.trim() || !password.trim()) {
      setErrorMessage(t('requiredFields'));
      return;
    }
    setErrorMessage('');
    connect(username.trim(), password);
    onDismiss();
  };

  const handleDisconnectDirectMqtt = () => {
    disconnect();
    setUsername('');
    setPassword('');
    onDismiss();
  };

  const handleSaveBackendUrl = () => {
    if (tempBackendUrl.trim()) {
      setBackendUrl(tempBackendUrl.trim());
    }
  };

  const handleSelectMode = (mode: AppHardwareMode) => {
    if (appMode === 'DIRECT_MQTT_DEV' && isConnected && mode !== 'DIRECT_MQTT_DEV') {
      disconnect();
    }
    setAppMode(mode);
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={true}
      onRequestClose={onDismiss}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.overlay}
      >
        <View style={styles.modalContainer}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerTitleRow}>
              <MaterialCommunityIcons name="cog" size={24} color="#2E7D32" />
              <Text style={styles.title}>Hardware & Bridge Settings</Text>
            </View>
            <TouchableOpacity onPress={onDismiss} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <MaterialCommunityIcons name="close" size={24} color="#616161" />
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
            {/* ── Mode Selection Section ── */}
            <Text style={styles.sectionTitle}>Select Hardware Operation Mode</Text>
            <Text style={styles.sectionSubtitle}>
              Choose the operating architecture for this app instance:
            </Text>

            {/* Mode A: DEMO */}
            <TouchableOpacity
              onPress={() => handleSelectMode('DEMO')}
              style={[styles.modeCard, appMode === 'DEMO' && styles.modeCardActive]}
            >
              <View style={styles.modeCardHeader}>
                <MaterialCommunityIcons
                  name="play-box-outline"
                  size={22}
                  color={appMode === 'DEMO' ? '#2E7D32' : '#757575'}
                />
                <Text style={[styles.modeCardTitle, appMode === 'DEMO' && styles.modeCardTitleActive]}>
                  DEMO Mode (Default Deliverable)
                </Text>
              </View>
              <Text style={styles.modeCardDesc}>
                Simulated data and responses. Zero live network or MQTT publishing. Safe for review and demonstrations.
              </Text>
            </TouchableOpacity>

            {/* Mode B: BACKEND READ-ONLY */}
            <TouchableOpacity
              onPress={() => handleSelectMode('BACKEND_READ_ONLY')}
              style={[styles.modeCard, appMode === 'BACKEND_READ_ONLY' && styles.modeCardActive]}
            >
              <View style={styles.modeCardHeader}>
                <MaterialCommunityIcons
                  name="eye-outline"
                  size={22}
                  color={appMode === 'BACKEND_READ_ONLY' ? '#2E7D32' : '#757575'}
                />
                <Text style={[styles.modeCardTitle, appMode === 'BACKEND_READ_ONLY' && styles.modeCardTitleActive]}>
                  Backend Read-Only (Stage A)
                </Text>
              </View>
              <Text style={styles.modeCardDesc}>
                Mirrors real hardware state from Firebase RTDB. All command publishing (including STATUS) is disabled.
              </Text>
            </TouchableOpacity>

            {/* Mode C: BACKEND LIVE PROTOTYPE */}
            <TouchableOpacity
              onPress={() => handleSelectMode('BACKEND_LIVE_PROTOTYPE')}
              style={[styles.modeCard, appMode === 'BACKEND_LIVE_PROTOTYPE' && styles.modeCardActive]}
            >
              <View style={styles.modeCardHeader}>
                <MaterialCommunityIcons
                  name="rocket-launch-outline"
                  size={22}
                  color={appMode === 'BACKEND_LIVE_PROTOTYPE' ? '#2E7D32' : '#757575'}
                />
                <Text style={[styles.modeCardTitle, appMode === 'BACKEND_LIVE_PROTOTYPE' && styles.modeCardTitleActive]}>
                  Backend Live Prototype (Stage B)
                </Text>
              </View>
              <Text style={styles.modeCardDesc}>
                Authenticated HTTPS command submission. Enables STATUS, DO1_ON, and DO1_OFF only. Requires backend Stage B flag.
              </Text>
            </TouchableOpacity>

            {/* Mode D: DIRECT_MQTT_DEV */}
            <TouchableOpacity
              onPress={() => handleSelectMode('DIRECT_MQTT_DEV')}
              style={[styles.modeCard, appMode === 'DIRECT_MQTT_DEV' && styles.modeCardActive]}
            >
              <View style={styles.modeCardHeader}>
                <MaterialCommunityIcons
                  name="developer-board"
                  size={22}
                  color={appMode === 'DIRECT_MQTT_DEV' ? '#2E7D32' : '#757575'}
                />
                <Text style={[styles.modeCardTitle, appMode === 'DIRECT_MQTT_DEV' && styles.modeCardTitleActive]}>
                  Direct MQTT (Development Only)
                </Text>
              </View>
              <Text style={styles.modeCardDesc}>
                Connects directly to EMQX broker via WebSocket TLS. Requires manual broker credentials.
              </Text>
            </TouchableOpacity>

            <Divider style={{ marginVertical: 16 }} />

            {/* ── Mode Specific Configuration ── */}
            {appMode === 'BACKEND_READ_ONLY' || appMode === 'BACKEND_LIVE_PROTOTYPE' ? (
              <View>
                <Text style={styles.sectionTitle}>Backend Bridge Server URL</Text>
                <Text style={styles.sectionSubtitle}>
                  For physical phones on the same Wi-Fi, use your computer's LAN IP (e.g. http://192.168.1.50:3001) instead of localhost.
                </Text>
                <TextInput
                  mode="outlined"
                  value={tempBackendUrl}
                  onChangeText={setTempBackendUrl}
                  onBlur={handleSaveBackendUrl}
                  placeholder="http://localhost:3001"
                  outlineColor="#E0E0E0"
                  activeOutlineColor="#2E7D32"
                  style={styles.input}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <Button
                  mode="outlined"
                  onPress={handleSaveBackendUrl}
                  textColor="#2E7D32"
                  style={{ marginTop: 8 }}
                >
                  Save Backend URL
                </Button>
              </View>
            ) : appMode === 'DIRECT_MQTT_DEV' ? (
              <View>
                <Text style={styles.sectionTitle}>Direct MQTT Broker Credentials</Text>
                <Text style={styles.sectionSubtitle}>
                  Credentials remain strictly in memory and are wiped when the app closes or logs out.
                </Text>

                {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}

                <TextInput
                  label="Username"
                  value={username}
                  onChangeText={(val) => {
                    setUsername(val);
                    setErrorMessage('');
                  }}
                  mode="outlined"
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="Enter MQTT username"
                  outlineColor="#E0E0E0"
                  activeOutlineColor="#2E7D32"
                  style={styles.input}
                />

                <TextInput
                  label="Password"
                  value={password}
                  onChangeText={(val) => {
                    setPassword(val);
                    setErrorMessage('');
                  }}
                  mode="outlined"
                  secureTextEntry={!showPassword}
                  right={
                    <TextInput.Icon
                      icon={showPassword ? 'eye-off' : 'eye'}
                      onPress={() => setShowPassword(!showPassword)}
                    />
                  }
                  outlineColor="#E0E0E0"
                  activeOutlineColor="#2E7D32"
                  style={styles.input}
                />

                {isConnected ? (
                  <Button
                    mode="contained"
                    buttonColor="#C62828"
                    onPress={handleDisconnectDirectMqtt}
                    style={styles.btn}
                  >
                    Disconnect Broker
                  </Button>
                ) : (
                  <Button
                    mode="contained"
                    buttonColor="#2E7D32"
                    loading={isConnecting}
                    disabled={isConnecting}
                    onPress={handleConnectDirectMqtt}
                    style={styles.btn}
                  >
                    Connect Broker
                  </Button>
                )}
              </View>
            ) : (
              <Card style={{ backgroundColor: '#EDE7F6', padding: 12, borderRadius: 8 }}>
                <Text style={{ color: '#4A148C', fontWeight: 'bold' }}>DEMO Mode Active</Text>
                <Text style={{ color: '#6A1B9A', fontSize: 13, marginTop: 4 }}>
                  No credentials or server URLs are needed. You can safely preview all valve interactions, status refreshes, and uncertain states without hardware or network dependencies.
                </Text>
              </Card>
            )}

            <Button mode="text" onPress={onDismiss} textColor="#757575" style={{ marginTop: 20 }}>
              Close Settings
            </Button>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-end',
  },
  modalContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    maxHeight: '90%',
    paddingBottom: 20,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#EEEEEE',
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#212121',
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 24,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: 'bold',
    color: '#212121',
    marginBottom: 4,
  },
  sectionSubtitle: {
    fontSize: 13,
    color: '#757575',
    marginBottom: 12,
    lineHeight: 18,
  },
  modeCard: {
    borderWidth: 1,
    borderColor: '#E0E0E0',
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
    backgroundColor: '#FAFAFA',
  },
  modeCardActive: {
    borderColor: '#2E7D32',
    backgroundColor: '#E8F5E9',
  },
  modeCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  modeCardTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#424242',
  },
  modeCardTitleActive: {
    color: '#1B5E20',
  },
  modeCardDesc: {
    fontSize: 12,
    color: '#616161',
    lineHeight: 16,
  },
  input: {
    marginBottom: 10,
    backgroundColor: '#FFFFFF',
  },
  btn: {
    marginTop: 12,
  },
  errorText: {
    color: '#C62828',
    fontSize: 12,
    marginBottom: 8,
  },
});
