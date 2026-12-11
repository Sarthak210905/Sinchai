import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useLanguage } from '../context/LanguageContext';
import { tokens } from '../theme/tokens';
import HomeScreen from '../screens/farmer/HomeScreen';
import ControlsScreen from '../screens/farmer/ControlsScreen';
import SensorsScreen from '../screens/farmer/SensorsScreen';
import HistoryScreen from '../screens/history/HistoryScreen';
import ProfileScreen from '../screens/farmer/ProfileScreen';

export type FarmerTabsParamList = {
  Home: undefined;
  Controls: { screen?: 'Valves' | 'Pumps' } | undefined;
  Sensors: undefined;
  History: undefined;
  Profile: undefined;
};

const Tab = createBottomTabNavigator<FarmerTabsParamList>();

export const FarmerTabs: React.FC = () => {
  const { t } = useLanguage();

  return (
    <Tab.Navigator
      initialRouteName="Home"
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: tokens.colors.brandDeep,
        tabBarInactiveTintColor: tokens.colors.textMuted,
        tabBarStyle: {
          backgroundColor: tokens.colors.surface,
          borderTopWidth: 1,
          borderTopColor: tokens.colors.borderSubtle,
          paddingBottom: 8,
          paddingTop: 6,
          height: 64,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '700' as const,
        },
        tabBarIcon: ({ color, size }: { color: string; size: number }) => {
          let iconName: React.ComponentProps<typeof MaterialCommunityIcons>['name'] = 'home';
          if (route.name === 'Home') iconName = 'home-variant';
          else if (route.name === 'Controls') iconName = 'tune-vertical';
          else if (route.name === 'Sensors') iconName = 'sprout';
          else if (route.name === 'History') iconName = 'clipboard-text-clock';
          else if (route.name === 'Profile') iconName = 'account-circle';
          return <MaterialCommunityIcons name={iconName} size={size} color={color} />;
        },
      })}
    >
      <Tab.Screen
        name="Home"
        component={HomeScreen}
        options={{ tabBarLabel: t('navHome') }}
      />
      <Tab.Screen
        name="Controls"
        component={ControlsScreen}
        options={{ tabBarLabel: t('navControls') }}
      />
      <Tab.Screen
        name="Sensors"
        component={SensorsScreen}
        options={{ tabBarLabel: t('navSensors') }}
      />
      <Tab.Screen
        name="History"
        component={HistoryScreen}
        options={{ tabBarLabel: t('navHistory') }}
      />
      <Tab.Screen
        name="Profile"
        component={ProfileScreen}
        options={{ tabBarLabel: t('navProfile') }}
      />
    </Tab.Navigator>
  );
};

export default FarmerTabs;