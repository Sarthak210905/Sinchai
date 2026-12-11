import React, { useState } from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import {
  Text,
  Button,
  Card,
  Divider,
  Dialog,
  Portal,
} from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { LanguageToggleButton } from '../../components/LanguageToggleButton';
import { FEATURES } from '../../config/features';
import { tokens } from '../../theme/tokens';

export const ProfileScreen: React.FC = () => {
  const { user, userProfile, isDeveloper, switchEntryMode, logout } = useAuth();
  const { t } = useLanguage();
  const [signOutDialogVisible, setSignOutDialogVisible] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const displayName =
    user?.displayName ?? userProfile?.displayName ?? 'Farmer';
  const email = user?.email ?? '';
  const farmName = userProfile?.farmName ?? `Farm ${FEATURES.FARM_ID}`;

  const initials = displayName
    .split(' ')
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  const handleSignOut = async () => {
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      setLoggingOut(false);
      setSignOutDialogVisible(false);
    }
  };

  const handleSwitchToDeveloper = async () => {
    try {
      await switchEntryMode('developer');
    } catch {
      // ignore
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {/* Header */}
      <LinearGradient colors={[tokens.colors.brandDeep, tokens.colors.brandMid]} style={styles.header}>
        <Text style={styles.headerTitle}>{t('profileTitle')}</Text>
        <LanguageToggleButton variant="glass" />
      </LinearGradient>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Avatar + Name */}
        <View style={styles.avatarSection}>
          <View style={styles.avatarCircle}>
            <Text style={styles.avatarInitials}>{initials}</Text>
          </View>
          <Text style={styles.nameText}>{displayName}</Text>
          <Text style={styles.emailText}>{email}</Text>
          <View style={styles.roleBadge}>
            <Text style={styles.roleBadgeText}>
              {isDeveloper ? 'Verified Developer & Farmer' : 'Authorized Farmer'}
            </Text>
          </View>
        </View>

        {/* Developer Workspace Switch (Only shown if isDeveloper is true) */}
        {isDeveloper && (
          <Card style={styles.devSwitchCard} elevation={3}>
            <Card.Content>
              <View style={styles.devSwitchRow}>
                <View style={styles.devSwitchIcon}>
                  <MaterialCommunityIcons name="tools" size={24} color="#1E293B" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.devSwitchTitle}>Developer Mode Available</Text>
                  <Text style={styles.devSwitchDesc}>
                    Your account has verified custom claims. Switch to developer workspace for device topology and raw diagnostics.
                  </Text>
                </View>
              </View>
              <Button
                mode="contained"
                onPress={handleSwitchToDeveloper}
                buttonColor="#1E293B"
                style={styles.devSwitchBtn}
                icon="developer-board"
              >
                Switch to Developer Workspace
              </Button>
            </Card.Content>
          </Card>
        )}

        {/* Info Card */}
        <Card style={styles.infoCard} elevation={2}>
          <Card.Content>
            <Text style={styles.sectionLabel}>{t('accountInfo')}</Text>
            <Divider style={styles.divider} />

            <View style={styles.infoRow}>
              <Text style={styles.infoIcon}>👤</Text>
              <View style={styles.infoTextGroup}>
                <Text style={styles.infoLabel}>{t('fullName')}</Text>
                <Text style={styles.infoValue}>{displayName}</Text>
              </View>
            </View>

            <View style={styles.infoRow}>
              <Text style={styles.infoIcon}>✉️</Text>
              <View style={styles.infoTextGroup}>
                <Text style={styles.infoLabel}>{t('emailAddress')}</Text>
                <Text style={styles.infoValue}>{email}</Text>
              </View>
            </View>

            <View style={styles.infoRow}>
              <Text style={styles.infoIcon}>🌾</Text>
              <View style={styles.infoTextGroup}>
                <Text style={styles.infoLabel}>{t('farmName')}</Text>
                <Text style={styles.infoValue}>{farmName}</Text>
              </View>
            </View>

            <View style={styles.infoRow}>
              <Text style={styles.infoIcon}>🆔</Text>
              <View style={styles.infoTextGroup}>
                <Text style={styles.infoLabel}>Assigned Device</Text>
                <Text style={styles.infoValue}>{FEATURES.DEVICE_ID}</Text>
              </View>
            </View>
          </Card.Content>
        </Card>

        {/* About Card */}
        <Card style={styles.infoCard} elevation={2}>
          <Card.Content>
            <Text style={styles.sectionLabel}>{t('aboutApp')}</Text>
            <Divider style={styles.divider} />

            <View style={styles.infoRow}>
              <Text style={styles.infoIcon}>📱</Text>
              <View style={styles.infoTextGroup}>
                <Text style={styles.infoLabel}>{t('appName')}</Text>
                <Text style={styles.infoValue}>Sinchai Smart Irrigation</Text>
              </View>
            </View>

            <View style={styles.infoRow}>
              <Text style={styles.infoIcon}>🏷️</Text>
              <View style={styles.infoTextGroup}>
                <Text style={styles.infoLabel}>{t('version')}</Text>
                <Text style={styles.infoValue}>v2.0.0 (Stage B Prototype)</Text>
              </View>
            </View>
          </Card.Content>
        </Card>

        {/* Sign Out Button */}
        <Button
          mode="contained"
          onPress={() => setSignOutDialogVisible(true)}
          buttonColor="#D32F2F"
          style={styles.signOutButton}
          contentStyle={styles.signOutButtonContent}
          labelStyle={styles.signOutButtonLabel}
          icon="logout"
        >
          {t('signOut')}
        </Button>
      </ScrollView>

      {/* Sign Out Dialog */}
      <Portal>
        <Dialog
          visible={signOutDialogVisible}
          onDismiss={() => setSignOutDialogVisible(false)}
          style={styles.dialog}
        >
          <Dialog.Title>{t('signOutConfirmTitle')}</Dialog.Title>
          <Dialog.Content>
            <Text style={styles.dialogText}>{t('signOutConfirmText')}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button
              onPress={() => setSignOutDialogVisible(false)}
              textColor="#757575"
              disabled={loggingOut}
            >
              {t('cancel')}
            </Button>
            <Button
              onPress={handleSignOut}
              textColor="#D32F2F"
              loading={loggingOut}
              disabled={loggingOut}
            >
              {t('signOut')}
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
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
  headerTitle: {
    fontSize: 21,
    fontWeight: '800',
    color: tokens.colors.textOnBrand,
    letterSpacing: -0.3,
  },
  scroll: { flex: 1 },
  scrollContent: {
    padding: 16,
    paddingBottom: 36,
  },
  avatarSection: {
    alignItems: 'center',
    marginVertical: 16,
  },
  avatarCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: tokens.colors.brandDeep,
    justifyContent: 'center',
    alignItems: 'center',
    ...tokens.cardShadow,
    marginBottom: 10,
  },
  avatarInitials: {
    fontSize: 28,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  nameText: {
    fontSize: 20,
    fontWeight: '700',
    color: '#1E293B',
    marginBottom: 2,
  },
  emailText: {
    fontSize: 13,
    color: '#64748B',
  },
  roleBadge: {
    marginTop: 6,
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 8,
  },
  roleBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#166534',
  },
  devSwitchCard: {
    backgroundColor: '#F8FAFC',
    borderColor: '#94A3B8',
    borderWidth: 1,
    borderRadius: 14,
    marginBottom: 14,
  },
  devSwitchRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  devSwitchIcon: {
    width: 40,
    height: 40,
    borderRadius: 8,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  devSwitchTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  devSwitchDesc: {
    fontSize: 11,
    color: '#475569',
    marginTop: 2,
    lineHeight: 15,
  },
  devSwitchBtn: {
    marginTop: 12,
    borderRadius: 8,
  },
  infoCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    marginBottom: 14,
  },
  sectionLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#475569',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  divider: {
    marginBottom: 12,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  infoIcon: {
    fontSize: 20,
    marginRight: 14,
    width: 26,
    textAlign: 'center',
  },
  infoTextGroup: {
    flex: 1,
  },
  infoLabel: {
    fontSize: 11,
    color: '#94A3B8',
    fontWeight: '600',
  },
  infoValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1E293B',
    marginTop: 1,
  },
  signOutButton: {
    borderRadius: 12,
    marginTop: 8,
  },
  signOutButtonContent: {
    paddingVertical: 6,
  },
  signOutButtonLabel: {
    fontSize: 15,
    fontWeight: '700',
  },
  dialog: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
  },
  dialogText: {
    fontSize: 14,
    color: '#616161',
  },
});

export default ProfileScreen;