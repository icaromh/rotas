import i18n from '../src/i18n';
import React, { useEffect } from 'react';
import { Stack } from 'expo-router';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { ToastBanner } from '../src/components/ToastBanner';
import {
  fetchCurrentUser,
  getCachedUser,
  refreshAndCacheActivities,
  syncPendingActivitiesToCloud,
} from '../src/api/client';
import {
  loadAllPrefs,
  loadLocalActivities,
  loadPendingActivities,
} from '../src/storage/db';
import { useMobileStore } from '../src/store/useMobileStore';

export default function RootLayout() {
  const setUser = useMobileStore((s) => s.setUser);
  const hydratePrefs = useMobileStore((s) => s.hydratePrefs);
  const setActivities = useMobileStore((s) => s.setActivities);
  const setPendingSyncCount = useMobileStore((s) => s.setPendingSyncCount);

  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      // 1. Hydrate preferences, cached user, and activities immediately (offline-first)
      const [prefs, cachedUser, local, pending] = await Promise.all([
        loadAllPrefs().catch(() => ({} as Record<string, string>)),
        getCachedUser().catch(() => null),
        loadLocalActivities().catch(() => []),
        loadPendingActivities().catch(() => []),
      ]);
      if (cancelled) return;

      hydratePrefs(prefs);
      if (prefs.language) {
        void i18n.changeLanguage(prefs.language);
      }
      if (cachedUser) {
        setUser(cachedUser);
      }
      setActivities(local);
      setPendingSyncCount(pending.length);

      // 2. Verify Bearer token in background (only logs out on explicit 401/403)
      const user = await fetchCurrentUser().catch(() => cachedUser);
      if (cancelled) return;
      setUser(user);
      if (!user) return;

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
  }, [setUser, hydratePrefs, setActivities, setPendingSyncCount]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <StatusBar style="dark" />
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="(tabs)" />
        </Stack>
        <ToastBanner />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
