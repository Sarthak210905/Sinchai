import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  Animated,
} from 'react-native';
import { Text, Card, Divider } from 'react-native-paper';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { useMqtt } from '../../context/MqttContext';
import { LanguageToggleButton } from '../../components/LanguageToggleButton';
import { WeatherCard } from '../../components/WeatherCard';
import { fetchFarmWeather, WeatherData } from '../../services/weatherService';
import { formatTimestamp } from '../../utils/helpers';
import { normalizeClientPumpItem } from '../../utils/pumpState';
import { FEATURES } from '../../config/features';
import { tokens } from '../../theme/tokens';

export const HomeScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { user, userProfile } = useAuth();
  const { t } = useLanguage();
  const {
    isConnected,
    isConnecting,
    homeStatus,
    outputs,
    extensions,
    isStale,
    lastValidReplyTime,
    readStatus,
    backendUrl,
    isDemoMode,
  } = useMqtt();

  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const fadeAnim = useRef(new Animated.Value(0)).current;

  const loadWeather = async () => {
    try {
      setWeatherLoading(true);
      const data = await fetchFarmWeather();
      setWeather(data);
    } catch {
      // ignore
    } finally {
      setWeatherLoading(false);
    }
  };

  useEffect(() => {
    loadWeather();
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 500,
      useNativeDriver: true,
    }).start();
  }, []);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    loadWeather();
    if (!isDemoMode && isConnected) {
      readStatus();
    }
    setTimeout(() => setRefreshing(false), 1200);
  }, [isDemoMode, isConnected, readStatus]);

  const displayName = user?.displayName ?? userProfile?.displayName ?? 'Farmer';
  const farmName = userProfile?.farmName ?? `Farm ${FEATURES.FARM_ID}`;

  // Count active valves (P1 is a pump starter, counted separately)
  const activeMainCount = Object.values(outputs).filter((o) => o.state === 'ON').length;
  const activeExtValveCount =
    (extensions.V9?.state === 'ON' ? 1 : 0) + (extensions.V10?.state === 'ON' ? 1 : 0);
  const totalActiveValves = activeMainCount + activeExtValveCount;
  const p1Normalized = normalizeClientPumpItem(extensions.P1);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {/* Header */}
      <LinearGradient
        colors={[tokens.colors.brandDeep, tokens.colors.brandMid]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.header}
      >
        <View style={styles.headerLeft}>
          <Text style={styles.greeting}>{t('greeting')}, {displayName}</Text>
          <Text style={styles.farmLabel}>{farmName} · {FEATURES.DEVICE_ID}</Text>
        </View>
        <View style={styles.headerRight}>
          <LanguageToggleButton variant="glass" />
        </View>
      </LinearGradient>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[tokens.colors.brandDeep]}
            tintColor={tokens.colors.brandDeep}
          />
        }
      >
        <Animated.View style={{ opacity: fadeAnim }}>
          {/* Weather Card */}
          <WeatherCard weather={weather} loading={weatherLoading} />

          {/* System Freshness & Health Card */}
          <Card style={styles.healthCard} elevation={0}>
            <Card.Content>
              <View style={styles.cardHeaderRow}>
                <View style={styles.cardTitleWithIcon}>
                  <MaterialCommunityIcons name="shield-check" size={19} color={tokens.colors.brandDeep} />
                  <Text style={styles.cardTitle}>System Health & Freshness</Text>
                </View>
                {isStale && (
                  <View style={styles.staleBadge}>
                    <Text style={styles.staleText}>STALE DATA</Text>
                  </View>
                )}
              </View>

              <Divider style={styles.divider} />

              {/* 3 Node Health Indicators: Home, Main, Backend */}
              <View style={styles.healthGrid}>
                {/* 1. Home Gateway */}
                <View style={styles.healthBox}>
                  <View style={styles.healthHeader}>
                    <View
                      style={[
                        styles.healthDot,
                        {
                          backgroundColor:
                            homeStatus === 'online' ? '#22C55E' : homeStatus === 'offline' ? '#EF4444' : '#F59E0B',
                        },
                      ]}
                    />
                    <Text style={styles.healthNodeName}>Home Gateway</Text>
                  </View>
                  <Text style={styles.healthStatusVal}>
                    {homeStatus === 'online' ? 'Online' : homeStatus === 'offline' ? 'Offline' : 'Checking…'}
                  </Text>
                  <Text style={styles.healthSubVal}>ESP32 LoRa / WiFi</Text>
                </View>

                {/* 2. Main Controller */}
                <View style={styles.healthBox}>
                  <View style={styles.healthHeader}>
                    <View
                      style={[
                        styles.healthDot,
                        {
                          backgroundColor:
                            lastValidReplyTime && Date.now() - lastValidReplyTime < 60000
                              ? '#22C55E'
                              : lastValidReplyTime
                              ? '#F59E0B'
                              : '#94A3B8',
                        },
                      ]}
                    />
                    <Text style={styles.healthNodeName}>Main Controller</Text>
                  </View>
                  <Text style={styles.healthStatusVal}>
                    {lastValidReplyTime ? formatTimestamp(lastValidReplyTime, t) : 'Awaiting sync'}
                  </Text>
                  <Text style={styles.healthSubVal}>DO1–DO8 & RS485</Text>
                </View>

                {/* 3. Backend Bridge */}
                <View style={styles.healthBox}>
                  <View style={styles.healthHeader}>
                    <View
                      style={[
                        styles.healthDot,
                        {
                          backgroundColor: isConnected ? '#22C55E' : isConnecting ? '#F59E0B' : '#EF4444',
                        },
                      ]}
                    />
                    <Text style={styles.healthNodeName}>Cloud Bridge</Text>
                  </View>
                  <Text style={styles.healthStatusVal}>
                    {isConnected ? 'Connected' : isConnecting ? 'Connecting' : 'Disconnected'}
                  </Text>
                  <Text style={styles.healthSubVal}>
                    {isDemoMode ? 'Simulated' : 'Secure API'}
                  </Text>
                </View>
              </View>
            </Card.Content>
          </Card>

          {/* Quick-Nav Action Cards */}
          <Text style={styles.sectionHeading}>Farm Equipment & Quick Access</Text>

          {/* Quick Nav: Valves */}
          <TouchableOpacity
            style={styles.navCardTouch}
            onPress={() => navigation.navigate('Controls', { screen: 'Valves' })}
            activeOpacity={0.8}
          >
            <Card style={styles.navCard} elevation={0}>
              <Card.Content style={styles.navCardContent}>
                <View style={[styles.navIconBox, { backgroundColor: tokens.colors.brandTint }]}>
                  <MaterialCommunityIcons name="valve" size={25} color={tokens.colors.successFg} />
                </View>
                <View style={styles.navTextBox}>
                  <Text style={styles.navCardTitle}>Irrigation Valves</Text>
                  <Text style={styles.navCardDesc}>
                    DO1–DO8 Main Relays + V9/V10 Extension Modules
                  </Text>
                  <View style={styles.pillRow}>
                    <View
                      style={[
                        styles.countPill,
                        { backgroundColor: totalActiveValves > 0 ? tokens.colors.successBg : tokens.colors.neutralBg },
                      ]}
                    >
                      <Text
                        style={[
                          styles.countPillText,
                          { color: totalActiveValves > 0 ? tokens.colors.successFg : tokens.colors.neutralFg },
                        ]}
                      >
                        {totalActiveValves} Open / Active
                      </Text>
                    </View>
                  </View>
                </View>
                <MaterialCommunityIcons name="chevron-right" size={22} color={tokens.colors.textMuted} />
              </Card.Content>
            </Card>
          </TouchableOpacity>

          {/* Quick Nav: Pumps */}
          <TouchableOpacity
            style={styles.navCardTouch}
            onPress={() => navigation.navigate('Controls', { screen: 'Pumps' })}
            activeOpacity={0.8}
          >
            <Card style={styles.navCard} elevation={0}>
              <Card.Content style={styles.navCardContent}>
                <View
                  style={[
                    styles.navIconBox,
                    {
                      backgroundColor:
                        p1Normalized.state === 'ON'
                          ? tokens.colors.successBg
                          : p1Normalized.state === 'OFF'
                          ? tokens.colors.errorBg
                          : tokens.colors.warnBg,
                    },
                  ]}
                >
                  <MaterialCommunityIcons
                    name={p1Normalized.state === 'OFF' ? 'water-pump-off' : 'water-pump'}
                    size={25}
                    color={
                      p1Normalized.state === 'ON'
                        ? tokens.colors.successFg
                        : p1Normalized.state === 'OFF'
                        ? tokens.colors.errorFg
                        : tokens.colors.warnFg
                    }
                  />
                </View>
                <View style={styles.navTextBox}>
                  <Text style={styles.navCardTitle}>{t('homePumpsCardTitle')}</Text>
                  <Text style={styles.navCardDesc}>
                    {t('homePumpsCardDesc')}
                  </Text>
                  <View style={styles.pillRow}>
                    <View
                      style={[
                        styles.countPill,
                        {
                          backgroundColor:
                            p1Normalized.state === 'ON'
                              ? tokens.colors.successBg
                              : p1Normalized.state === 'OFF'
                              ? tokens.colors.errorBg
                              : tokens.colors.warnBg,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.countPillText,
                          {
                            color:
                              p1Normalized.state === 'ON'
                                ? tokens.colors.successFg
                                : p1Normalized.state === 'OFF'
                                ? tokens.colors.errorFg
                                : tokens.colors.warnFg,
                          },
                        ]}
                      >
                        {p1Normalized.state === 'ON'
                          ? t('homePumpsStatusOn')
                          : p1Normalized.state === 'OFF'
                          ? t('homePumpsStatusOff')
                          : t('homePumpsStatusUnknown')}
                      </Text>
                    </View>
                  </View>
                </View>
                <MaterialCommunityIcons name="chevron-right" size={22} color={tokens.colors.textMuted} />
              </Card.Content>
            </Card>
          </TouchableOpacity>

          {/* Quick Nav: Sensors */}
          <TouchableOpacity
            style={styles.navCardTouch}
            onPress={() => navigation.navigate('Sensors')}
            activeOpacity={0.8}
          >
            <Card style={styles.navCard} elevation={0}>
              <Card.Content style={styles.navCardContent}>
                <View style={[styles.navIconBox, { backgroundColor: tokens.colors.brandTint }]}>
                  <MaterialCommunityIcons name="sprout" size={25} color={tokens.colors.accentTeal} />
                </View>
                <View style={styles.navTextBox}>
                  <Text style={styles.navCardTitle}>Field Sensors (Nodes 1–7)</Text>
                  <Text style={styles.navCardDesc}>
                    Temperature, humidity, raw soil & light telemetry
                  </Text>
                  <View style={styles.pillRow}>
                    <View style={[styles.countPill, { backgroundColor: tokens.colors.surfaceSubtle }]}>
                      <Text style={[styles.countPillText, { color: tokens.colors.accentTeal }]}>
                        Manual Refresh · Stored GET
                      </Text>
                    </View>
                  </View>
                </View>
                <MaterialCommunityIcons name="chevron-right" size={22} color={tokens.colors.textMuted} />
              </Card.Content>
            </Card>
          </TouchableOpacity>
        </Animated.View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: tokens.colors.canvas },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 16,
  },
  headerLeft: { flex: 1, paddingRight: 10 },
  greeting: { fontSize: 20, fontWeight: '800', color: tokens.colors.textOnBrand, letterSpacing: -0.3 },
  farmLabel: { fontSize: 12, color: tokens.colors.textOnBrandMuted, marginTop: 2, fontWeight: '600' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  scroll: { flex: 1 },
  scrollContent: { padding: 16, paddingBottom: 32 },
  healthCard: {
    backgroundColor: tokens.colors.surface,
    borderRadius: tokens.radii.md,
    borderWidth: 1,
    borderColor: tokens.colors.borderSubtle,
    marginBottom: 16,
    ...tokens.cardShadow,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardTitleWithIcon: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: tokens.colors.textPrimary,
  },
  staleBadge: {
    backgroundColor: tokens.colors.errorBg,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: tokens.radii.pill,
  },
  staleText: {
    color: tokens.colors.errorFg,
    fontSize: 10,
    fontWeight: '700',
  },
  divider: { marginVertical: 12, backgroundColor: tokens.colors.borderSubtle },
  healthGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  healthBox: {
    flex: 1,
    backgroundColor: tokens.colors.surfaceSubtle,
    borderRadius: 12,
    padding: 10,
  },
  healthHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  healthDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  healthNodeName: {
    fontSize: 11,
    fontWeight: '700',
    color: tokens.colors.textSecondary,
  },
  healthStatusVal: {
    fontSize: 12,
    fontWeight: '700',
    color: tokens.colors.textPrimary,
    marginBottom: 2,
  },
  healthSubVal: {
    fontSize: 10,
    color: tokens.colors.textMuted,
  },
  sectionHeading: {
    fontSize: 11,
    fontWeight: '700',
    color: tokens.colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 10,
    marginTop: 4,
  },
  navCardTouch: {
    marginBottom: 10,
  },
  navCard: {
    backgroundColor: tokens.colors.surface,
    borderRadius: tokens.radii.md,
    borderWidth: 1,
    borderColor: tokens.colors.borderSubtle,
    ...tokens.cardShadow,
  },
  navCardContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  navIconBox: {
    width: 46,
    height: 46,
    borderRadius: 13,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 14,
  },
  navTextBox: {
    flex: 1,
  },
  navCardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: tokens.colors.textPrimary,
  },
  navCardDesc: {
    fontSize: 12,
    color: tokens.colors.textSecondary,
    marginTop: 2,
  },
  pillRow: {
    marginTop: 7,
    flexDirection: 'row',
  },
  countPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: tokens.radii.pill,
  },
  countPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
});

export default HomeScreen;