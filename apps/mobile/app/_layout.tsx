import i18n from '../src/i18n';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Animated, AppState, Image, Linking, StyleSheet, View } from 'react-native';
import { Stack, useRouter, type Href } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { File } from 'expo-file-system';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { haversineMeters, parseActivityBytes, type LocalActivity } from '@rotas/core';
import { ToastBanner } from '../src/components/ToastBanner';
import {
  fetchCurrentUser,
  getCachedUser,
  refreshAndCacheActivities,
  syncPendingActivitiesToCloud,
  uploadActivities,
} from '../src/api/client';
import {
  loadAllPrefs,
  loadCachedCities,
  loadCatEncounters,
  loadLocalActivities,
  loadPendingActivities,
  saveLocalActivities,
} from '../src/storage/db';
import { runBackgroundCityDiscovery } from '../src/utils/cityCoverageRunner';
import { getCurrentFix } from '../src/location/backgroundGps';
import { useMobileStore } from '../src/store/useMobileStore';
import {
  computeNewActivitiesImpact,
  type ActivitySyncSummary,
} from '../src/utils/cityProgressUpdater';
import { SyncSummaryModal } from '../src/components/SyncSummaryModal';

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
  const router = useRouter();
  const setUser = useMobileStore((s) => s.setUser);
  const hydratePrefs = useMobileStore((s) => s.hydratePrefs);
  const setActivities = useMobileStore((s) => s.setActivities);
  const setCatEncounters = useMobileStore((s) => s.setCatEncounters);
  const setPendingSyncCount = useMobileStore((s) => s.setPendingSyncCount);
  const setLivePosition = useMobileStore((s) => s.setLivePosition);
  const setPendingPreviewRoute = useMobileStore((s) => s.setPendingPreviewRoute);
  const pendingSharedFileUrl = useMobileStore((s) => s.pendingSharedFileUrl);
  const setPendingSharedFileUrl = useMobileStore((s) => s.setPendingSharedFileUrl);
  const showToast = useMobileStore((s) => s.showToast);

  const [isReady, setIsReady] = useState(false);
  const [splashDone, setSplashDone] = useState(false);
  const [sharedImportSummary, setSharedImportSummary] = useState<ActivitySyncSummary | null>(null);
  const [splashOpacity] = useState(() => new Animated.Value(1));
  const lastForegroundSyncRef = useRef<number>(0);

  const syncCloudAndSummarize = useCallback(
    async (previousLocal: LocalActivity[]) => {
      const prevIds = new Set(previousLocal.map((a) => a.id));
      await syncPendingActivitiesToCloud().catch(() => {});
      let syncedCloud = false;
      const cloud = await refreshAndCacheActivities()
        .then((rows) => {
          syncedCloud = true;
          return rows;
        })
        .catch(() => previousLocal);
      const stillPending = await loadPendingActivities().catch(() => []);
      const merged = cloud.length > 0 ? cloud : previousLocal;
      setActivities(merged);
      setPendingSyncCount(stillPending.length);
      if (syncedCloud) {
        useMobileStore.getState().setLastCloudSyncAt(new Date().toISOString());
        lastForegroundSyncRef.current = Date.now();
      }

      // If we have activities but zero cached cities (e.g. fresh install or after bulk import),
      // kick off background city discovery immediately so Progress & city borders are ready.
      if (merged.length > 0) {
        const cachedCities = await loadCachedCities().catch(() => []);
        if (cachedCities.length === 0) {
          void runBackgroundCityDiscovery(merged, { isLoggedIn: true });
        }
      }

      // If new activities arrived from the cloud while the app was closed/backgrounded
      // (e.g. via the Strava webhook), compute their discovery impact and show SyncSummaryModal.
      if (syncedCloud && previousLocal.length > 0) {
        const newlySynced = cloud.filter((a) => !prevIds.has(a.id));
        if (newlySynced.length > 0 && newlySynced.length <= 50) {
          const summary = await computeNewActivitiesImpact(newlySynced, merged).catch(() => null);
          if (summary) {
            if (summary.discoveredCats.length > 0) {
              const refreshedEncounters = await loadCatEncounters().catch(() => null);
              if (refreshedEncounters) setCatEncounters(refreshedEncounters);
            }
            await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            setSharedImportSummary(summary);
          }
        }
      }
    },
    [setActivities, setPendingSyncCount, setCatEncounters],
  );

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

      await syncCloudAndSummarize(local);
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
    syncCloudAndSummarize,
  ]);

  // Re-sync cloud activities whenever the app returns to foreground (e.g. after Strava webhook)
  useEffect(() => {
    if (!isReady) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      const state = useMobileStore.getState();
      if (!state.user || state.liveExplore || state.stravaBackfill.running) return;
      if (Date.now() - lastForegroundSyncRef.current < 25_000) return;
      lastForegroundSyncRef.current = Date.now();
      void syncCloudAndSummarize(state.activities);
    });
    return () => sub.remove();
  }, [isReady, syncCloudAndSummarize]);

  // Handle incoming .gpx / .tcx files shared via iOS Share Sheet ("Open in Rotas")
  useEffect(() => {
    if (!isReady) return;

    const handleSharedFileUrl = async (rawUrl: string | null) => {
      if (!rawUrl) return;
      const lower = rawUrl.toLowerCase();
      const isTrackFile =
        lower.startsWith('file://') ||
        lower.includes('-inbox/') ||
        lower.endsWith('.gpx') ||
        lower.endsWith('.tcx') ||
        lower.endsWith('.geojson');
      if (!isTrackFile) return;

      const url = rawUrl.startsWith('rotas:///')
        ? `file:///${rawUrl.slice('rotas:///'.length)}`
        : rawUrl.startsWith('/')
          ? `file://${rawUrl}`
          : rawUrl;
      try {
        const decodedUri = decodeURI(url);
        const filename = decodedUri.split('/').pop() || 'shared.gpx';
        const file = new File(url);
        const bytes = await file.bytes();
        const parsed: LocalActivity[] = parseActivityBytes(bytes, filename);
        if (parsed.length === 0 || parsed[0].coordinates.length < 2) {
          showToast(i18n.t('activities.noTracksFound'), 'error');
          return;
        }
        const primary = parsed[0];
        let totalMeters = 0;
        for (let i = 1; i < primary.coordinates.length; i++) {
          const [lng1, lat1] = primary.coordinates[i - 1];
          const [lng2, lat2] = primary.coordinates[i];
          const seg = haversineMeters({ lat: lat1, lng: lng1 }, { lat: lat2, lng: lng2 });
          if (seg < 5000) totalMeters += seg;
        }
        const distanceKm = totalMeters / 1000;
        const sport: 'walk' | 'run' | 'bike' =
          primary.sport === 'bike' ? 'bike' : primary.sport === 'run' ? 'run' : 'walk';

        void Haptics.selectionAsync();
        Alert.alert(
          i18n.t('mobile.gpxImportPromptTitle'),
          i18n.t('mobile.gpxImportPromptBody', {
            name: primary.name || filename,
            km: distanceKm.toFixed(1),
          }),
          [
            { text: i18n.t('draw.cancel'), style: 'cancel' },
            {
              text: i18n.t('mobile.gpxOpenAsRoute'),
              onPress: () => {
                const speedKmh = sport === 'bike' ? 16 : sport === 'run' ? 10 : 5;
                setPendingPreviewRoute({
                  id: primary.id,
                  name: primary.name || filename.replace(/\.(gpx|tcx)$/i, ''),
                  sport,
                  distanceKm,
                  estimatedMinutes: Math.max(1, Math.round((distanceKm / speedKmh) * 60)),
                  path: primary.coordinates.map(([lng, lat]) => ({ lat, lng })),
                  isSavedPlan: true,
                });
                router.push('/(tabs)/planner' as Href);
              },
            },
            {
              text: i18n.t('mobile.gpxImportAsActivity'),
              onPress: () => {
                void (async () => {
                  const state = useMobileStore.getState();
                  await saveLocalActivities(parsed, state.user ? 'pending' : 'synced');
                  if (state.user) {
                    try {
                      await uploadActivities(parsed);
                      state.setLastCloudSyncAt(new Date().toISOString());
                    } catch {
                      // Kept marked as pending in local SQLite
                    }
                  }
                  const merged = [...parsed, ...state.activities];
                  setActivities(merged);
                  await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                  const summary = await computeNewActivitiesImpact(parsed, merged).catch(
                    () => null,
                  );
                  if (summary) {
                    setSharedImportSummary(summary);
                  } else {
                    showToast(
                      i18n.t('activities.importSuccess', { count: parsed.length }),
                      'success',
                    );
                  }
                })();
              },
            },
          ],
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : i18n.t('activities.importError'), 'error');
      }
    };

    if (pendingSharedFileUrl) {
      const nextUrl = pendingSharedFileUrl;
      setPendingSharedFileUrl(null);
      void handleSharedFileUrl(nextUrl);
      return;
    }

    const sub = Linking.addEventListener('url', ({ url }) => {
      void handleSharedFileUrl(url);
    });
    return () => sub.remove();
  }, [
    isReady,
    pendingSharedFileUrl,
    setPendingSharedFileUrl,
    router,
    setActivities,
    setPendingPreviewRoute,
    showToast,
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

        <SyncSummaryModal
          visible={sharedImportSummary !== null}
          summary={sharedImportSummary}
          onClose={() => setSharedImportSummary(null)}
          onViewProgress={() => {
            setSharedImportSummary(null);
            router.push('/(tabs)/analytics' as Href);
          }}
        />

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
