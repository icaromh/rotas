import React from 'react';
import { Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import type { CatId } from '../utils/catEncounters';

const CAPPUCCINO_IMG = require('../../assets/mascot/splash-mascot.png');
const LIMONCELLO_IMG = require('../../assets/mascot/limoncello.png');

interface Props {
  visible: boolean;
  catId: CatId | null;
  totalCount: number;
  onClose: () => void;
}

export function CatEncounterModal({ visible, catId, totalCount, onClose }: Props) {
  const { t } = useTranslation();
  if (!catId) return null;

  const isRare = catId === 'limoncello';
  const catName = isRare ? 'Limoncello' : 'Cappuccino';
  const accent = isRare ? '#fbbf24' : '#f59e0b';

  return (
    <Modal visible={visible} animationType="fade" transparent={false} onRequestClose={onClose}>
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <View style={styles.topRow}>
          <View
            style={[styles.rarityPill, isRare ? styles.rarityPillRare : styles.rarityPillDaily]}
          >
            <Ionicons name={isRare ? 'sparkles' : 'paw'} size={13} color={accent} />
            <Text style={[styles.rarityText, { color: accent }]}>
              {isRare ? t('encounters.rareBadge') : t('encounters.dailyBadge')}
            </Text>
          </View>
          <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={10}>
            <Ionicons name="close" size={20} color="#ffffff" />
          </Pressable>
        </View>

        <View style={styles.center}>
          <View
            style={[
              styles.glowRing,
              {
                borderColor: isRare ? 'rgba(251, 191, 36, 0.55)' : 'rgba(245, 158, 11, 0.4)',
                backgroundColor: isRare ? 'rgba(251, 191, 36, 0.14)' : 'rgba(245, 158, 11, 0.1)',
              },
            ]}
          >
            <View style={styles.avatarCard}>
              <Image
                source={isRare ? LIMONCELLO_IMG : CAPPUCCINO_IMG}
                style={styles.catImage}
                resizeMode="contain"
              />
            </View>
          </View>

          <Text style={styles.title}>{t('encounters.foundTitle', { name: catName })}</Text>
          <Text style={styles.subtitle}>
            {isRare ? t('encounters.limoncelloDesc') : t('encounters.cappuccinoDesc')}
          </Text>

          <View style={styles.countPill}>
            <Ionicons name="paw" size={14} color="#fbbf24" />
            <Text style={styles.countText}>
              {t('encounters.collectedCount', { count: totalCount })}
            </Text>
          </View>
        </View>

        <View style={styles.footer}>
          <Pressable
            onPress={() => {
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              onClose();
            }}
            style={[styles.ctaBtn, isRare && styles.ctaBtnRare]}
          >
            <Text style={[styles.ctaText, isRare && { color: '#1c1917' }]}>
              {t('encounters.collectBtn')}
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0c0a09',
    paddingHorizontal: 24,
    justifyContent: 'space-between',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
  },
  rarityPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  rarityPillDaily: {
    backgroundColor: 'rgba(245, 158, 11, 0.14)',
    borderColor: 'rgba(245, 158, 11, 0.4)',
  },
  rarityPillRare: {
    backgroundColor: 'rgba(251, 191, 36, 0.18)',
    borderColor: 'rgba(251, 191, 36, 0.65)',
  },
  rarityText: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    alignItems: 'center',
    gap: 16,
  },
  glowRing: {
    width: 244,
    height: 244,
    borderRadius: 122,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarCard: {
    width: 210,
    height: 210,
    borderRadius: 105,
    backgroundColor: '#ffffff',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 14,
  },
  catImage: {
    width: 182,
    height: 182,
  },
  title: {
    fontSize: 28,
    fontWeight: '900',
    color: '#ffffff',
    textAlign: 'center',
    marginTop: 8,
  },
  subtitle: {
    fontSize: 15,
    fontWeight: '500',
    color: '#a8a29e',
    textAlign: 'center',
    lineHeight: 22,
    maxWidth: 300,
  },
  countPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.08)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    marginTop: 4,
  },
  countText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#fef3c7',
    fontVariant: ['tabular-nums'],
  },
  footer: {
    paddingBottom: 16,
  },
  ctaBtn: {
    height: 54,
    borderRadius: 18,
    backgroundColor: '#4a6b46',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaBtnRare: {
    backgroundColor: '#fbbf24',
  },
  ctaText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#ffffff',
  },
});
