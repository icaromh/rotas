import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import pkg from '../../package.json';
import * as DocumentPicker from 'expo-document-picker';
import * as Haptics from 'expo-haptics';
import { File } from 'expo-file-system';
import { useRouter, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { parseActivityBytes } from '@rotas/core';
import { useMobileStore } from '../../src/store/useMobileStore';
import {
  computeNewActivitiesImpact,
  type ActivitySyncSummary,
} from '../../src/utils/cityProgressUpdater';
import { SyncSummaryModal } from '../../src/components/SyncSummaryModal';
import {
  loginWithEmail,
  logoutMobile,
  refreshAndCacheActivities,
  registerWithEmail,
  syncPendingActivitiesToCloud,
  uploadActivities,
} from '../../src/api/client';
import { clearCachedCities, clearLocalActivities, saveLocalActivities } from '../../src/storage/db';
import { clearCityStreetsTiles } from '../../modules/rotas-fog-tiles';
import { getLastRouteDebugSnapshot } from '../../src/routing/mobilePlanner';

function formatSyncTimestamp(iso: string | null, lang: string): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const diffMin = Math.floor((Date.now() - ms) / 60000);
  if (diffMin < 1) {
    return lang.startsWith('pt')
      ? 'agora mesmo'
      : lang.startsWith('es')
        ? 'ahora mismo'
        : 'just now';
  }
  try {
    return new Intl.DateTimeFormat(lang || 'en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleTimeString();
  }
}

const LANGUAGES = [
  { code: 'en-US', label: 'English' },
  { code: 'pt-BR', label: 'Português' },
  { code: 'es-ES', label: 'Español' },
];

const TRACK_COLORS = ['#f97316', '#ef4444', '#2563eb', '#16a34a', '#8b5cf6'];

type SettingsSubpage = 'routing' | 'map' | 'activities' | 'language' | 'about';

export default function SettingsScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const user = useMobileStore((s) => s.user);
  const setUser = useMobileStore((s) => s.setUser);
  const sportMode = useMobileStore((s) => s.sportMode);
  const setSportMode = useMobileStore((s) => s.setSportMode);
  const appendAppNameToStrava = useMobileStore((s) => s.appendAppNameToStrava);
  const setAppendAppNameToStrava = useMobileStore((s) => s.setAppendAppNameToStrava);
  const bufferMeters = useMobileStore((s) => s.bufferMeters);
  const setBufferMeters = useMobileStore((s) => s.setBufferMeters);
  const safetyPreference = useMobileStore((s) => s.safetyPreference);
  const setSafetyPreference = useMobileStore((s) => s.setSafetyPreference);
  const avoidCompleted = useMobileStore((s) => s.avoidCompleted);
  const setAvoidCompleted = useMobileStore((s) => s.setAvoidCompleted);
  const closeLoop = useMobileStore((s) => s.closeLoop);
  const setCloseLoop = useMobileStore((s) => s.setCloseLoop);
  const includeFootways = useMobileStore((s) => s.includeFootways);
  const setIncludeFootways = useMobileStore((s) => s.setIncludeFootways);
  const fogMode = useMobileStore((s) => s.fogMode);
  const setFogMode = useMobileStore((s) => s.setFogMode);
  const voiceGuidance = useMobileStore((s) => s.voiceGuidance);
  const setVoiceGuidance = useMobileStore((s) => s.setVoiceGuidance);
  const stravaColor = useMobileStore((s) => s.stravaColor);
  const setStravaColor = useMobileStore((s) => s.setStravaColor);
  const setLanguage = useMobileStore((s) => s.setLanguage);
  const activities = useMobileStore((s) => s.activities);
  const setActivities = useMobileStore((s) => s.setActivities);
  const pendingSyncCount = useMobileStore((s) => s.pendingSyncCount);
  const setPendingSyncCount = useMobileStore((s) => s.setPendingSyncCount);
  const lastCloudSyncAt = useMobileStore((s) => s.lastCloudSyncAt);
  const setLastCloudSyncAt = useMobileStore((s) => s.setLastCloudSyncAt);
  const clearRecentSearches = useMobileStore((s) => s.clearRecentSearches);
  const setCurrentCityBoundary = useMobileStore((s) => s.setCurrentCityBoundary);
  const showToast = useMobileStore((s) => s.showToast);

  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [clearCacheBusy, setClearCacheBusy] = useState(false);
  const [activeSubpage, setActiveSubpage] = useState<SettingsSubpage | null>(null);
  const [syncSummary, setSyncSummary] = useState<ActivitySyncSummary | null>(null);

  const passwordRef = useRef<any>(null);

  const handleAuthSubmit = async () => {
    Keyboard.dismiss();
    if (!email.trim() || !password) {
      Alert.alert(t('auth.signInTitle'), t('mobile.enterEmailPassword'));
      return;
    }
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setAuthBusy(true);
    try {
      const u =
        authMode === 'register'
          ? await registerWithEmail(name.trim(), email.trim(), password)
          : await loginWithEmail(email.trim(), password);
      setUser(u);
      await syncPendingActivitiesToCloud().catch(() => {});
      const cloud = await refreshAndCacheActivities().catch(() => activities);
      setActivities(cloud);
      setPendingSyncCount(0);
      setLastCloudSyncAt(new Date().toISOString());
      setPassword('');
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(t('mobile.signedInAs', { name: u.name || u.email }), 'success');
    } catch (err: any) {
      Alert.alert(t('auth.signInTitle'), err?.message || t('auth.genericError'));
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSyncNow = async () => {
    if (!user || syncBusy) return;
    setSyncBusy(true);
    try {
      const prevIds = new Set(activities.map((a) => a.id));
      const { remainingCount } = await syncPendingActivitiesToCloud();
      const refreshed = await refreshAndCacheActivities();
      setActivities(refreshed);
      setPendingSyncCount(remainingCount);
      setLastCloudSyncAt(new Date().toISOString());
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(t('mobile.syncedCount', { count: refreshed.length }), 'success');
      const newlyDownloaded = refreshed.filter((a) => !prevIds.has(a.id));
      if (newlyDownloaded.length > 0) {
        const summary = await computeNewActivitiesImpact(newlyDownloaded, refreshed).catch(
          () => null,
        );
        if (summary) setSyncSummary(summary);
      }
    } catch (err: any) {
      Alert.alert(t('mobile.syncCloud'), err?.message || t('mobile.syncFailed'));
    } finally {
      setSyncBusy(false);
    }
  };

  const handleImport = async () => {
    const res = await DocumentPicker.getDocumentAsync({
      multiple: true,
      copyToCacheDirectory: true,
    });
    if (res.canceled || !res.assets?.length) return;
    setImportBusy(true);
    try {
      const imported = [];
      for (const asset of res.assets) {
        const file = new File(asset.uri);
        const bytes = await file.bytes();
        imported.push(...parseActivityBytes(bytes, asset.name));
      }
      if (imported.length > 0) {
        await saveLocalActivities(imported, user ? 'pending' : 'synced');
        if (user) {
          try {
            await uploadActivities(imported);
            setLastCloudSyncAt(new Date().toISOString());
          } catch {
            // Kept marked as pending in local SQLite
          }
        }
        const merged = [...imported, ...activities];
        setActivities(merged);
        const summary = await computeNewActivitiesImpact(imported, merged).catch(() => null);
        if (summary) {
          setActiveSubpage(null);
          setSyncSummary(summary);
        } else {
          Alert.alert(
            t('activities.title'),
            t('activities.importSuccess', { count: imported.length }),
          );
        }
      } else {
        Alert.alert(t('activities.title'), t('activities.noTracksFound'));
      }
    } catch (err: any) {
      Alert.alert(t('activities.title'), err?.message || t('activities.importError'));
    } finally {
      setImportBusy(false);
    }
  };

  const handleLogout = () => {
    Alert.alert(t('auth.signOut'), t('mobile.signOutConfirm'), [
      { text: t('draw.cancel'), style: 'cancel' },
      {
        text: t('auth.signOut'),
        style: 'destructive',
        onPress: async () => {
          setLogoutBusy(true);
          try {
            await logoutMobile();
            setUser(null);
            showToast(t('mobile.signedOut'), 'info');
          } finally {
            setLogoutBusy(false);
          }
        },
      },
    ]);
  };

  const handleConfirmClearCache = () => {
    Alert.alert(t('mobile.clearCache'), t('mobile.clearCacheConfirm'), [
      { text: t('draw.cancel'), style: 'cancel' },
      {
        text: t('mobile.clearCache'),
        style: 'destructive',
        onPress: async () => {
          setClearCacheBusy(true);
          try {
            await clearCachedCities();
            await clearCityStreetsTiles().catch(() => {});
            clearRecentSearches();
            setCurrentCityBoundary(null);
            await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            showToast(t('mobile.cacheCleared'), 'success');
          } finally {
            setClearCacheBusy(false);
          }
        },
      },
    ]);
  };

  const handleConfirmClear = () => {
    Alert.alert(t('activities.clearAll'), t('mobile.clearConfirm'), [
      { text: t('draw.cancel'), style: 'cancel' },
      {
        text: t('activities.clearAll'),
        style: 'destructive',
        onPress: async () => {
          setClearBusy(true);
          try {
            await clearLocalActivities();
            setActivities([]);
            showToast(t('mobile.localCleared'), 'info');
          } finally {
            setClearBusy(false);
          }
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.h1}>{t('settings.title')}</Text>
        <Text style={styles.sub}>{t('settings.subtitle')}</Text>

        {/* 1. Account & Cloud Sync */}
        <View style={styles.card}>
          <Text style={styles.section}>{t('auth.signInTitle')}</Text>
          {user ? (
            <>
              <View style={styles.accountRow}>
                <View style={styles.avatar}>
                  <Text style={styles.avatarText}>
                    {(user.name || user.email || 'R').slice(0, 2).toUpperCase()}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.bold}>{user.name || user.email}</Text>
                  <Text style={styles.muted}>{user.email}</Text>
                </View>
              </View>
              {/* Cloud sync status check */}
              {(() => {
                const formatted = formatSyncTimestamp(lastCloudSyncAt, i18n.language);
                const hasPending = pendingSyncCount > 0;
                return (
                  <View style={[styles.syncStatusBox, hasPending && styles.syncStatusBoxPending]}>
                    <Ionicons
                      name={
                        hasPending
                          ? 'cloud-upload-outline'
                          : formatted
                            ? 'cloud-done-outline'
                            : 'cloud-offline-outline'
                      }
                      size={16}
                      color={hasPending ? '#b45309' : formatted ? '#15803d' : '#6b7280'}
                    />
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.syncStatusPrimary,
                          hasPending
                            ? { color: '#92400e' }
                            : formatted
                              ? { color: '#166534' }
                              : { color: '#4b5563' },
                        ]}
                      >
                        {hasPending
                          ? t('mobile.cloudPendingUpload', { count: pendingSyncCount })
                          : formatted
                            ? t('mobile.cloudAllSaved')
                            : t('mobile.cloudNeverSynced')}
                      </Text>
                      {formatted ? (
                        <Text style={styles.syncStatusSub}>
                          {t('mobile.cloudSyncedAt', { time: formatted })}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                );
              })()}
              <View style={styles.row}>
                <Pressable
                  onPress={handleSyncNow}
                  disabled={syncBusy}
                  style={[styles.primaryBtn, { flex: 1 }, syncBusy && { opacity: 0.7 }]}
                >
                  {syncBusy ? (
                    <ActivityIndicator size="small" color="#ffffff" />
                  ) : (
                    <Text style={styles.primaryText}>{t('mobile.syncCloud')}</Text>
                  )}
                </Pressable>
                <Pressable
                  onPress={handleLogout}
                  disabled={logoutBusy}
                  style={[styles.dangerBtn, { flex: 1 }, logoutBusy && { opacity: 0.7 }]}
                >
                  {logoutBusy ? (
                    <ActivityIndicator size="small" color="#b91c1c" />
                  ) : (
                    <Text style={styles.dangerText}>{t('auth.signOut')}</Text>
                  )}
                </Pressable>
              </View>
            </>
          ) : (
            <>
              <View style={styles.row}>
                <Pressable
                  onPress={() => setAuthMode('login')}
                  style={[styles.choiceBtn, authMode === 'login' && styles.choiceActive]}
                >
                  <Text style={styles.choiceText}>{t('auth.signInButton')}</Text>
                </Pressable>
                <Pressable
                  onPress={() => setAuthMode('register')}
                  style={[styles.choiceBtn, authMode === 'register' && styles.choiceActive]}
                >
                  <Text style={styles.choiceText}>{t('auth.createAccount')}</Text>
                </Pressable>
              </View>
              {authMode === 'register' && (
                <TextInput
                  value={name}
                  onChangeText={setName}
                  placeholder={t('auth.nameLabel')}
                  style={styles.input}
                  returnKeyType="next"
                />
              )}
              <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder={t('auth.emailLabel')}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                returnKeyType="next"
                onSubmitEditing={() => passwordRef.current?.focus()}
                style={styles.input}
              />
              <TextInput
                ref={passwordRef}
                value={password}
                onChangeText={setPassword}
                placeholder={t('auth.passwordLabel')}
                secureTextEntry
                returnKeyType="go"
                onSubmitEditing={() => void handleAuthSubmit()}
                style={styles.input}
              />
              <Pressable
                onPress={() => void handleAuthSubmit()}
                disabled={authBusy}
                style={[styles.primaryBtn, authBusy && { opacity: 0.75 }]}
              >
                {authBusy ? (
                  <View style={styles.loadingRow}>
                    <ActivityIndicator size="small" color="#ffffff" />
                    <Text style={styles.primaryText}>
                      {authMode === 'register'
                        ? t('mobile.creatingAccount')
                        : t('mobile.signingIn')}
                    </Text>
                  </View>
                ) : (
                  <Text style={styles.primaryText}>
                    {authMode === 'register' ? t('auth.createAccount') : t('auth.signInButton')}
                  </Text>
                )}
              </Pressable>
            </>
          )}
        </View>

        {/* 2. Clean iOS-style Grouped Settings Navigation */}
        <View style={styles.menuCard}>
          {(
            [
              {
                id: 'routing' as const,
                icon: 'trail-sign-outline' as const,
                iconBg: '#e5efe4',
                iconColor: '#2f4c2c',
                title: t('settings.routingSection'),
                value: `${
                  sportMode === 'bike'
                    ? t('sidebar.sport.bike')
                    : sportMode === 'run'
                      ? t('sidebar.sport.run')
                      : t('sidebar.sport.walk')
                } · ${bufferMeters} m`,
              },
              {
                id: 'map' as const,
                icon: 'map-outline' as const,
                iconBg: '#e0f2fe',
                iconColor: '#0369a1',
                title: t('mobile.mapAndNav'),
                value: '',
              },
              {
                id: 'activities' as const,
                icon: 'layers-outline' as const,
                iconBg: '#ffedd5',
                iconColor: '#c2410c',
                title: t('activities.title'),
                value: String(activities.length),
              },
              {
                id: 'language' as const,
                icon: 'globe-outline' as const,
                iconBg: '#ede9fe',
                iconColor: '#6d28d9',
                title: t('settings.language'),
                value: LANGUAGES.find((l) => l.code === i18n.language)?.label || 'English',
              },
              {
                id: 'about' as const,
                icon: 'information-circle-outline' as const,
                iconBg: '#f3f4f6',
                iconColor: '#4b5563',
                title: t('mobile.aboutTitle'),
                value: `v${pkg.version || '2.31.0'}`,
              },
            ] as const
          ).map((item, idx) => (
            <React.Fragment key={item.id}>
              {idx > 0 && <View style={styles.menuDivider} />}
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setActiveSubpage(item.id);
                }}
                style={styles.menuRow}
              >
                <View style={[styles.menuIconWrap, { backgroundColor: item.iconBg }]}>
                  <Ionicons name={item.icon} size={18} color={item.iconColor} />
                </View>
                <Text style={styles.menuTitle} numberOfLines={1}>
                  {item.title}
                </Text>
                {item.value ? (
                  <Text style={styles.menuValue} numberOfLines={1}>
                    {item.value}
                  </Text>
                ) : null}
                <Ionicons name="chevron-forward" size={16} color="#9ca3af" />
              </Pressable>
            </React.Fragment>
          ))}
        </View>
      </ScrollView>

      {/* Native iOS pageSheet Subpage Modal */}
      <Modal
        visible={activeSubpage !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setActiveSubpage(null)}
      >
        <SafeAreaView style={styles.sheetRoot} edges={['top', 'bottom']}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>
              {activeSubpage === 'routing'
                ? t('settings.routingSection')
                : activeSubpage === 'map'
                  ? t('mobile.mapAndNav')
                  : activeSubpage === 'activities'
                    ? `${t('activities.title')} (${activities.length})`
                    : activeSubpage === 'language'
                      ? t('settings.language')
                      : t('mobile.aboutTitle')}
            </Text>
            <Pressable
              onPress={() => setActiveSubpage(null)}
              style={styles.sheetCloseBtn}
              hitSlop={8}
            >
              <Ionicons name="close" size={18} color="#111827" />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.sheetContent}>
            {activeSubpage === 'routing' && (
              <View style={styles.card}>
                <Text style={styles.fieldLabel}>{t('preferences.sport.title')}</Text>
                <View style={styles.row}>
                  <Pressable
                    onPress={() => setSportMode('walk')}
                    style={[styles.choiceBtn, sportMode === 'walk' && styles.choiceActive]}
                  >
                    <Text style={styles.choiceText}>{t('preferences.sport.walking')}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setSportMode('run')}
                    style={[styles.choiceBtn, sportMode === 'run' && styles.choiceActive]}
                  >
                    <Text style={styles.choiceText}>{t('preferences.sport.running')}</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setSportMode('bike')}
                    style={[styles.choiceBtn, sportMode === 'bike' && styles.choiceActive]}
                  >
                    <Text style={styles.choiceText}>{t('preferences.sport.cycling')}</Text>
                  </Pressable>
                </View>

                <View style={styles.divider} />
                <View style={styles.switchRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fieldLabel}>{t('preferences.routeBuffer')}</Text>
                    <Text style={styles.helpText}>{t('preferences.bufferHelp')}</Text>
                  </View>
                  <View style={styles.stepper}>
                    <Pressable
                      onPress={() => setBufferMeters(Math.max(0, bufferMeters - 5))}
                      style={styles.stepBtn}
                    >
                      <Ionicons name="remove" size={16} color="#111827" />
                    </Pressable>
                    <Text style={styles.stepVal}>{bufferMeters} m</Text>
                    <Pressable
                      onPress={() => setBufferMeters(Math.min(100, bufferMeters + 5))}
                      style={styles.stepBtn}
                    >
                      <Ionicons name="add" size={16} color="#111827" />
                    </Pressable>
                  </View>
                </View>

                {sportMode === 'bike' && (
                  <>
                    <View style={styles.divider} />
                    <Text style={styles.fieldLabel}>{t('preferences.safety.title')}</Text>
                    <View style={styles.row}>
                      {(['any', 'safe', 'strict'] as const).map((pref) => (
                        <Pressable
                          key={pref}
                          onPress={() => setSafetyPreference(pref)}
                          style={[
                            styles.choiceBtn,
                            safetyPreference === pref && styles.choiceActive,
                          ]}
                        >
                          <Text style={styles.choiceText} numberOfLines={1}>
                            {pref === 'any'
                              ? t('mobile.safetyAny')
                              : pref === 'safe'
                                ? t('mobile.safetyBalanced')
                                : t('mobile.safetyStrict')}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </>
                )}

                <View style={styles.divider} />
                <View style={styles.switchRow}>
                  <Text style={[styles.fieldLabel, { flex: 1 }]}>
                    {t('preferences.avoidCompleted')}
                  </Text>
                  <Switch
                    value={avoidCompleted}
                    onValueChange={setAvoidCompleted}
                    trackColor={{ true: '#4a6b46' }}
                  />
                </View>

                <View style={styles.divider} />
                <View style={styles.switchRow}>
                  <Text style={[styles.fieldLabel, { flex: 1 }]}>{t('preferences.closeLoop')}</Text>
                  <Switch
                    value={closeLoop}
                    onValueChange={setCloseLoop}
                    trackColor={{ true: '#4a6b46' }}
                  />
                </View>

                <View style={styles.divider} />
                <View style={styles.switchRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fieldLabel}>{t('preferences.includeFootways')}</Text>
                    <Text style={styles.helpText}>{t('preferences.includeFootwaysHelp')}</Text>
                  </View>
                  <Switch
                    value={includeFootways}
                    onValueChange={setIncludeFootways}
                    trackColor={{ true: '#4a6b46' }}
                  />
                </View>
              </View>
            )}

            {activeSubpage === 'map' && (
              <View style={styles.card}>
                <View style={styles.switchRow}>
                  <Text style={[styles.fieldLabel, { flex: 1 }]}>{t('activities.fogOfWar')}</Text>
                  <Switch
                    value={fogMode}
                    onValueChange={setFogMode}
                    trackColor={{ true: '#4a6b46' }}
                  />
                </View>

                <View style={styles.divider} />
                <View style={styles.switchRow}>
                  <Text style={[styles.fieldLabel, { flex: 1 }]}>{t('mobile.voiceCues')}</Text>
                  <Switch
                    value={voiceGuidance}
                    onValueChange={setVoiceGuidance}
                    trackColor={{ true: '#4a6b46' }}
                  />
                </View>

                <View style={styles.divider} />
                <View style={styles.switchRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.fieldLabel}>{t('settings.stravaAppName')}</Text>
                    <Text style={styles.helpText}>{t('settings.stravaAppNameHelp')}</Text>
                  </View>
                  <Switch
                    value={appendAppNameToStrava}
                    onValueChange={setAppendAppNameToStrava}
                    trackColor={{ true: '#4a6b46' }}
                  />
                </View>

                <View style={styles.divider} />
                <Text style={styles.fieldLabel}>{t('mobile.trackColor')}</Text>
                <View style={styles.swatchRow}>
                  {TRACK_COLORS.map((hex) => (
                    <Pressable
                      key={hex}
                      onPress={() => setStravaColor(hex)}
                      style={[
                        styles.swatch,
                        { backgroundColor: hex },
                        stravaColor === hex && styles.swatchActive,
                      ]}
                    />
                  ))}
                </View>
              </View>
            )}

            {activeSubpage === 'activities' && (
              <View style={styles.card}>
                <Pressable
                  onPress={() => void handleImport()}
                  disabled={importBusy}
                  style={[styles.primaryBtn, importBusy && { opacity: 0.7 }]}
                >
                  {importBusy ? (
                    <ActivityIndicator size="small" color="#ffffff" />
                  ) : (
                    <Text style={styles.primaryText}>{t('activities.importButton')}</Text>
                  )}
                </Pressable>
                <View style={styles.divider} />
                <Text style={styles.helpText}>{t('mobile.clearCacheHelp')}</Text>
                <Pressable
                  onPress={handleConfirmClearCache}
                  disabled={clearCacheBusy}
                  style={[styles.secondaryBtn, clearCacheBusy && { opacity: 0.7 }]}
                >
                  {clearCacheBusy ? (
                    <ActivityIndicator size="small" color="#111827" />
                  ) : (
                    <Text style={styles.secondaryText}>{t('mobile.clearCache')}</Text>
                  )}
                </Pressable>
                <View style={styles.divider} />
                <Pressable
                  onPress={handleConfirmClear}
                  disabled={clearBusy}
                  style={[styles.dangerBtn, clearBusy && { opacity: 0.7 }]}
                >
                  {clearBusy ? (
                    <ActivityIndicator size="small" color="#b91c1c" />
                  ) : (
                    <Text style={styles.dangerText}>{t('activities.clearAll')}</Text>
                  )}
                </Pressable>
              </View>
            )}

            {activeSubpage === 'language' && (
              <View style={styles.menuCard}>
                {LANGUAGES.map((l, idx) => {
                  const selected = i18n.language === l.code;
                  return (
                    <React.Fragment key={l.code}>
                      {idx > 0 && <View style={styles.menuDivider} />}
                      <Pressable
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setLanguage(l.code);
                          void i18n.changeLanguage(l.code);
                        }}
                        style={styles.menuRow}
                      >
                        <Text style={styles.menuTitle}>{l.label}</Text>
                        {selected && <Ionicons name="checkmark" size={18} color="#4a6b46" />}
                      </Pressable>
                    </React.Fragment>
                  );
                })}
              </View>
            )}

            {activeSubpage === 'about' && (
              <>
                <View style={styles.card}>
                  <Text style={styles.bold}>
                    {t('mobile.aboutVersion', {
                      version: pkg.version || '2.31.0',
                    })}
                  </Text>
                  <Text style={styles.muted}>{t('mobile.aboutAttribution')}</Text>
                  <Pressable
                    onPress={() => void Linking.openURL('https://www.rotas.cc')}
                    style={[styles.choiceBtn, { flex: 0 }]}
                  >
                    <Text style={styles.choiceText}>{t('mobile.openWebsite')}</Text>
                  </Pressable>
                </View>

                <View style={styles.card}>
                  <Text style={styles.section}>{t('mobile.routeDebugTitle')}</Text>
                  {(() => {
                    const snap = getLastRouteDebugSnapshot();
                    if (!snap) {
                      return <Text style={styles.muted}>{t('mobile.routeDebugEmpty')}</Text>;
                    }
                    return (
                      <>
                        <Text style={styles.muted}>
                          {snap.source} · {snap.sport} · penalty {snap.noveltyPenalty}x · footways{' '}
                          {snap.includeFootways ? 'on' : 'off'}
                        </Text>
                        {snap.result ? (
                          <Text style={styles.muted}>
                            {snap.result.distanceKm.toFixed(2)} km ({snap.result.newKm.toFixed(2)}{' '}
                            new / {snap.result.repeatKm.toFixed(2)} repeat)
                          </Text>
                        ) : null}
                        {snap.graphStats ? (
                          <Text style={styles.muted}>
                            edges: {snap.graphStats.completedEdges}/{snap.graphStats.totalEdges}{' '}
                            visited · pts: {snap.graphStats.clippedActivityPoints}
                            {snap.graphStats.hitActivityPointCap ? ' (cap hit)' : ''}
                          </Text>
                        ) : null}
                        <Pressable
                          onPress={() => {
                            void Haptics.selectionAsync();
                            void Share.share({
                              title: 'Rotas Route Debug',
                              message: JSON.stringify(snap, null, 2),
                            });
                          }}
                          style={styles.secondaryBtn}
                        >
                          <Text style={styles.secondaryText}>{t('mobile.shareRouteDebug')}</Text>
                        </Pressable>
                      </>
                    );
                  })()}
                </View>
              </>
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>
      <SyncSummaryModal
        visible={syncSummary !== null}
        summary={syncSummary}
        onClose={() => setSyncSummary(null)}
        onViewProgress={() => {
          setSyncSummary(null);
          router.push('/(tabs)/analytics' as Href);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f8f7f5' },
  content: { padding: 16, gap: 14, paddingBottom: 120 },
  h1: { fontSize: 24, fontWeight: '800', color: '#111827' },
  sub: { fontSize: 13, color: '#6b7280', marginBottom: 4 },
  card: { backgroundColor: '#ffffff', borderRadius: 20, padding: 16, gap: 10 },
  section: { fontSize: 11, fontWeight: '800', color: '#6b7280', textTransform: 'uppercase' },
  accountRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#4a6b46',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: '#ffffff', fontWeight: '800', fontSize: 14 },
  bold: { fontSize: 15, fontWeight: '700', color: '#111827' },
  muted: { fontSize: 13, color: '#6b7280' },
  pending: { fontSize: 12, fontWeight: '700', color: '#d97706' },
  fieldLabel: { fontSize: 14, fontWeight: '700', color: '#1f2937' },
  helpText: { fontSize: 11, color: '#6b7280', marginTop: 2 },
  divider: { height: 1, backgroundColor: '#f3f4f6', marginVertical: 2 },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f3f4f6',
    borderRadius: 12,
    padding: 4,
    gap: 8,
  },
  stepBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepVal: { fontSize: 13, fontWeight: '800', color: '#4a6b46', minWidth: 40, textAlign: 'center' },
  swatchRow: { flexDirection: 'row', gap: 10, paddingTop: 2 },
  swatch: { width: 32, height: 32, borderRadius: 16 },
  swatchActive: { borderWidth: 3, borderColor: '#111827' },
  input: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    paddingHorizontal: 12,
    fontSize: 14,
  },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  primaryBtn: {
    height: 44,
    borderRadius: 12,
    backgroundColor: '#4a6b46',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { color: '#ffffff', fontSize: 14, fontWeight: '800' },
  dangerBtn: {
    height: 42,
    borderRadius: 12,
    backgroundColor: '#fef2f2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerText: { color: '#b91c1c', fontSize: 13, fontWeight: '700' },
  row: { flexDirection: 'row', gap: 8 },
  choiceBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#f3f4f6',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  choiceActive: { backgroundColor: '#e5efe4', borderWidth: 1, borderColor: '#4a6b46' },
  choiceText: { fontSize: 13, fontWeight: '700', color: '#111827' },
  menuCard: {
    backgroundColor: '#ffffff',
    borderRadius: 20,
    overflow: 'hidden',
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  menuIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: '#111827',
  },
  menuValue: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6b7280',
    maxWidth: 120,
  },
  menuDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: '#e5e7eb',
    marginLeft: 62,
  },
  sheetRoot: { flex: 1, backgroundColor: '#f8f7f5' },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
  },
  sheetTitle: { fontSize: 19, fontWeight: '800', color: '#111827' },
  sheetCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetContent: { padding: 16, gap: 14, paddingBottom: 40 },
  syncStatusBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#f0fdf4',
    borderWidth: 1,
    borderColor: '#bbf7d0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  syncStatusBoxPending: {
    backgroundColor: '#fffbeb',
    borderColor: '#fde68a',
  },
  syncStatusPrimary: {
    fontSize: 13,
    fontWeight: '700',
  },
  syncStatusSub: {
    fontSize: 11,
    color: '#6b7280',
    marginTop: 1,
  },
  secondaryBtn: {
    height: 44,
    borderRadius: 12,
    backgroundColor: '#f3f4f6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#111827',
  },
});
