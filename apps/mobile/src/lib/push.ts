import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api } from '@/api/client';

// Show a banner even while the app is open (the booking list refreshes on its own).
if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldPlaySound: false, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true }),
  });
}

/**
 * Asks for permission and gives the API this device's Expo push token.
 * Best effort: a simulator, a denied permission or a missing EAS project id just means no pushes.
 */
export async function registerForPush(): Promise<void> {
  try {
    if (Platform.OS === 'web' || !Device.isDevice) return;
    if (Platform.OS === 'android') {
      // Android 13+ only shows the permission prompt once a channel exists.
      await Notifications.setNotificationChannelAsync('default', { name: 'Bookings', importance: Notifications.AndroidImportance.DEFAULT });
    }
    const existing = await Notifications.getPermissionsAsync();
    const granted = existing.status === 'granted' || (await Notifications.requestPermissionsAsync()).status === 'granted';
    if (!granted) return;

    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return; // set after `eas init`
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await api.request('/me/push-token', { method: 'POST', body: { token } });
  } catch {
    // Never block sign-in over notifications.
  }
}
