import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { createApiClient } from '@/lib/apiClient';
import type { TokenStore } from '@/lib/apiClient';
import { API_URL } from '@/lib/config';

const KEY = 'fixo.session';

/** Tokens live in the OS keychain/keystore, never in plain storage. */
const nativeStore: TokenStore = {
  async load() {
    const raw = await SecureStore.getItemAsync(KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as { accessToken?: string; refreshToken?: string };
      return parsed.accessToken && parsed.refreshToken
        ? { accessToken: parsed.accessToken, refreshToken: parsed.refreshToken }
        : null;
    } catch {
      return null;
    }
  },
  save: (tokens) => SecureStore.setItemAsync(KEY, JSON.stringify(tokens)),
  clear: () => SecureStore.deleteItemAsync(KEY),
};

/** The browser preview has no keychain; localStorage is good enough for a preview only. */
const webStore: TokenStore = {
  async load() {
    try {
      const raw = globalThis.localStorage?.getItem(KEY);
      return raw ? (JSON.parse(raw) as { accessToken: string; refreshToken: string }) : null;
    } catch {
      return null;
    }
  },
  async save(tokens) {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(tokens));
  },
  async clear() {
    globalThis.localStorage?.removeItem(KEY);
  },
};
const secureStore = Platform.OS === 'web' ? webStore : nativeStore;

let signedOutListener: (() => void) | undefined;
/** The session provider registers here so a refused refresh sends the user to login. */
export const onSignedOut = (fn: () => void) => void (signedOutListener = fn);

export const api = createApiClient({
  baseUrl: API_URL,
  store: secureStore,
  onSignedOut: () => signedOutListener?.(),
});
