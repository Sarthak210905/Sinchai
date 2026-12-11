import React from 'react';
import { TouchableOpacity, StyleSheet, Text } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useLanguage } from '../context/LanguageContext';
import { tokens } from '../theme/tokens';

interface Props {
  variant?: 'light' | 'dark' | 'glass';
}

export const LanguageToggleButton: React.FC<Props> = ({ variant = 'glass' }) => {
  const { language, toggleLanguage } = useLanguage();

  const isGlass = variant === 'glass';
  const isLight = variant === 'light';

  return (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={toggleLanguage}
      style={[
        styles.button,
        isGlass && styles.glassButton,
        isLight && styles.lightButton,
      ]}
    >
      <MaterialCommunityIcons
        name="translate"
        size={14}
        color={isGlass ? tokens.colors.textOnBrand : tokens.colors.brandDeep}
        style={styles.icon}
      />
      <Text
        style={[
          styles.text,
          isGlass && styles.glassText,
          isLight && styles.lightText,
        ]}
      >
        {language === 'hi' ? 'EN' : 'हिंदी'}
      </Text>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: tokens.radii.pill,
  },
  glassButton: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.24)',
  },
  lightButton: {
    backgroundColor: tokens.colors.brandTint,
    borderWidth: 1,
    borderColor: tokens.colors.borderStrong,
  },
  icon: {
    marginRight: 5,
  },
  text: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  glassText: {
    color: tokens.colors.textOnBrand,
  },
  lightText: {
    color: tokens.colors.brandDeep,
  },
});

