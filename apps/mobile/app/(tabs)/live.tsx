import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useRouter, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  computeLiveNavStatus,
  extractTurnWaypoints,
  formatCueDistance,
  simplifyCoordinates,
  type LocalActivity,
} from '@rotas/core';
import { RotasMap, type FocusTarget, type RotasMapRef } from '../../src/map/RotasMap';
import { useMobileStore } from '../../src/store/useMobileStore';
import { AsyncButton } from '../../src/components/AsyncButton';
import { LayersSheet } from '../../src/components/LayersSheet';
import { GlassStack, GlassSurface } from '../../src/components/GlassSurface';
import { LiveTrackingModal } from '../../src/components/LiveTrackingModal';
import { LibrarySheet } from '../../src/components/LibrarySheet';
import { CompassButton } from '../../src/components/CompassButton';
import { SportSegmentedBar, SportTriggerPill } from '../../src/components/SportPickerPill';
import { SyncSummaryModal } from '../../src/components/SyncSummaryModal';
import {
  computeNewActivitiesImpact,
  type ActivitySyncSummary,
} from '../../src/utils/cityProgressUpdater';
import {
  getCurrentFix,
  speakTurnCueNative,
  startBackgroundGps,
  stopBackgroundGps,
  subscribeDeviceHeading,
} from '../../src/location/backgroundGps';
import {
  clearActiveSession,
  loadActiveSession,
  loadPendingActivities,
  saveCatEncounter,
  saveLocalActivities,
} from '../../src/storage/db';
import {
  findDiscoveredCatSpawns,
  generateDailyCatSpawns,
  type CatId,
} from '../../src/utils/catEncounters';
import { CatEncounterModal } from '../../src/components/CatEncounterModal';
import {
  revokeLiveTrackSession,
  syncPendingActivitiesToCloud,
  updateLiveTrackSession,
} from '../../src/api/client';
import { shareRecordedGpx } from '../../src/utils/stravaGpx';
import { generateNavigationRoute } from '../../src/routing/mobilePlanner';
import {
  endLiveActivity,
  startLiveActivity,
  updateLiveActivity,
} from '../../src/native/liveActivity';

