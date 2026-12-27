import React, { useState } from 'react';
import { Image, Modal, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import { useMobileStore } from '../store/useMobileStore';
import { createLiveTrackSession, revokeLiveTrackSession } from '../api/client';
import { AsyncButton } from './AsyncButton';

const MASCOT_PHONE = require('../../assets/mascot/phone-route.png');

interface LiveTrackingModalProps {
  visible: boolean;
  onClose: () => void;
}

export function LiveTrackingModal({ visible, onClose }: LiveTrackingModalProps) {
  const { t } = useTranslation();
  const user = useMobileStore((s) => s.user);
  const sportMode = useMobileStore((s) => s.sportMode);
  const livePosition = useMobileStore((s) => s.livePosition);
  const activeLiveRoute = useMobileStore((s) => s.activeLiveRoute);
  const liveTrack = useMobileStore((s) => s.liveTrack);
  const setLiveTrack = useMobileStore((s) => s.setLiveTrack);
  const showToast = useMobileStore((s) => s.showToast);

  const [isWorking, setIsWorking] = useState(false);

  const handleStartAndShare = async () => {
    if (isWorking) return;
    if (!user) {
      showToast(t('liveTrack.signInRequired'), 'error');
      return;
    }
    setIsWorking(true);
    try {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      let active = liveTrack;
      if (!active) {
        const created = await createLiveTrackSession({
          sport: sportMode,
          routeName: activeLiveRoute?.name || null,
          lat: livePosition?.lat,
          lng: livePosition?.lng,
        });
        active = { token: created.token, shareUrl: created.shareUrl };
        setLiveTrack(active);
      }
      await Share.share({
        title: t('liveTrack.title'),
        message: `${t('liveTrack.shareMessage')} ${active.shareUrl}`,
        url: active.shareUrl,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('liveTrack.startError'), 'error');
    } finally {
      setIsWorking(false);
    }
  };

  const handleStopSharing = async () => {
    if (!liveTrack || isWorking) return;
    setIsWorking(true);
    try {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await revokeLiveTrackSession(liveTrack.token);
      setLiveTrack(null);
      showToast(t('liveTrack.stopped'), 'info');
      onClose();
    } finally {
      setIsWorking(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
            <Ionicons name="close" size={20} color="#1c1917" />
          </Pressable>
          <Text style={styles.headerTitle}>{t('liveTrack.title')}</Text>
          <View style={styles.closeBtnPlaceholder} />
        </View>

        <View style={styles.heroCard}>
          <Image source={MASCOT_PHONE} style={styles.heroMascot} resizeMode="contain" />
          {liveTrack && (
            <View style={styles.activePill}>
              <View style={styles.activeDot} />
              <Text style={styles.activePillText}>{t('liveTrack.sharingActive')}</Text>
            </View>
          )}
        </View>

        <View style={styles.content}>
          <Text style={styles.title}>{t('liveTrack.headline')}</Text>
          <Text style={styles.body}>{t('liveTrack.description')}</Text>

          <View style={styles.infoCard}>
            <View style={styles.infoRow}>
              <Ionicons name="lock-closed-outline" size={20} color="#1c1917" />
              <Text style={styles.infoText}>{t('liveTrack.privacyBullet')}</Text>
            </View>
            <View style={styles.infoRow}>
              <Ionicons name="shield-checkmark-outline" size={20} color="#1c1917" />
              <Text style={styles.infoText}>{t('liveTrack.autoExpireBullet')}</Text>
            </View>
          </View>

          <AsyncButton
            label={liveTrack ? t('liveTrack.shareLinkAgain') : t('liveTrack.startSharing')}
            loading={isWorking}
            onPress={handleStartAndShare}
            style={styles.primaryBtn}
            textStyle={styles.primaryBtnText}
          />

          {liveTrack && (
            <AsyncButton
              label={t('liveTrack.stopSharing')}
              loading={isWorking}
              onPress={handleStopSharing}
              style={styles.stopBtn}
              textStyle={styles.stopBtnText}
            />
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f6f4ee' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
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
  },
  closeBtnPlaceholder: { width: 40 },
  headerTitle: { fontSize: 17, fontWeight: '700', color: '#1c1917' },
  heroCard: {
    marginHorizontal: 16,
    height: 190,
    borderRadius: 24,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  heroMascot: { width: 150, height: 150 },
  activePill: {
    position: 'absolute',
    bottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255,255,255,0.95)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  activeDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#4a6b46' },
  activePillText: { fontSize: 12, fontWeight: '700', color: '#4a6b46' },
  content: { flex: 1, paddingHorizontal: 20, paddingTop: 22, gap: 14 },
  title: { fontSize: 21, fontWeight: '800', color: '#1c1917', letterSpacing: -0.3 },
  body: { fontSize: 14, lineHeight: 20, color: '#57534e' },
  infoCard: {
    backgroundColor: '#ffffff',
    borderRadius: 18,
    padding: 16,
    gap: 14,
  },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  infoText: { flex: 1, fontSize: 14, lineHeight: 19, color: '#1c1917' },
  primaryBtn: {
    height: 52,
    borderRadius: 999,
    backgroundColor: '#4a6b46',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  primaryBtnText: { fontSize: 16, fontWeight: '700', color: '#ffffff' },
  stopBtn: {
    height: 48,
    borderRadius: 999,
    backgroundColor: '#ea580c',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopBtnText: { fontSize: 15, fontWeight: '700', color: '#ffffff' },
});
