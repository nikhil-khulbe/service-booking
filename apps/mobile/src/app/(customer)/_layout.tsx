import { Tabs } from 'expo-router';
import { colors } from '@/lib/theme';

export default function CustomerTabs() {
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: colors.brand, headerStyle: { backgroundColor: colors.bg }, headerShadowVisible: false }}>
      <Tabs.Screen name="home" options={{ title: 'Services', tabBarIcon: () => null, tabBarIconStyle: { display: 'none' } }} />
      <Tabs.Screen name="bookings" options={{ title: 'My bookings', tabBarIcon: () => null, tabBarIconStyle: { display: 'none' } }} />
      <Tabs.Screen name="account" options={{ title: 'Account', tabBarIcon: () => null, tabBarIconStyle: { display: 'none' } }} />
    </Tabs>
  );
}
