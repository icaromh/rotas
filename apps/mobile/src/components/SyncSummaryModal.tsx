import React, { useMemo, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import type { ActivitySyncSummary, CityDelta } from '../utils/cityProgressUpdater';
import { getTierVisuals } from '../utils/achievements';
import type { CatId } from '../utils/catEncounters';
import { BadgeCelebrationModal, levelUpsToSlides } from './BadgeCelebrationModal';
import { CatEncounterModal } from './CatEncounterModal';
import { ActivityShareModal, type ActivityShareData } from './ActivityShareModal';
import { computeActivityNewAreaPct } from '../utils/activityShareGeometry';
import { MasteryMedal } from './MasteryMedal';
import { useMobileStore } from '../store/useMobileStore';

const CAPPUCCINO_IMG = require('../../assets/mascot/splash-mascot.png');
const LIMONCELLO_IMG = require('../../assets/mascot/limoncello.png');

export interface SyncSummaryModalProps {
  visible: boolean;
  summary: ActivitySyncSummary | null;
  onClose: () => void;
  onViewProgress?: () => void;
}

function sportIconName(
  sport?: string,
): 'bicycle-outline' | 'walk-outline' | 'footsteps-outline' | 'checkmark-circle-outline' {
  if (!sport) return 'checkmark-circle-outline';
  const s = sport.toLowerCase();
  if (s.includes('bike') || s.includes('ride') || s.includes('cycl')) return 'bicycle-outline';
  if (s.includes('run')) return 'footsteps-outline';
  if (s.includes('walk') || s.includes('hike')) return 'walk-outline';
  return 'checkmark-circle-outline';
}

function countryFlag(code?: string): string {
  if (!code || code.length !== 2) return '';
  const upper = code.toUpperCase();
  const a = upper.charCodeAt(0) - 65 + 0x1f1e6;
  const b = upper.charCodeAt(1) - 65 + 0x1f1e6;
  return String.fromCodePoint(a, b);
}

function formatDeltaPct(deltaPct: number): string {
  if (deltaPct < 0.1) return `+${deltaPct.toFixed(3)}%`;
  return `+${deltaPct.toFixed(2)}%`;
}

function CityDeltaRow({ delta }: { delta: CityDelta }) {
  const beforeWidth = Math.max(0, Math.min(100, delta.beforePct));
  const afterWidth = Math.max(beforeWidth, Math.min(100, delta.afterPct));
  const rawGain = afterWidth - beforeWidth;
  // Ensure even tiny positive gains remain visible on the bar
  const gainWidth = delta.deltaPct > 0 ? Math.max(rawGain, 1.5) : 0;
  const clampedBefore = Math.min(beforeWidth, Math.max(0, 100 - gainWidth));
  const flag = countryFlag(delta.country);

  return (
    <View style={styles.cityRow}>
      <View style={styles.cityRowHeader}>
        <Text style={styles.cityName} numberOfLines={1}>
          {flag ? `${flag} ${delta.cityName}` : delta.cityName}
        </Text>
        <View
          style={[
            styles.deltaPill,
            delta.deltaPct > 0 ? styles.deltaPillActive : styles.deltaPillMuted,
          ]}
        >
          <Text
            style={[
              styles.deltaPillText,
              delta.deltaPct > 0 ? styles.deltaPillTextActive : styles.deltaPillTextMuted,
            ]}
          >
            {formatDeltaPct(delta.deltaPct)}
          </Text>
        </View>
      </View>

      <View style={styles.barTrack}>
        {clampedBefore > 0 && <View style={[styles.barBefore, { width: `${clampedBefore}%` }]} />}
        {gainWidth > 0 && (
          <View
            style={[styles.barGain, { width: `${Math.min(gainWidth, 100 - clampedBefore)}%` }]}
          />
        )}
      </View>

      <View style={styles.cityMetaRow}>
        <Text style={styles.cityPctText}>
          {delta.beforePct.toFixed(2)}% → {delta.afterPct.toFixed(2)}%
        </Text>
        {delta.deltaMeters > 0 && (
          <Text style={styles.cityMetersText}>+{(delta.deltaMeters / 1000).toFixed(2)} km</Text>
        )}
      </View>
    </View>
  );
}

export function SyncSummaryModal({
  visible,
  summary,
  onClose,
  onViewProgress,
}: SyncSummaryModalProps) {
  const { t } = useTranslation();
  const [celebrationIdx, setCelebrationIdx] = useState<number | null>(null);
  const [selectedCat, setSelectedCat] = useState<CatId | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const totalCatEncounters = useMobileStore((s) => s.catEncounters.length);
  const activities = useMobileStore((s) => s.activities);

  const isSingle = (summary?.activityCount ?? 1) <= 1;
  const titleText = summary
    ? isSingle
      ? summary.singleTitle || t('syncSummary.singleTitle')
      : t('syncSummary.batchTitle', { count: summary.activityCount })
    : '';

  const shareData = useMemo<ActivityShareData | null>(() => {
    if (!summary) return null;
    const primaryDelta = summary.cityDeltas[0];
    const routes =
      summary.activityRoutes && summary.activityRoutes.length > 0
        ? summary.activityRoutes
        : activities
            .slice(0, Math.min(summary.activityCount, 10))
            .filter((a) => Array.isArray(a.coordinates) && a.coordinates.length >= 2)
            .map((a) => a.coordinates);
    return {
      title: titleText,
      sport: summary.sport,
      dateLabel: summary.dateLabel,
      totalKm: summary.totalKm,
      newKm: summary.newKm,
      newAreaPct: computeActivityNewAreaPct(summary.newKm, summary.totalKm),
      cityName: primaryDelta?.cityName,
      cityCountry: primaryDelta?.country,
      cityDeltaPct: primaryDelta?.deltaPct,
      explorerLevel: summary.explorerLevel,
      discoveredCats: summary.discoveredCats,
      routes,
      activityCount: summary.activityCount,
    };
  }, [summary, titleText, activities]);

  if (!summary) return null;

  const hasNewStreets = summary.newKm > 0.004;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.topBar}>
          <View style={styles.topBarSpacer} />
          <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
            <Ionicons name="close" size={20} color="#1c1917" />
          </Pressable>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Header */}
          <View style={styles.headerBlock}>
            <View style={styles.iconCircle}>
              <Ionicons name={sportIconName(summary.sport)} size={28} color="#4a6b46" />
            </View>
            <Text style={styles.title} numberOfLines={2}>
              {titleText}
            </Text>
            <View style={styles.metaRow}>
              {summary.dateLabel ? <Text style={styles.metaText}>{summary.dateLabel}</Text> : null}
              {summary.dateLabel ? <Text style={styles.metaDot}>•</Text> : null}
              <Text style={styles.metaText}>
                {t('syncSummary.totalDistance')}: {summary.totalKm.toFixed(2)} km
              </Text>
            </View>
          </View>

          {/* Hero discovery card */}
          <View style={[styles.heroCard, hasNewStreets ? styles.heroCardNew : styles.heroCardNone]}>
            <Ionicons
              name={hasNewStreets ? 'sparkles-outline' : 'map-outline'}
              size={24}
              color={hasNewStreets ? '#4a6b46' : '#78716c'}
            />
            {hasNewStreets ? (
              <Text style={styles.heroTextNew}>
                {t('syncSummary.newDiscovered', { km: summary.newKm.toFixed(2) })}
              </Text>
            ) : (
              <Text style={styles.heroTextNone}>{t('syncSummary.noNewStreets')}</Text>
            )}
          </View>

          {/* Per-city deltas */}
          {summary.cityDeltas.length > 0 && (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>{t('syncSummary.cityImpact')}</Text>
              <View style={styles.card}>
                {summary.cityDeltas.map((delta, idx) => (
                  <View
                    key={`${delta.cityName}-${idx}`}
                    style={idx > 0 ? styles.cityRowDivider : undefined}
                  >
                    <CityDeltaRow delta={delta} />
                  </View>
                ))}
              </View>
            </View>
          )}

          {/* Discovered Cappuccino / Limoncello encounters */}
          {(summary.discoveredCats?.length ?? 0) > 0 && (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>{t('syncSummary.catsFound')}</Text>
              <View style={styles.catsRow}>
                {summary.discoveredCats.map((catId, idx) => {
                  const isRare = catId === 'limoncello';
                  const name = isRare ? 'Limoncello' : 'Cappuccino';
                  return (
                    <Pressable
                      key={`${catId}-${idx}`}
                      onPress={() => setSelectedCat(catId)}
                      style={[styles.catCard, isRare && styles.catCardRare]}
                    >
                      <Image
                        source={isRare ? LIMONCELLO_IMG : CAPPUCCINO_IMG}
                        style={styles.catImg}
                        resizeMode="contain"
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.catName}>{name}</Text>
                        <Text style={[styles.catRarity, isRare && { color: '#b45309' }]}>
                          {isRare ? t('encounters.rareBadge') : t('encounters.dailyBadge')}
                        </Text>
                      </View>
                      <Ionicons
                        name={isRare ? 'sparkles' : 'paw'}
                        size={18}
                        color={isRare ? '#d97706' : '#4a6b46'}
                      />
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {/* Newly leveled-up RPG mastery badges */}
          {(summary.levelUps?.length ?? 0) > 0 && (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>{t('syncSummary.badgesUnlocked')}</Text>
              <View style={styles.badgeWrap}>
                {summary.levelUps.map((u, idx) => {
                  const visuals = getTierVisuals(u.tier);
                  return (
                    <Pressable
                      key={`${u.id}-${u.level}`}
                      onPress={() => setCelebrationIdx(idx)}
                      style={({ pressed }) => [
                        styles.badgeChip,
                        {
                          backgroundColor: visuals.softBg,
                          borderColor: visuals.softBorder,
                        },
                        pressed && styles.btnPressed,
                      ]}
                    >
                      <MasteryMedal tier={u.tier} icon={u.icon} size={32} />
                      <View style={styles.badgeChipBody}>
                        <Text style={[styles.badgeChipText, { color: visuals.inkText }]}>
                          {t(`progress.mastery.${u.id}`)}
                        </Text>
                        <Text style={[styles.badgeChipSub, { color: visuals.inkText }]}>
                          {t(`progress.tiers.${u.tier}`)} · Lv.{u.level}
                        </Text>
                      </View>
                      <Ionicons name="chevron-forward" size={14} color={visuals.inkText} />
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}
        </ScrollView>

        <BadgeCelebrationModal
          visible={celebrationIdx !== null && (summary.levelUps?.length ?? 0) > 0}
          slides={levelUpsToSlides(summary.levelUps ?? [])}
          initialIndex={celebrationIdx ?? 0}
          onClose={() => setCelebrationIdx(null)}
        />

        <CatEncounterModal
          visible={selectedCat !== null}
          catId={selectedCat}
          totalCount={totalCatEncounters}
          onClose={() => setSelectedCat(null)}
        />

        <ActivityShareModal
          visible={shareOpen}
          activity={shareOpen ? shareData : null}
          onClose={() => setShareOpen(false)}
        />

        {/* Bottom actions */}
        <View style={styles.footer}>
          <Pressable
            onPress={() => setShareOpen(true)}
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.btnPressed]}
          >
            <Ionicons name="share-outline" size={18} color="#ffffff" />
            <Text style={styles.primaryBtnText}>{t('syncSummary.shareStory')}</Text>
          </Pressable>
          {onViewProgress ? (
            <View style={styles.secondaryRow}>
              <Pressable
                onPress={onViewProgress}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  styles.secondaryRowBtn,
                  pressed && styles.btnPressed,
                ]}
              >
                <Text style={styles.secondaryBtnText}>{t('syncSummary.viewProgress')}</Text>
              </Pressable>
              <Pressable
                onPress={onClose}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  styles.secondaryRowBtn,
                  pressed && styles.btnPressed,
                ]}
              >
                <Text style={styles.secondaryBtnText}>{t('syncSummary.done')}</Text>
              </Pressable>
            </View>
          ) : (
            <Pressable
              onPress={onClose}
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.btnPressed]}
            >
              <Text style={styles.secondaryBtnText}>{t('syncSummary.done')}</Text>
            </Pressable>
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f6f4ee',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
  },
  topBarSpacer: {
    width: 40,
  },
  closeBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.06,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 24,
    gap: 18,
  },
  headerBlock: {
    alignItems: 'center',
    gap: 8,
    paddingTop: 4,
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#e7f0e5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: '#1c1917',
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 6,
  },
  metaText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#57534e',
  },
  metaDot: {
    fontSize: 13,
    color: '#a8a29e',
  },
  heroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 20,
    paddingHorizontal: 18,
    paddingVertical: 16,
  },
  heroCardNew: {
    backgroundColor: '#e7f0e5',
    borderWidth: 1,
    borderColor: '#c7dec2',
  },
  heroCardNone: {
    backgroundColor: '#ece8df',
    borderWidth: 1,
    borderColor: '#ded8cc',
  },
  heroTextNew: {
    flex: 1,
    fontSize: 17,
    fontWeight: '800',
    color: '#2f4b2c',
    lineHeight: 22,
  },
  heroTextNone: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: '#57534e',
    lineHeight: 20,
  },
  section: {
    gap: 10,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#57534e',
    paddingHorizontal: 4,
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 12,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  cityRow: {
    paddingVertical: 8,
    gap: 8,
  },
  cityRowDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#e7e5e4',
  },
  cityRowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  cityName: {
    flex: 1,
    fontSize: 15,
    fontWeight: '700',
    color: '#1c1917',
  },
  deltaPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  deltaPillActive: {
    backgroundColor: '#fff1e6',
  },
  deltaPillMuted: {
    backgroundColor: '#f5f5f4',
  },
  deltaPillText: {
    fontSize: 12,
    fontWeight: '800',
  },
  deltaPillTextActive: {
    color: '#ea580c',
  },
  deltaPillTextMuted: {
    color: '#78716c',
  },
  barTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: '#e7e5e4',
    flexDirection: 'row',
    overflow: 'hidden',
  },
  barBefore: {
    height: '100%',
    backgroundColor: '#a8a29e',
  },
  barGain: {
    height: '100%',
    backgroundColor: '#4a6b46',
  },
  cityMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cityPctText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#57534e',
  },
  cityMetersText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4a6b46',
  },
  badgeWrap: {
    gap: 8,
  },
  badgeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  badgeChipBody: {
    flex: 1,
    gap: 1,
  },
  badgeChipText: {
    fontSize: 14,
    fontWeight: '700',
  },
  badgeChipSub: {
    fontSize: 12,
    fontWeight: '600',
    opacity: 0.78,
    fontVariant: ['tabular-nums'],
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 12,
    gap: 10,
  },
  primaryBtn: {
    height: 52,
    borderRadius: 999,
    backgroundColor: '#4a6b46',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#ffffff',
  },
  secondaryRow: {
    flexDirection: 'row',
    gap: 10,
  },
  secondaryRowBtn: {
    flex: 1,
  },
  secondaryBtn: {
    height: 48,
    borderRadius: 999,
    backgroundColor: '#e7e2d7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1c1917',
  },
  btnPressed: {
    opacity: 0.85,
  },
  catsRow: {
    gap: 8,
  },
  catCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1.5,
    borderColor: '#d9e5d6',
  },
  catCardRare: {
    borderColor: '#fbbf24',
    backgroundColor: '#fffbeb',
  },
  catImg: {
    width: 48,
    height: 48,
  },
  catName: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1c1917',
  },
  catRarity: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4a6b46',
    marginTop: 1,
  },
});
