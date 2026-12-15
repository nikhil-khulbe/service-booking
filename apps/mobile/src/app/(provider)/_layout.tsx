import { Tabs } from 'expo-router';
import { colors } from '@/lib/theme';

export default function ProviderTabs() {
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: colors.brand, headerStyle: { backgroundColor: colors.bg }, headerShadowVisible: false }}>
      <Tabs.Screen name="jobs" options={{ title: 'Jobs', tabBarIcon: () => null, tabBarIconStyle: { display: 'none' } }} />
      <Tabs.Screen name="availability" options={{ title: 'My hours', tabBarIcon: () => null, tabBarIconStyle: { display: 'none' } }} />
      <Tabs.Screen name="account" options={{ title: 'Account', tabBarIcon: () => null, tabBarIconStyle: { display: 'none' } }} />
    </Tabs>
  );
}
