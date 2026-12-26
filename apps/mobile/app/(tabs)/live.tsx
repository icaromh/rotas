import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import {
  computeLiveNavStatus,
  extractTurnWaypoints,
  formatCueDistance,
  simplifyCoordinates,
  type LocalActivity,
} from '@rotas/core';
import { RotasMap, type FocusTarget } from '../../src/map/RotasMap';
import { useMobileStore } from '../../src/store/useMobileStore';
import { AsyncButton } from '../../src/components/AsyncButton';
import { LayersSheet } from '../../src/components/LayersSheet';
import {
  getCurrentFix,
  speakTurnCueNative,
  startBackgroundGps,
  stopBackgroundGps,
} from '../../src/location/backgroundGps';
import {
  clearActiveSession,
  loadActiveSession,
  loadPendingActivities,
  saveLocalActivities,
} from '../../src/storage/db';
import { syncPendingActivitiesToCloud } from '../../src/api/client';
import { shareRecordedGpx } from '../../src/utils/stravaGpx';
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
  const user = useMobileStore((s) => s.user);
  const sportMode = useMobileStore((s) => s.sportMode);
  const fogMode = useMobileStore((s) => s.fogMode);
  const setFogMode = useMobileStore((s) => s.setFogMode);
  const voiceGuidance = useMobileStore((s) => s.voiceGuidance);
  const setVoiceGuidance = useMobileStore((s) => s.setVoiceGuidance);
  const activities = useMobileStore((s) => s.activities);
  const prependActivity = useMobileStore((s) => s.prependActivity);
  const pendingSyncCount = useMobileStore((s) => s.pendingSyncCount);
  const setPendingSyncCount = useMobileStore((s) => s.setPendingSyncCount);

  const liveExplore = useMobileStore((s) => s.liveExplore);
  const setLiveExplore = useMobileStore((s) => s.setLiveExplore);
  const livePaused = useMobileStore((s) => s.livePaused);
  const setLivePaused = useMobileStore((s) => s.setLivePaused);
  const livePosition = useMobileStore((s) => s.livePosition);
  const setLivePosition = useMobileStore((s) => s.setLivePosition);
  const liveTrail = useMobileStore((s) => s.liveTrail);
  const liveStartedAt = useMobileStore((s) => s.liveStartedAt);
  const liveDistanceKm = useMobileStore((s) => s.liveDistanceKm);
  const restoreLiveSession = useMobileStore((s) => s.restoreLiveSession);
  const clearLiveSession = useMobileStore((s) => s.clearLiveSession);
  const activeLiveRoute = useMobileStore((s) => s.activeLiveRoute);
  const setActiveLiveRoute = useMobileStore((s) => s.setActiveLiveRoute);
  const showToast = useMobileStore((s) => s.showToast);

  const [elapsedSec, setElapsedSec] = useState(0);
  const [isFinishOpen, setIsFinishOpen] = useState(false);
  const [saveTitle, setSaveTitle] = useState('');
  const [saveSport, setSaveSport] = useState<'bike' | 'walk'>(sportMode);
  const [isSaving, setIsSaving] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const [isLayersOpen, setIsLayersOpen] = useState(false);
  const [focusTarget, setFocusTarget] = useState<FocusTarget | null>(null);

  // Immediately center map on GPS when entering the Live tab
  useEffect(() => {
    let cancelled = false;
    void getCurrentFix().then((fix) => {
      if (cancelled || !fix) return;
      setLivePosition(fix);
      setFocusTarget({ lat: fix.lat, lng: fix.lng, zoom: 16.5, nonce: Date.now() });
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
        zoom: liveExplore ? 17 : 16.5,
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

  // Elapsed timer + iOS Live Activity updates
  useEffect(() => {
    if (!liveExplore || livePaused) return;
    const id = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [liveExplore, livePaused]);

  const routeCues = useMemo(
    () => (activeLiveRoute ? extractTurnWaypoints(activeLiveRoute.path) : []),
    [activeLiveRoute]
  );

  const navStatus = useMemo(() => {
    if (!activeLiveRoute || !livePosition) return null;
    const status = computeLiveNavStatus(
      livePosition,
      activeLiveRoute.path,
      routeCues,
      lastProgressIdxRef.current
    );
    if (status) lastProgressIdxRef.current = status.snappedIdx;
    return status;
  }, [activeLiveRoute, livePosition, routeCues]);

  useEffect(() => {
    if (!liveExplore) return;
    void updateLiveActivity({
      distanceKm: liveDistanceKm,
      elapsedSeconds: elapsedSec,
      nextCue: navStatus?.nextCue
        ? `${navStatus.nextCue.name} · ${formatCueDistance(navStatus.nextCue.distanceMeters)}`
        : activeLiveRoute?.name || t('activities.liveExplore'),
      isPaused: livePaused,
    });
  }, [liveExplore, liveDistanceKm, elapsedSec, navStatus, livePaused, activeLiveRoute, t]);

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
          i18n.language || 'en-US'
        );
      }
    }
  }, [voiceGuidance, liveExplore, livePaused, navStatus, i18n.language, t]);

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
      await stopBackgroundGps();
      await endLiveActivity();
      clearLiveSession();
      setElapsedSec(0);
      setIsFinishOpen(false);

      if (user) {
        const { remainingCount } = await syncPendingActivitiesToCloud();
        setPendingSyncCount(remainingCount);
        showToast(
          remainingCount === 0 ? t('mobile.savedAndSynced') : t('mobile.savedOffline'),
          'success'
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

  const handleExportGpx = async () => {
    if (liveTrail.length < 2 || isExporting) return;
    setIsExporting(true);
    try {
      await shareRecordedGpx(liveTrail, {
        name: saveTitle.trim() || 'Rotas Activity',
        sport: saveSport,
        startedAt: liveStartedAt || undefined,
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
        fogEnabled={fogMode}
        activities={activities}
        liveTrail={liveTrail}
        livePosition={livePosition}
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

      {/* GPS Re-center Button (visible in both Idle and Recording modes) */}
      <Pressable
        onPress={handleLocateMe}
        disabled={isLocating}
        style={[
          styles.locateBtn,
          { bottom: liveExplore ? 148 : 104 },
        ]}
        accessibilityLabel={t('map.locateMe')}
      >
        {isLocating ? (
          <ActivityIndicator size="small" color="#4a6b46" />
        ) : (
          <Ionicons name="locate" size={20} color="#1f2937" />
        )}
      </Pressable>

      {/* Top Safe-Area Controls */}
      <SafeAreaView style={styles.topBar} edges={['top']}>
        <View style={styles.topRow}>
          {activeLiveRoute && (
            <Pressable
              onPress={() => setVoiceGuidance(!voiceGuidance)}
              style={[styles.roundBtn, voiceGuidance && { backgroundColor: '#111827' }]}
            >
              <Ionicons
                name={voiceGuidance ? 'volume-high' : 'volume-mute'}
                size={18}
                color={voiceGuidance ? '#ffffff' : '#6b7280'}
              />
            </Pressable>
          )}
          <Pressable
            onPress={() => setIsLayersOpen(true)}
            style={styles.roundBtn}
            accessibilityLabel="Layers"
          >
            <Ionicons name="layers-outline" size={18} color="#374151" />
          </Pressable>
          <Pressable
            onPress={() => setFogMode(!fogMode)}
            style={[styles.pillBtn, fogMode && { backgroundColor: '#4a6b46' }]}
          >
            <Ionicons name="cloud-outline" size={16} color={fogMode ? '#ffffff' : '#374151'} />
            <Text style={[styles.pillText, fogMode && { color: '#ffffff' }]}>
              {t('activities.fogOfWar')}
            </Text>
          </Pressable>
        </View>

        {activeLiveRoute && (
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
            <Pressable onPress={() => setActiveLiveRoute(null)} style={styles.closeRouteBtn}>
              <Ionicons name="close" size={16} color="#ffffff" />
            </Pressable>
          </View>
        )}
      </SafeAreaView>

      {/* Bottom Live HUD */}
      <View style={styles.hud}>
        {liveExplore ? (
          <>
            <View style={styles.hudStatsRow}>
              <View style={styles.recBadge}>
                <View style={[styles.dot, { backgroundColor: livePaused ? '#f59e0b' : '#10b981' }]} />
                <Text style={styles.recLabel}>
                  {livePaused ? t('live.paused') : t('live.recording')}
                </Text>
              </View>
              <Text style={styles.statsText}>
                {liveDistanceKm.toFixed(2)} km | {formatDuration(elapsedSec)}
              </Text>
            </View>
            <View style={styles.hudBtnRow}>
              <Pressable
                onPress={() => setLivePaused(!livePaused)}
                style={[styles.hudBtn, { backgroundColor: '#f3f4f6' }]}
              >
                <Text style={styles.hudBtnDarkText}>
                  {livePaused ? t('live.resume') : t('live.pause')}
                </Text>
              </Pressable>
              <Pressable
                onPress={handleRequestStop}
                style={[styles.hudBtn, { backgroundColor: '#dc2626' }]}
              >
                <Text style={styles.hudBtnLightText}>{t('sidebar.actions.stop')}</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <View style={styles.idleRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.idleTitle}>
                {hasUnsaved ? t('live.recoverSession') : t('activities.liveExplore')}
              </Text>
              <Text style={styles.idleSub} numberOfLines={1}>
                {hasUnsaved
                  ? `${liveDistanceKm.toFixed(2)} km · ${t('live.unsavedWalkHint')}`
                  : pendingSyncCount > 0
                    ? t('live.pendingSyncCount', { count: pendingSyncCount })
                    : t('live.recordOfflineHint')}
              </Text>
            </View>
            <AsyncButton
              label={hasUnsaved ? t('live.resume') : t('live.start')}
              loading={isStarting}
              onPress={handleRecord}
              style={styles.recordBtn}
              textStyle={styles.recordBtnText}
            />
          </View>
        )}
      </View>

      {/* Stop Confirmation & Summary Modal */}
      <Modal visible={isFinishOpen} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{t('live.finishConfirmTitle')}</Text>
            <Text style={styles.modalSub}>{t('live.finishConfirmSubtitle')}</Text>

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
              style={styles.input}
            />

            <View style={styles.sportSwitch}>
              <Pressable
                onPress={() => setSaveSport('walk')}
                style={[styles.sportChoice, saveSport === 'walk' && styles.sportChoiceActive]}
              >
                <Text style={styles.sportChoiceText}>{t('sidebar.sport.walk')}</Text>
              </Pressable>
              <Pressable
                onPress={() => setSaveSport('bike')}
                style={[styles.sportChoice, saveSport === 'bike' && styles.sportChoiceActive]}
              >
                <Text style={styles.sportChoiceText}>{t('sidebar.sport.bike')}</Text>
              </Pressable>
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

            <View style={styles.hudBtnRow}>
              <Pressable onPress={handleCancelStop} style={[styles.hudBtn, { backgroundColor: '#f3f4f6' }]}>
                <Text style={styles.hudBtnDarkText}>{t('draw.cancel')}</Text>
              </Pressable>
              <AsyncButton
                label={t('live.discard')}
                loading={isDiscarding}
                onPress={handleDiscard}
                style={[styles.hudBtn, { backgroundColor: '#fef2f2' }]}
                textStyle={[styles.hudBtnDarkText, { color: '#b91c1c' }]}
                spinnerColor="#b91c1c"
              />
            </View>
          </View>
        </View>
      </Modal>

      <LayersSheet visible={isLayersOpen} onClose={() => setIsLayersOpen(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  topBar: { position: 'absolute', top: 8, left: 12, right: 12, gap: 8 },
  topRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  roundBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.95)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.95)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pillText: { fontSize: 12, fontWeight: '800', color: '#374151' },
  navBanner: {
    backgroundColor: 'rgba(17,24,39,0.95)',
    borderRadius: 16,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  navTitle: { color: '#ffffff', fontSize: 14, fontWeight: '800' },
  navSub: { color: '#d1d5db', fontSize: 12, marginTop: 2 },
  closeRouteBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  hud: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 20,
    backgroundColor: 'rgba(255,255,255,0.96)',
    borderRadius: 24,
    padding: 14,
    gap: 10,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 12,
    elevation: 6,
  },
  hudStatsRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  recBadge: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  recLabel: { fontSize: 11, fontWeight: '800', color: '#6b7280', textTransform: 'uppercase' },
  statsText: { fontSize: 14, fontWeight: '800', color: '#111827' },
  hudBtnRow: { flexDirection: 'row', gap: 8 },
  hudBtn: { flex: 1, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  hudBtnDarkText: { fontSize: 14, fontWeight: '800', color: '#1f2937' },
  hudBtnLightText: { fontSize: 14, fontWeight: '800', color: '#ffffff' },
  idleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  idleTitle: { fontSize: 14, fontWeight: '800', color: '#111827' },
  idleSub: { fontSize: 11, color: '#6b7280', marginTop: 2 },
  recordBtn: {
    height: 44,
    paddingHorizontal: 20,
    borderRadius: 12,
    backgroundColor: '#4a6b46',
    alignItems: 'center',
    justifyContent: 'center',
  },
  recordBtnText: { color: '#ffffff', fontSize: 14, fontWeight: '800' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
    padding: 12,
  },
  modalCard: {
    backgroundColor: '#ffffff',
    borderRadius: 24,
    padding: 18,
    gap: 12,
  },
  modalTitle: { fontSize: 18, fontWeight: '800', color: '#111827' },
  modalSub: { fontSize: 12, color: '#6b7280' },
  summaryGrid: {
    flexDirection: 'row',
    backgroundColor: '#f8f7f5',
    borderRadius: 16,
    padding: 12,
  },
  summaryCell: { flex: 1, alignItems: 'center' },
  summaryVal: { fontSize: 16, fontWeight: '800', color: '#111827' },
  summaryLbl: { fontSize: 10, fontWeight: '700', color: '#6b7280', marginTop: 2 },
  input: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    paddingHorizontal: 12,
    fontSize: 14,
    fontWeight: '600',
  },
  sportSwitch: {
    flexDirection: 'row',
    backgroundColor: '#f3f4f6',
    borderRadius: 12,
    padding: 4,
    gap: 4,
  },
  sportChoice: { flex: 1, height: 38, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  sportChoiceActive: { backgroundColor: '#ffffff' },
  sportChoiceText: { fontSize: 13, fontWeight: '700', color: '#111827' },
  saveBtn: {
    height: 44,
    borderRadius: 12,
    backgroundColor: '#4a6b46',
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: { color: '#ffffff', fontSize: 14, fontWeight: '800' },
  gpxBtn: {
    height: 44,
    borderRadius: 12,
    backgroundColor: '#f9fafb',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gpxBtnText: { color: '#1f2937', fontSize: 14, fontWeight: '700' },
  locateBtn: {
    position: 'absolute',
    right: 12,
    width: 44,
    height: 44,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.95)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 8,
    elevation: 4,
  },
});
