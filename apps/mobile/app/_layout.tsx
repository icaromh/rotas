import '../src/i18n';
import React, { useEffect } from 'react';
import { Stack } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import {
  fetchCurrentUser,
  refreshAndCacheActivities,
  syncPendingActivitiesToCloud,
} from '../src/api/client';
import { loadLocalActivities, loadPendingActivities } from '../src/storage/db';
import { useMobileStore } from '../src/store/useMobileStore';

export default function RootLayout() {
  const setUser = useMobileStore((s) => s.setUser);
  const setActivities = useMobileStore((s) => s.setActivities);
  const setPendingSyncCount = useMobileStore((s) => s.setPendingSyncCount);

  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      // 1. Hydrate activities immediately from local SQLite (100% offline-ready)
      const local = await loadLocalActivities().catch(() => []);
      const pending = await loadPendingActivities().catch(() => []);
      if (!cancelled) {
        setActivities(local);
        setPendingSyncCount(pending.length);
      }

      // 2. Authenticate via Bearer token in iOS Keychain and sync pending uploads
      const user = await fetchCurrentUser().catch(() => null);
      if (cancelled || !user) return;
      setUser(user);

      await syncPendingActivitiesToCloud().catch(() => {});
      const cloud = await refreshAndCacheActivities().catch(() => local);
      const stillPending = await loadPendingActivities().catch(() => []);
      if (!cancelled) {
        setActivities(cloud.length > 0 ? cloud : local);
        setPendingSyncCount(stillPending.length);
      }
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [setUser, setActivities, setPendingSyncCount]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <StatusBar style="dark" />
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="(tabs)" />
        </Stack>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
