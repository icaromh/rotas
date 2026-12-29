import i18n from '../src/i18n';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Image, StyleSheet, View } from 'react-native';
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
  loadCatEncounters,
  loadLocalActivities,
  loadPendingActivities,
} from '../src/storage/db';
import { getCurrentFix } from '../src/location/backgroundGps';
import { useMobileStore } from '../src/store/useMobileStore';

const SPLASH_CAT = require('../assets/mascot/splash-mascot.png');
const MIN_SPLASH_MS = 1200;
const GPS_TIMEOUT_MS = 2800;

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, ms);
    promise
      .then((val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}

export default function RootLayout() {
  const setUser = useMobileStore((s) => s.setUser);
  const hydratePrefs = useMobileStore((s) => s.hydratePrefs);
  const setActivities = useMobileStore((s) => s.setActivities);
  const setCatEncounters = useMobileStore((s) => s.setCatEncounters);
  const setPendingSyncCount = useMobileStore((s) => s.setPendingSyncCount);
  const setLivePosition = useMobileStore((s) => s.setLivePosition);

  const [isReady, setIsReady] = useState(false);
  const [splashDone, setSplashDone] = useState(false);
  const splashOpacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      const t0 = Date.now();

      // 1. Hydrate local prefs/activities AND lock initial GPS while showing the cat splash
      const [prefs, cachedUser, local, pending, encounters, initialFix] = await Promise.all([
        loadAllPrefs().catch(() => ({}) as Record<string, string>),
        getCachedUser().catch(() => null),
        loadLocalActivities().catch(() => []),
        loadPendingActivities().catch(() => []),
        loadCatEncounters().catch(() => []),
        withTimeout(getCurrentFix(), GPS_TIMEOUT_MS, null),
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
      setCatEncounters(encounters);
      setPendingSyncCount(pending.length);
      if (initialFix) {
        setLivePosition(initialFix);
      }

      // Mount the map behind the splash so it initializes already centered on GPS
      setIsReady(true);

      // Hold the cat splash for at least MIN_SPLASH_MS (+ brief beat for map first frame)
      const elapsed = Date.now() - t0;
      const remaining = Math.max(250, MIN_SPLASH_MS - elapsed);
      setTimeout(() => {
        if (cancelled) return;
        Animated.timing(splashOpacity, {
          toValue: 0,
          duration: 320,
          useNativeDriver: true,
        }).start(() => {
          if (!cancelled) setSplashDone(true);
        });
      }, remaining);

      // 2. Verify Bearer token & sync cloud activities in background
      const user = await fetchCurrentUser().catch(() => cachedUser);
      if (cancelled) return;
      setUser(user);
      if (!user) return;

      await syncPendingActivitiesToCloud().catch(() => {});
      let syncedCloud = false;
      const cloud = await refreshAndCacheActivities()
        .then((rows) => {
          syncedCloud = true;
          return rows;
        })
        .catch(() => local);
      const stillPending = await loadPendingActivities().catch(() => []);
      if (!cancelled) {
        setActivities(cloud.length > 0 ? cloud : local);
        setPendingSyncCount(stillPending.length);
        if (syncedCloud) {
          useMobileStore.getState().setLastCloudSyncAt(new Date().toISOString());
        }
      }
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [
    setUser,
    hydratePrefs,
    setActivities,
    setCatEncounters,
    setPendingSyncCount,
    setLivePosition,
    splashOpacity,
  ]);

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: '#f4f1ea' }}>
      <SafeAreaProvider>
        <StatusBar style="dark" />
        {isReady && (
          <Stack screenOptions={{ headerShown: false }}>
            <Stack.Screen name="(tabs)" />
          </Stack>
        )}
        <ToastBanner />

        {!splashDone && (
          <Animated.View
            pointerEvents="none"
            style={[styles.splashOverlay, { opacity: splashOpacity }]}
          >
            <View style={styles.splashInner}>
              <Image source={SPLASH_CAT} style={styles.splashImage} resizeMode="contain" />
            </View>
          </Animated.View>
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  splashOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#f4f1ea',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999,
  },
  splashInner: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  splashImage: {
    width: 260,
    height: 260,
  },
});