function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export default function LiveScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const user = useMobileStore((s) => s.user);
  const sportMode = useMobileStore((s) => s.sportMode);
  const setSportMode = useMobileStore((s) => s.setSportMode);
  const appendAppNameToStrava = useMobileStore((s) => s.appendAppNameToStrava);
  const fogMode = useMobileStore((s) => s.fogMode);
  const setFogMode = useMobileStore((s) => s.setFogMode);
  const voiceGuidance = useMobileStore((s) => s.voiceGuidance);
  const setVoiceGuidance = useMobileStore((s) => s.setVoiceGuidance);
  const activities = useMobileStore((s) => s.activities);
  const prependActivity = useMobileStore((s) => s.prependActivity);
  const catEncounters = useMobileStore((s) => s.catEncounters);
  const addCatEncounter = useMobileStore((s) => s.addCatEncounter);
  const setPendingSyncCount = useMobileStore((s) => s.setPendingSyncCount);

  const liveExplore = useMobileStore((s) => s.liveExplore);
  const setLiveExplore = useMobileStore((s) => s.setLiveExplore);
  const livePaused = useMobileStore((s) => s.livePaused);
  const setLivePaused = useMobileStore((s) => s.setLivePaused);
  const livePosition = useMobileStore((s) => s.livePosition);
  const lastKnownCenter = useMobileStore((s) => s.lastKnownCenter);
  const setLivePosition = useMobileStore((s) => s.setLivePosition);
  const liveTrail = useMobileStore((s) => s.liveTrail);
  const liveStartedAt = useMobileStore((s) => s.liveStartedAt);
  const liveDistanceKm = useMobileStore((s) => s.liveDistanceKm);
  const restoreLiveSession = useMobileStore((s) => s.restoreLiveSession);
  const clearLiveSession = useMobileStore((s) => s.clearLiveSession);
  const activeLiveRoute = useMobileStore((s) => s.activeLiveRoute);
  const setActiveLiveRoute = useMobileStore((s) => s.setActiveLiveRoute);
  const liveTrack = useMobileStore((s) => s.liveTrack);
  const setLiveTrack = useMobileStore((s) => s.setLiveTrack);
  const showToast = useMobileStore((s) => s.showToast);

  const [elapsedSec, setElapsedSec] = useState(0);
  const [isFinishOpen, setIsFinishOpen] = useState(false);
  const [isLiveTrackOpen, setIsLiveTrackOpen] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');
  const [saveSport, setSaveSport] = useState<'walk' | 'run' | 'bike'>(sportMode);
  const [isSaving, setIsSaving] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [cardHeight, setCardHeight] = useState(84);
  const [isExporting, setIsExporting] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [isRecalculating, setIsRecalculating] = useState(false);
  const [isLayersOpen, setIsLayersOpen] = useState(false);
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);
  const [syncSummary, setSyncSummary] = useState<ActivitySyncSummary | null>(null);
  const [foundCatModal, setFoundCatModal] = useState<CatId | null>(null);
  const [liveEncounterBanner, setLiveEncounterBanner] = useState<string>('');
  const [showSportPicker, setShowSportPicker] = useState(false);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);
  const [compassMode, setCompassMode] = useState<'north' | 'heading'>('north');
  const [deviceHeading, setDeviceHeading] = useState<number | null>(null);
  const [mapBearing, setMapBearing] = useState<number>(0);
  const mapRef = useRef<RotasMapRef>(null);

  // Stream live iPhone magnetometer compass heading so user arrow & heading-up mode rotate smoothly
  useEffect(() => {
    return subscribeDeviceHeading((deg) => {
      setDeviceHeading(deg);
    });
  }, []);

  const handleCompassPress = () => {
    if (compassMode === 'heading') {
      setCompassMode('north');
      mapRef.current?.snapToNorth();
    } else if (Math.abs(((mapBearing + 180) % 360) - 180) > 3) {
      mapRef.current?.snapToNorth();
    } else {
      setCompassMode('heading');
    }
  };

  // If GPS wasn't already locked during the splash screen, fetch it quietly now
  const hadInitialFixRef = useRef(livePosition !== null);
  useEffect(() => {
    if (hadInitialFixRef.current) return;
    let cancelled = false;
    void getCurrentFix().then((fix) => {
      if (cancelled || !fix) return;
      setLivePosition(fix);
      setFocusTarget({ lat: fix.lat, lng: fix.lng, zoom: 14.5, nonce: Date.now() });
    });
    return () => {
      cancelled = true;
    };
  }, [setLivePosition]);

  const handleLocateMe = async () => {
    if (isLocating) return;
    await Haptics.selectionAsync();
    setIsLocating(true);
    try {
      const fix = await getCurrentFix();
      if (!fix) {
        showToast(t('mobile.gpsDenied'), 'error');
        return;
      }
      setLivePosition(fix);
      setFocusTarget({
        lat: fix.lat,
        lng: fix.lng,
        zoom: liveExplore ? 16 : 14.8,
        nonce: Date.now(),
      });
    } finally {
      setIsLocating(false);
    }
  };

  const lastProgressIdxRef = useRef<number | undefined>(undefined);
  const announcedRef = useRef<Set<string>>(new Set());

  // Reset route progress & announced voice cues whenever activeLiveRoute changes
  useEffect(() => {
    lastProgressIdxRef.current = undefined;
    announcedRef.current.clear();
  }, [activeLiveRoute]);

  // Recover crash-checkpointed session on mount
  useEffect(() => {
    let cancelled = false;
    void loadActiveSession()
      .then((saved) => {
        if (
          !cancelled &&
          saved &&
          saved.points.length >= 2 &&
          useMobileStore.getState().liveTrail.length === 0
        ) {
          restoreLiveSession(saved.startedAt, saved.points);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [restoreLiveSession]);

  // Elapsed timer
  useEffect(() => {
    if (!liveExplore || livePaused) return;
    const id = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [liveExplore, livePaused]);

  // Push Live Tracking updates every 8 seconds while sharing
  const liveTrackStateRef = useRef({
    livePosition,
    liveDistanceKm,
    elapsedSec,
    livePaused,
    liveTrail,
  });
  useEffect(() => {
    liveTrackStateRef.current = {
      livePosition,
      liveDistanceKm,
      elapsedSec,
      livePaused,
      liveTrail,
    };
  }, [livePosition, liveDistanceKm, elapsedSec, livePaused, liveTrail]);

  useEffect(() => {
    if (!liveTrack) return;
    const pushUpdate = () => {
      const st = liveTrackStateRef.current;
      const trailCoords: [number, number][] = st.liveTrail.slice(-200).map((p) => [p.lng, p.lat]);
      void updateLiveTrackSession(liveTrack.token, {
        lat: st.livePosition?.lat,
        lng: st.livePosition?.lng,
        distanceKm: st.liveDistanceKm,
        elapsedSec: st.elapsedSec,
        isPaused: st.livePaused,
        trail: trailCoords,
      });
    };
    pushUpdate();
    const id = setInterval(pushUpdate, 8000);
    return () => clearInterval(id);
  }, [liveTrack, livePaused]);

  const routeCues = useMemo(
    () => (activeLiveRoute ? extractTurnWaypoints(activeLiveRoute.path) : []),
    [activeLiveRoute],
  );

  const [lastProgressIdx, setLastProgressIdx] = useState(0);

  const navStatus = useMemo(() => {
    if (!activeLiveRoute || !livePosition) return null;
    return computeLiveNavStatus(livePosition, activeLiveRoute.path, routeCues, lastProgressIdx);
  }, [activeLiveRoute, livePosition, routeCues, lastProgressIdx]);

  useEffect(() => {
    if (navStatus && navStatus.snappedIdx !== lastProgressIdx) {
      lastProgressIdxRef.current = navStatus.snappedIdx;
      queueMicrotask(() => setLastProgressIdx(navStatus.snappedIdx));
    }
  }, [navStatus, lastProgressIdx]);

  const discoveredCatIds = useMemo(() => new Set(catEncounters.map((e) => e.id)), [catEncounters]);

  const dailyCatSpawns = useMemo(() => {
    const anchor = livePosition
      ? { lat: livePosition.lat, lng: livePosition.lng }
      : lastKnownCenter
        ? { lat: lastKnownCenter[1], lng: lastKnownCenter[0] }
        : null;
    if (!anchor) return [];
    return generateDailyCatSpawns(anchor, activities, discoveredCatIds);
  }, [livePosition, lastKnownCenter, activities, discoveredCatIds]);

  useEffect(() => {
    if (!liveExplore || livePaused || !livePosition || dailyCatSpawns.length === 0) return;
    const hits = findDiscoveredCatSpawns(
      [{ lat: livePosition.lat, lng: livePosition.lng }],
      dailyCatSpawns,
    );
    if (hits.length === 0) return;
    const hit = hits[0];
    const record = {
      id: hit.id,
      catId: hit.catId,
      dateKey: hit.dateKey,
      lat: hit.lat,
      lng: hit.lng,
      discoveredAt: new Date().toISOString(),
    };
    addCatEncounter(record);
    void saveCatEncounter(record).catch(() => {});

    const catName = hit.catId === 'limoncello' ? 'Limoncello' : 'Cappuccino';
    const banner =
      hit.catId === 'limoncello'
        ? t('encounters.liveBannerRare', { name: catName })
        : t('encounters.liveBannerDaily', { name: catName });
    queueMicrotask(() => {
      setLiveEncounterBanner(banner);
      setFoundCatModal(hit.catId);
    });
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    if (voiceGuidance) {
      speakTurnCueNative(t('encounters.foundTitle', { name: catName }), i18n.language || 'en-US');
    }
    const timer = setTimeout(() => setLiveEncounterBanner(''), 25000);
    return () => clearTimeout(timer);
  }, [
    liveExplore,
    livePaused,
    livePosition,
    dailyCatSpawns,
    addCatEncounter,
    voiceGuidance,
    i18n.language,
    t,
  ]);

  useEffect(() => {
    if (!liveExplore) return;
    void updateLiveActivity({
      distanceKm: liveDistanceKm,
      elapsedSeconds: elapsedSec,
      nextCue: navStatus?.nextCue
        ? `${navStatus.nextCue.name} · ${formatCueDistance(navStatus.nextCue.distanceMeters)}`
        : activeLiveRoute?.name || t('activities.liveExplore'),
      isPaused: livePaused,
      encounterBanner: liveEncounterBanner || undefined,
    });
  }, [
    liveExplore,
    liveDistanceKm,
    elapsedSec,
    navStatus,
    livePaused,
    activeLiveRoute,
    liveEncounterBanner,
    t,
  ]);

  // Offline voice + haptic turn guidance (works while iPhone screen is locked)
  useEffect(() => {
    if (!voiceGuidance || !liveExplore || livePaused || !navStatus?.nextCue) return;
    const { cueIndex, name, distanceMeters } = navStatus.nextCue;
    if (distanceMeters <= 20) {
      const key = `${cueIndex}:now`;
      if (!announcedRef.current.has(key)) {
        announcedRef.current.add(key);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        speakTurnCueNative(name, i18n.language || 'en-US');
      }
    } else if (distanceMeters <= 65) {
      const key = `${cueIndex}:approach`;
      if (!announcedRef.current.has(key)) {
        announcedRef.current.add(key);
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        speakTurnCueNative(
          t('live.voiceInDistance', { distance: formatCueDistance(distanceMeters), cue: name }),
          i18n.language || 'en-US',
        );
      }
    }
  }, [voiceGuidance, liveExplore, livePaused, navStatus, i18n.language, t]);

  const stopLiveTrackIfActive = async () => {
    if (liveTrack) {
      await revokeLiveTrackSession(liveTrack.token);
      setLiveTrack(null);
    }
  };

  const handleRecord = async () => {
    if (isStarting) return;
    setIsStarting(true);
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setFogMode(true);
      setLivePaused(false);
      setIsFinishOpen(false);
      const ok = await startBackgroundGps();
      if (!ok) {
        showToast(t('mobile.gpsRequiredToRecord'), 'error');
        return;
      }
      setLiveExplore(true);
      await startLiveActivity(activeLiveRoute?.name || t('activities.liveExplore'));
    } finally {
      setIsStarting(false);
    }
  };

  const handleRequestStop = () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setLivePaused(true);
    const dateStr = new Date().toLocaleDateString(i18n.language || 'en-US', {
      month: 'short',
      day: 'numeric',
    });
    setSaveTitle(activeLiveRoute?.name || t('live.defaultActivityName', { date: dateStr }));
    setSaveSport(sportMode);
    setIsFinishOpen(true);
  };

  const handleCancelStop = () => {
    setIsFinishOpen(false);
    if (liveExplore) setLivePaused(false);
  };

  const handleDiscard = () => {
    Alert.alert(t('live.discard'), t('mobile.discardConfirm'), [
      { text: t('draw.cancel'), style: 'cancel' },
      {
        text: t('live.discard'),
        style: 'destructive',
        onPress: async () => {
          setIsDiscarding(true);
          try {
            setIsFinishOpen(false);
            clearLiveSession();
            setElapsedSec(0);
            await stopLiveTrackIfActive();
            await stopBackgroundGps();
            await endLiveActivity();
            await clearActiveSession().catch(() => {});
            showToast(t('mobile.discarded'), 'info');
          } finally {
            setIsDiscarding(false);
          }
        },
      },
    ]);
  };

  const handleSave = async () => {
    if (liveTrail.length < 2 || isSaving) return;
    setIsSaving(true);
    try {
      const raw: [number, number][] = liveTrail.map((p) => [p.lng, p.lat]);
      const nowIso = new Date().toISOString();
      const activity: LocalActivity = {
        id: `live-${Date.now()}`,
        name: saveTitle.trim() || t('live.defaultActivityName', { date: nowIso.slice(0, 10) }),
        sport: saveSport,
        coordinates: simplifyCoordinates(raw),
        importedAt: liveStartedAt || nowIso,
        syncStatus: 'pending',
      };

      await saveLocalActivities([activity], 'pending');
      prependActivity(activity);
      await clearActiveSession().catch(() => {});
      await stopLiveTrackIfActive();
      await stopBackgroundGps();
      await endLiveActivity();
      clearLiveSession();
      setElapsedSec(0);
      setIsFinishOpen(false);

      void Promise.resolve(computeNewActivitiesImpact([activity], [activity, ...activities]))
        .then((summary) => {
          if (summary) setSyncSummary(summary);
        })
        .catch(() => {});

      if (user) {
        const { remainingCount } = await syncPendingActivitiesToCloud();
        setPendingSyncCount(remainingCount);
        if (remainingCount === 0) {
          useMobileStore.getState().setLastCloudSyncAt(new Date().toISOString());
        }
        showToast(
          remainingCount === 0 ? t('mobile.savedAndSynced') : t('mobile.savedOffline'),
          'success',
        );
      } else {
        const pending = await loadPendingActivities();
        setPendingSyncCount(pending.length);
        showToast(t('mobile.savedOffline'), 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('mobile.saveError'), 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRecalculateRoute = async () => {
    if (!activeLiveRoute || !livePosition || isRecalculating) return;
    const dest =
      activeLiveRoute.destination ?? activeLiveRoute.path[activeLiveRoute.path.length - 1];
    if (!dest) return;
    setIsRecalculating(true);
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      const next = await generateNavigationRoute({
        start: { lat: livePosition.lat, lng: livePosition.lng },
        destination: dest,
        sport: activeLiveRoute.sport ?? sportMode,
      });
      setActiveLiveRoute({
        name: activeLiveRoute.name || next.name,
        path: next.path,
        distanceKm: next.distanceKm,
        destination: dest,
        sport: activeLiveRoute.sport ?? sportMode,
      });
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(t('live.recalculated'), 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('live.recalculateError'), 'error');
    } finally {
      setIsRecalculating(false);
    }
  };

  const handleExportGpx = async () => {
    if (liveTrail.length < 2 || isExporting) return;
    setIsExporting(true);
    try {
      await shareRecordedGpx(liveTrail, {
        name: saveTitle.trim() || 'Rotas activity',
        sport: saveSport,
        startedAt: liveStartedAt || undefined,
        appendAppName: appendAppNameToStrava,
      });
      showToast(t('mobile.gpxReady'), 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('mobile.gpxError'), 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const paceOrSpeed = useMemo(() => {
    if (liveDistanceKm < 0.02 || elapsedSec < 5) return '—';
    if (saveSport === 'bike') return `${(liveDistanceKm / (elapsedSec / 3600)).toFixed(1)} km/h`;
    const minPerKm = elapsedSec / 60 / liveDistanceKm;
    const m = Math.floor(minPerKm);
    const s = Math.round((minPerKm - m) * 60);
    return `${m}:${String(s).padStart(2, '0')} /km`;
  }, [liveDistanceKm, elapsedSec, saveSport]);

  const hasUnsaved = !liveExplore && liveTrail.length >= 2 && !isFinishOpen;

  return (
    <View style={styles.root}>
      <RotasMap
        ref={mapRef}
        fogEnabled={fogMode}
        activities={activities}
        catSpawns={dailyCatSpawns}
        onCatSpawnPress={(spawn) => {
          void Haptics.selectionAsync();
          const name = spawn.catId === 'limoncello' ? 'Limoncello' : 'Cappuccino';
          showToast(
            spawn.catId === 'limoncello'
              ? t('encounters.markerHintRare', { name })
              : t('encounters.markerHintDaily', { name }),
            'info',
          );
        }}
        liveTrail={liveTrail}
        livePosition={livePosition}
        deviceHeading={deviceHeading}
        compassMode={compassMode}
        onBearingChange={setMapBearing}
        centerCoord={
          livePosition
            ? [livePosition.lng, livePosition.lat]
            : (lastKnownCenter ?? [2.1686, 41.3874])
        }
        initialZoom={14.5}
        completedRoute={
          liveExplore && activeLiveRoute && navStatus
            ? activeLiveRoute.path.slice(0, navStatus.snappedIdx + 1)
            : []
        }
        activeRoute={
          liveExplore && activeLiveRoute && navStatus
            ? activeLiveRoute.path.slice(navStatus.snappedIdx)
            : activeLiveRoute?.path || []
        }
        focusTarget={focusTarget}
        isLiveRecording={liveExplore}
      />

      {/* Full-bleed warm peach "Recording paused" banner (Komoot style) */}
      {liveExplore && livePaused && (
        <SafeAreaView style={styles.pausedBannerWrap} edges={['top']}>
          <View style={styles.pausedBanner}>
            <View style={styles.pausedIconBox}>
              <Ionicons name="pause" size={13} color="#1c1917" />
            </View>
            <Text style={styles.pausedBannerText}>{t('liveTrack.pausedBanner')}</Text>
          </View>
        </SafeAreaView>
      )}

      {/* Active navigation turn-by-turn banner */}
      {activeLiveRoute && (
        <SafeAreaView
          style={[styles.navBannerWrap, liveExplore && livePaused && { top: 52 }]}
          edges={['top']}
          pointerEvents="box-none"
        >
          <View style={[styles.navBanner, navStatus?.isOffRoute && { backgroundColor: '#d97706' }]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.navTitle} numberOfLines={1}>
                {navStatus?.isOffRoute
                  ? t('live.offRoute')
                  : navStatus?.nextCue
                    ? `${navStatus.nextCue.name} · ${formatCueDistance(navStatus.nextCue.distanceMeters)}`
                    : activeLiveRoute.name || t('sidebar.customRoute')}
              </Text>
              <Text style={styles.navSub} numberOfLines={1}>
                {navStatus
                  ? `${navStatus.remainingKm.toFixed(1)} km ${t('live.left')}`
                  : t('live.waitingGps')}
              </Text>
            </View>
            <Pressable
              onPress={() => void handleRecalculateRoute()}
              disabled={isRecalculating || !livePosition}
              style={[styles.recalcBtn, navStatus?.isOffRoute && styles.recalcBtnProminent]}
              hitSlop={6}
            >
              {isRecalculating ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <>
                  <Ionicons name="refresh" size={15} color="#ffffff" />
                  {navStatus?.isOffRoute && (
                    <Text style={styles.recalcBtnText}>{t('live.recalculate')}</Text>
                  )}
                </>
              )}
            </Pressable>
            <Pressable
              onPress={() => setVoiceGuidance(!voiceGuidance)}
              style={styles.closeRouteBtn}
              hitSlop={6}
            >
              <Ionicons
                name={voiceGuidance ? 'volume-high' : 'volume-mute'}
                size={16}
                color="#ffffff"
              />
            </Pressable>
            <Pressable
              onPress={() => setActiveLiveRoute(null)}
              style={styles.closeRouteBtn}
              hitSlop={6}
            >
              <Ionicons name="close" size={16} color="#ffffff" />
            </Pressable>
          </View>
        </SafeAreaView>
      )}

      {/* Right-side vertical Liquid Glass floating map controls (top-right, clears top banners & bottom card) */}
      <SafeAreaView
        style={[
          styles.topRight,
          activeLiveRoute
            ? { top: liveExplore && livePaused ? 124 : 78 }
            : liveExplore && livePaused
              ? { top: 56 }
              : null,
        ]}
        edges={['top']}
        pointerEvents="box-none"
      >
        <GlassStack spacing={10} style={styles.rightControlsInner}>
          {!liveExplore && (
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setIsLibraryOpen(true);
              }}
              accessibilityLabel={t('library.title')}
            >
              <GlassSurface
                isInteractive
                fallbackColor="rgba(255,255,255,0.94)"
                style={styles.glassCircleBtn}
              >
                <Ionicons name="time-outline" size={21} color="#1c1917" />
              </GlassSurface>
            </Pressable>
          )}

          {liveExplore && (
            <Pressable
              onPress={() => {
                void Haptics.selectionAsync();
                setIsLiveTrackOpen(true);
              }}
              accessibilityLabel={t('liveTrack.title')}
            >
              <GlassSurface
                isInteractive
                tintColor={liveTrack ? '#4a6b46' : undefined}
                fallbackColor={liveTrack ? '#4a6b46' : 'rgba(255,255,255,0.94)'}
                style={styles.glassCircleBtn}
              >
                <Ionicons
                  name="radio-outline"
                  size={21}
                  color={liveTrack ? '#ffffff' : '#1c1917'}
                />
              </GlassSurface>
            </Pressable>
          )}

          <CompassButton
            mode={compassMode}
            mapBearing={mapBearing}
            onPress={handleCompassPress}
            accessibilityLabel={t('map.compass')}
          />

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              setIsLayersOpen(true);
            }}
            accessibilityLabel={t('mobile.layersTitle')}
          >
            <GlassSurface
              isInteractive
              fallbackColor="rgba(255,255,255,0.94)"
              style={styles.glassCircleBtn}
            >
              <Ionicons name="layers-outline" size={21} color="#1c1917" />
            </GlassSurface>
          </Pressable>
        </GlassStack>
      </SafeAreaView>

      {/* Bottom-right thumb-zone Locate Me button (always 12px cleanly above Record card) */}
      <Pressable
        onPress={handleLocateMe}
        disabled={isLocating}
        accessibilityLabel={t('map.locateMe')}
        style={[styles.locateFab, { bottom: (liveExplore ? 24 : 98) + cardHeight + 12 }]}
      >
        <GlassSurface
          isInteractive
          fallbackColor="rgba(255,255,255,0.94)"
          style={styles.glassCircleBtn}
        >
          {isLocating ? (
            <ActivityIndicator size="small" color="#4a6b46" />
          ) : (
            <Ionicons name="locate" size={21} color="#1c1917" />
          )}
        </GlassSurface>
      </Pressable>

      {/* Komoot-inspired warm cream recording card (drops to bottom: 24 while tab bar is hidden during recording) */}
      <View
        style={[styles.card, liveExplore && styles.cardRecording]}
        onLayout={(e) => setCardHeight(Math.round(e.nativeEvent.layout.height))}
      >
        {liveExplore ? (
          <>
            <View style={styles.statsHeader}>
              <View>
                <View style={styles.timerRow}>
                  <Text style={styles.timerText}>{formatDuration(elapsedSec)}</Text>
                  <Ionicons
                    name={
                      sportMode === 'bike' ? 'bicycle' : sportMode === 'run' ? 'fitness' : 'walk'
                    }
                    size={22}
                    color="#1c1917"
                    style={styles.sportIcon}
                  />
                </View>
                <Text style={styles.subtitleText}>{t('liveTrack.timeInMotion')}</Text>
              </View>
              <View style={styles.distanceBlock}>
                <Text style={styles.distanceValue}>{liveDistanceKm.toFixed(2)} km</Text>
                {liveTrack && (
                  <Pressable onPress={() => setIsLiveTrackOpen(true)} style={styles.liveShareChip}>
                    <View style={styles.liveShareDot} />
                    <Text style={styles.liveShareText}>{t('liveTrack.liveNow')}</Text>
                  </Pressable>
                )}
              </View>
            </View>

            <View style={styles.pillBtnRow}>
              <Pressable
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setLivePaused(!livePaused);
                }}
                style={styles.olivePillBtn}
              >
                <Ionicons name={livePaused ? 'play' : 'pause'} size={18} color="#ffffff" />
                <Text style={styles.pillBtnText}>
                  {livePaused ? t('live.resume') : t('live.pause')}
                </Text>
              </Pressable>

              <Pressable onPress={handleRequestStop} style={styles.orangePillBtn}>
                <View style={styles.stopSquare} />
                <Text style={styles.pillBtnText}>{t('liveTrack.end')}</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <View style={{ gap: 10 }}>
            {showSportPicker && (
              <SportSegmentedBar
                sport={sportMode}
                onSelect={(sp) => {
                  setSportMode(sp);
                  setShowSportPicker(false);
                }}
              />
            )}
            <View style={styles.idleBarRow}>
              <SportTriggerPill
                sport={sportMode}
                open={showSportPicker}
                showLabel
                onPress={() => setShowSportPicker((v) => !v)}
              />

              <AsyncButton
                label={hasUnsaved ? t('live.resume') : t('live.start')}
                loading={isStarting}
                onPress={handleRecord}
                style={styles.startPillBtn}
                textStyle={styles.pillBtnText}
                icon={<Ionicons name="play" size={17} color="#ffffff" />}
              />
            </View>
          </View>
        )}
      </View>

      {/* Stop Confirmation & Summary Native iOS Sheet */}
      <Modal
        visible={isFinishOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={handleCancelStop}
      >
        <SafeAreaView style={styles.sheetContainer} edges={['top', 'bottom']}>
          <View style={styles.sheetHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.modalTitle}>{t('live.finishConfirmTitle')}</Text>
              <Text style={styles.modalSub}>{t('live.finishConfirmSubtitle')}</Text>
            </View>
            <Pressable onPress={handleCancelStop} style={styles.sheetCloseBtn} hitSlop={8}>
              <Ionicons name="close" size={18} color="#1c1917" />
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={styles.sheetContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            bounces={false}
          >
            <View style={styles.summaryGrid}>
              <View style={styles.summaryCell}>
                <Text style={styles.summaryVal}>{liveDistanceKm.toFixed(2)}</Text>
                <Text style={styles.summaryLbl}>{t('live.summaryDistance')}</Text>
              </View>
              <View style={styles.summaryCell}>
                <Text style={styles.summaryVal}>{formatDuration(elapsedSec)}</Text>
                <Text style={styles.summaryLbl}>{t('live.summaryDuration')}</Text>
              </View>
              <View style={styles.summaryCell}>
                <Text style={[styles.summaryVal, { color: '#4a6b46' }]}>{paceOrSpeed}</Text>
                <Text style={styles.summaryLbl}>
                  {saveSport === 'bike' ? t('live.summarySpeed') : t('live.summaryPace')}
                </Text>
              </View>
            </View>

            <TextInput
              value={saveTitle}
              onChangeText={setSaveTitle}
              placeholder={t('live.activityNamePlaceholder')}
              returnKeyType="done"
              style={styles.input}
            />

            <View style={styles.sportSwitch}>
              {(
                [
                  { id: 'walk' as const, label: t('sidebar.sport.walk') },
                  { id: 'run' as const, label: t('sidebar.sport.run') },
                  { id: 'bike' as const, label: t('sidebar.sport.bike') },
                ] as const
              ).map((opt) => (
                <Pressable
                  key={opt.id}
                  onPress={() => setSaveSport(opt.id)}
                  style={[styles.sportChoice, saveSport === opt.id && styles.sportChoiceActive]}
                >
                  <Text style={styles.sportChoiceText}>{opt.label}</Text>
                </Pressable>
              ))}
            </View>

            <AsyncButton
              label={t('live.saveActivity')}
              loading={isSaving}
              loadingLabel={t('live.saving')}
              disabled={liveTrail.length < 2}
              onPress={handleSave}
              style={styles.saveBtn}
              textStyle={styles.saveBtnText}
            />

            <AsyncButton
              label={t('live.exportGpx')}
              loading={isExporting}
              disabled={liveTrail.length < 2}
              onPress={handleExportGpx}
              style={styles.gpxBtn}
              textStyle={styles.gpxBtnText}
              spinnerColor="#1f2937"
            />

            <View style={styles.modalBtnRow}>
              <Pressable
                onPress={handleCancelStop}
                style={[styles.modalBtn, { backgroundColor: '#eae6dc' }]}
              >
                <Text style={styles.modalBtnDarkText}>{t('draw.cancel')}</Text>
              </Pressable>
              <AsyncButton
                label={t('live.discard')}
                loading={isDiscarding}
                onPress={handleDiscard}
                style={[styles.modalBtn, { backgroundColor: '#fef2f2' }]}
                textStyle={[styles.modalBtnDarkText, { color: '#b91c1c' }]}
                spinnerColor="#b91c1c"
              />
            </View>
          </ScrollView>
        </SafeAreaView>
      </Modal>

      <LiveTrackingModal visible={isLiveTrackOpen} onClose={() => setIsLiveTrackOpen(false)} />
      <LibrarySheet
        visible={isLibraryOpen}
        initialTab="recorded"
        onClose={() => setIsLibraryOpen(false)}
      />
      <LayersSheet visible={isLayersOpen} onClose={() => setIsLayersOpen(false)} />
      <SyncSummaryModal
        visible={syncSummary !== null}
        summary={syncSummary}
        onClose={() => setSyncSummary(null)}
        onViewProgress={() => {
          setSyncSummary(null);
          router.push('/(tabs)/analytics' as Href);
        }}
      />

      <CatEncounterModal
        visible={foundCatModal !== null}
        catId={foundCatModal}
        totalCount={catEncounters.length}
        onClose={() => setFoundCatModal(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f6f4ee' },
  pausedBannerWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: '#fde8d8',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(234, 88, 12, 0.2)',
    zIndex: 20,
  },
  pausedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  pausedIconBox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#1c1917',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pausedBannerText: { fontSize: 15, fontWeight: '700', color: '#1c1917' },
  navBannerWrap: {
    position: 'absolute',
    top: 8,
    left: 12,
    right: 12,
    zIndex: 15,
  },
  navBanner: {
    backgroundColor: 'rgba(28, 25, 23, 0.94)',
    borderRadius: 18,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  navTitle: { color: '#ffffff', fontSize: 14, fontWeight: '800' },
  navSub: { color: '#d6d3d1', fontSize: 12, marginTop: 2 },
  closeRouteBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  recalcBtn: {
    minWidth: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.18)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 8,
  },
  recalcBtnProminent: {
    backgroundColor: '#1c1917',
    paddingHorizontal: 12,
  },
  recalcBtnText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  topRight: {
    position: 'absolute',
    top: 8,
    right: 14,
    zIndex: 10,
  },
  locateFab: {
    position: 'absolute',
    right: 14,
    zIndex: 10,
  },
  rightControlsInner: {
    gap: 10,
    alignItems: 'center',
  },
  glassCircleBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  card: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 98,
    backgroundColor: '#f6f4ee',
    borderRadius: 26,
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 16,
    gap: 14,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  cardRecording: {
    bottom: 28,
  },
  statsHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  timerRow: { flexDirection: 'row', alignItems: 'center' },
  timerText: {
    fontSize: 32,
    fontWeight: '800',
    color: '#1c1917',
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  sportIcon: { marginLeft: 10 },
  subtitleText: { fontSize: 13, color: '#57534e', marginTop: 2 },
  distanceBlock: { alignItems: 'flex-end', gap: 6 },
  distanceValue: {
    fontSize: 20,
    fontWeight: '800',
    color: '#1c1917',
    fontVariant: ['tabular-nums'],
  },
  liveShareChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#e5efe4',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  liveShareDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: '#4a6b46' },
  liveShareText: { fontSize: 11, fontWeight: '700', color: '#4a6b46' },
  idleBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  sportSegGroup: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: '#eae6dc',
    borderRadius: 999,
    padding: 3,
    gap: 2,
  },
  sportSegBtn: {
    flex: 1,
    height: 44,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 4,
  },
  sportSegBtnActive: {
    backgroundColor: '#36492b',
  },
  sportSegLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#36492b',
  },
  sportSegLabelActive: {
    color: '#ffffff',
  },
  startPillBtn: {
    height: 50,
    paddingHorizontal: 20,
    borderRadius: 999,
    backgroundColor: '#4a6b46',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pillBtnRow: { flexDirection: 'row', gap: 10 },
  olivePillBtn: {
    flex: 1,
    height: 50,
    borderRadius: 999,
    backgroundColor: '#4a6b46',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  orangePillBtn: {
    flex: 1,
    height: 50,
    borderRadius: 999,
    backgroundColor: '#ea580c',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  stopSquare: {
    width: 14,
    height: 14,
    borderRadius: 3,
    backgroundColor: '#ffffff',
  },
  pillBtnText: { color: '#ffffff', fontSize: 16, fontWeight: '700' },
  sheetContainer: {
    flex: 1,
    backgroundColor: '#f6f4ee',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 12,
    gap: 12,
  },
  sheetCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetContent: {
    paddingHorizontal: 20,
    paddingBottom: 32,
    gap: 14,
  },
  modalTitle: { fontSize: 20, fontWeight: '800', color: '#1c1917' },
  modalSub: { fontSize: 13, color: '#57534e', marginTop: 3 },
  summaryGrid: {
    flexDirection: 'row',
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 12,
  },
  summaryCell: { flex: 1, alignItems: 'center' },
  summaryVal: { fontSize: 16, fontWeight: '800', color: '#1c1917', fontVariant: ['tabular-nums'] },
  summaryLbl: { fontSize: 10, fontWeight: '700', color: '#57534e', marginTop: 2 },
  input: {
    height: 44,
    borderRadius: 12,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e5e0d5',
    paddingHorizontal: 12,
    fontSize: 14,
    fontWeight: '600',
    color: '#1c1917',
  },
  sportSwitch: {
    flexDirection: 'row',
    backgroundColor: '#eae6dc',
    borderRadius: 12,
    padding: 4,
    gap: 4,
  },
  sportChoice: {
    flex: 1,
    height: 38,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sportChoiceActive: { backgroundColor: '#ffffff' },
  sportChoiceText: { fontSize: 13, fontWeight: '700', color: '#1c1917' },
  saveBtn: {
    height: 48,
    borderRadius: 999,
    backgroundColor: '#4a6b46',
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  gpxBtn: {
    height: 46,
    borderRadius: 999,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e5e0d5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gpxBtnText: { color: '#1c1917', fontSize: 14, fontWeight: '700' },
  modalBtnRow: { flexDirection: 'row', gap: 8 },
  modalBtn: {
    flex: 1,
    height: 44,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBtnDarkText: { fontSize: 14, fontWeight: '700', color: '#1c1917' },
});
