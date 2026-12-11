import React from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import DevOverviewScreen from '../screens/developer/DevOverviewScreen';
import DevDevicesScreen from '../screens/developer/DevDevicesScreen';
import DevDiagnosticsScreen from '../screens/developer/DevDiagnosticsScreen';
import DevConfigScreen from '../screens/developer/DevConfigScreen';

export type DevTabsParamList = {
  DevOverview: undefined;
  DevDevices: undefined;
  DevDiagnostics: undefined;
  DevConfig: undefined;
};

const Tab = createBottomTabNavigator<DevTabsParamList>();

export const DevTabs: React.FC = () => {
  return (
    <Tab.Navigator
      initialRouteName="DevOverview"
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: '#38BDF8',
        tabBarInactiveTintColor: '#64748B',
        tabBarStyle: {
          backgroundColor: '#0F172A',
          borderTopWidth: 1,
          borderTopColor: '#1E293B',
          paddingBottom: 6,
          paddingTop: 6,
          height: 60,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '700' as const,
        },
        tabBarIcon: ({ color, size }: { color: string; size: number }) => {
          let iconName: React.ComponentProps<typeof MaterialCommunityIcons>['name'] = 'console';
          if (route.name === 'DevOverview') iconName = 'view-dashboard-outline';
          else if (route.name === 'DevDevices') iconName = 'sitemap-outline';
          else if (route.name === 'DevDiagnostics') iconName = 'bug-outline';
          else if (route.name === 'DevConfig') iconName = 'cog-outline';
          return <MaterialCommunityIcons name={iconName} size={size} color={color} />;
        },
      })}
    >
      <Tab.Screen
        name="DevOverview"
        component={DevOverviewScreen}
        options={{ tabBarLabel: 'Overview' }}
      />
      <Tab.Screen
        name="DevDevices"
        component={DevDevicesScreen}
        options={{ tabBarLabel: 'Devices' }}
      />
      <Tab.Screen
        name="DevDiagnostics"
        component={DevDiagnosticsScreen}
        options={{ tabBarLabel: 'Diagnostics' }}
      />
      <Tab.Screen
        name="DevConfig"
        component={DevConfigScreen}
        options={{ tabBarLabel: 'Config' }}
      />
    </Tab.Navigator>
  );
};

export default DevTabs;