import React from 'react';
import { View, StyleSheet, ActivityIndicator } from 'react-native';
import { Card, Text } from 'react-native-paper';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { WeatherData } from '../services/weatherService';
import { useLanguage } from '../context/LanguageContext';
import { tokens } from '../theme/tokens';

interface Props {
  weather: WeatherData | null;
  loading: boolean;
}

export const WeatherCard: React.FC<Props> = ({ weather, loading }) => {
  const { t } = useLanguage();

  if (loading) {
    return (
      <Card style={styles.card} elevation={0}>
        <Card.Content style={styles.loadingContainer}>
          <ActivityIndicator size="small" color={tokens.colors.brandDeep} />
          <Text style={styles.loadingText}>{t('weatherLoading')}</Text>
        </Card.Content>
      </Card>
    );
  }

  if (!weather) return null;

  const isRain = weather.weatherCondition === 'rain';
  const isHeat = weather.weatherCondition === 'heat';

  const advisoryBg = isRain
    ? tokens.colors.infoBg
    : isHeat
    ? tokens.colors.warnBg
    : tokens.colors.brandTint;

  const advisoryFg = isRain
    ? tokens.colors.infoFg
    : isHeat
    ? tokens.colors.warnFg
    : tokens.colors.brandDeep;

  const advisoryTitle = isRain
    ? t('rainAlertTitle')
    : isHeat
    ? t('heatAlertTitle')
    : t('normalAlertTitle');

  const advisoryDesc = isRain
    ? t('rainAlertDesc')
    : isHeat
    ? t('heatAlertDesc')
    : t('normalAlertDesc');

  let weatherIconName: React.ComponentProps<typeof MaterialCommunityIcons>['name'] = 'weather-sunny';
  let weatherIconColor: string = tokens.colors.warnFg;
  let weatherIconBg: string = tokens.colors.warnBg;
  if (weather.weatherCode >= 51 && weather.weatherCode <= 99) {
    weatherIconName = 'weather-rainy';
    weatherIconColor = tokens.colors.infoFg;
    weatherIconBg = tokens.colors.infoBg;
  } else if (weather.weatherCode >= 1 && weather.weatherCode <= 3) {
    weatherIconName = 'weather-partly-cloudy';
  } else if (weather.weatherCode === 45 || weather.weatherCode === 48) {
    weatherIconName = 'weather-fog';
    weatherIconColor = tokens.colors.neutralFg;
    weatherIconBg = tokens.colors.neutralBg;
  }

  return (
    <Card style={styles.card} elevation={0}>
      <Card.Content style={styles.content}>
        <View style={styles.headerRow}>
          <Text style={styles.cardTitle}>{t('weatherTitle')}</Text>
          <View style={styles.locationBadge}>
            <MaterialCommunityIcons name="map-marker-outline" size={13} color={tokens.colors.brandDeep} />
            <Text style={styles.locationText}>{weather.locationName}</Text>
          </View>
        </View>

        <View style={styles.metricsRow}>
          <View style={styles.tempCol}>
            <View style={styles.tempMainRow}>
              <View style={[styles.weatherIconBox, { backgroundColor: weatherIconBg }]}>
                <MaterialCommunityIcons name={weatherIconName} size={26} color={weatherIconColor} />
              </View>
              <View>
                <Text style={styles.tempValue}>{weather.temperature}°C</Text>
                <Text style={styles.minMaxText}>
                  H {weather.maxTemp}° · L {weather.minTemp}°
                </Text>
              </View>
            </View>
          </View>

          <View style={styles.detailsCol}>
            <View style={styles.detailTile}>
              <MaterialCommunityIcons name="umbrella-outline" size={16} color={tokens.colors.infoFg} />
              <View>
                <Text style={styles.detailLabel}>{t('rainChance')}</Text>
                <Text
                  style={[
                    styles.detailValue,
                    { color: weather.rainProbability > 30 ? tokens.colors.infoFg : tokens.colors.textPrimary },
                  ]}
                >
                  {weather.rainProbability}%
                </Text>
              </View>
            </View>

            <View style={styles.detailTile}>
              <MaterialCommunityIcons name="weather-windy" size={16} color={tokens.colors.textSecondary} />
              <View>
                <Text style={styles.detailLabel}>{t('wind')}</Text>
                <Text style={styles.detailValue}>{weather.windSpeed} km/h</Text>
              </View>
            </View>
          </View>
        </View>

        <View style={[styles.advisoryBanner, { backgroundColor: advisoryBg }]}>
          <Text style={[styles.advisoryTitle, { color: advisoryFg }]}>{advisoryTitle}</Text>
          <Text style={[styles.advisoryDesc, { color: advisoryFg }]}>{advisoryDesc}</Text>
        </View>
      </Card.Content>
    </Card>
  );
};

const styles = StyleSheet.create({
  card: {
    marginBottom: 14,
    borderRadius: tokens.radii.md,
    backgroundColor: tokens.colors.surface,
    borderWidth: 1,
    borderColor: tokens.colors.borderSubtle,
    ...tokens.cardShadow,
  },
  content: {
    padding: 16,
  },
  loadingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    gap: 10,
  },
  loadingText: {
    fontSize: 13,
    color: tokens.colors.textMuted,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: tokens.colors.textPrimary,
  },
  locationBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: tokens.colors.surfaceSubtle,
    paddingVertical: 4,
    paddingHorizontal: 9,
    borderRadius: tokens.radii.pill,
  },
  locationText: {
    fontSize: 11,
    color: tokens.colors.brandDeep,
    fontWeight: '600',
  },
  metricsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
    gap: 10,
  },
  tempCol: {
    flexShrink: 1,
  },
  tempMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  weatherIconBox: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tempValue: {
    fontSize: 24,
    fontWeight: '800',
    color: tokens.colors.textPrimary,
    letterSpacing: -0.5,
  },
  minMaxText: {
    fontSize: 11,
    color: tokens.colors.textMuted,
    marginTop: 1,
    fontWeight: '600',
  },
  detailsCol: {
    flexDirection: 'row',
    gap: 8,
  },
  detailTile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: tokens.colors.surfaceSubtle,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: tokens.radii.sm,
  },
  detailLabel: {
    fontSize: 10,
    color: tokens.colors.textMuted,
    fontWeight: '600',
  },
  detailValue: {
    fontSize: 12,
    fontWeight: '700',
    color: tokens.colors.textPrimary,
  },
  advisoryBanner: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  advisoryTitle: {
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 2,
  },
  advisoryDesc: {
    fontSize: 11,
    lineHeight: 15,
    opacity: 0.9,
  },
});

