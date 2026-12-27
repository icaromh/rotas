import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useMobileStore } from '../store/useMobileStore';

interface Props {
  visible: boolean;
  onClose: () => void;
}

const THEMES: {
  id: 'classic' | 'minimal' | 'dark' | 'fantasy';
  labelKey: string;
  bg: string;
  road: string;
}[] = [
  { id: 'classic', labelKey: 'mobile.themeClassic', bg: '#f4f3ef', road: '#fde68a' },
  { id: 'minimal', labelKey: 'mobile.themeMinimal', bg: '#f8fafc', road: '#cbd5e1' },
  { id: 'dark', labelKey: 'mobile.themeDark', bg: '#0f172a', road: '#64748b' },
  { id: 'fantasy', labelKey: 'mobile.themeFantasy', bg: '#86efac', road: '#fde047' },
];

export const LayersSheet: React.FC<Props> = ({ visible, onClose }) => {
  const { t } = useTranslation();
  const fogMode = useMobileStore((s) => s.fogMode);
  const setFogMode = useMobileStore((s) => s.setFogMode);
  const mapTheme = useMobileStore((s) => s.mapTheme);
  const setMapTheme = useMobileStore((s) => s.setMapTheme);
  const showActivityTracks = useMobileStore((s) => s.showActivityTracks);
  const setShowActivityTracks = useMobileStore((s) => s.setShowActivityTracks);
  const clearCompletedBlocks = useMobileStore((s) => s.clearCompletedBlocks);
  const setClearCompletedBlocks = useMobileStore((s) => s.setClearCompletedBlocks);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Text style={styles.title}>{t('mobile.mapLayers')}</Text>
          <Pressable onPress={onClose} style={styles.closeBtn} hitSlop={8}>
            <Ionicons name="close" size={18} color="#1c1917" />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.content} bounces={false}>
          <View style={styles.card}>
            <Text style={styles.section}>{t('mobile.mapTheme')}</Text>
            <View style={styles.themeRow}>
              {THEMES.map((item) => {
                const active = mapTheme === item.id;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => setMapTheme(item.id)}
                    style={[styles.themeCard, active && styles.themeCardActive]}
                  >
                    <View style={[styles.swatchBox, { backgroundColor: item.bg }]}>
                      <View style={[styles.swatchRoad, { backgroundColor: item.road }]} />
                    </View>
                    <Text style={[styles.themeLabel, active && { color: '#2f4c2c' }]}>
                      {t(item.labelKey)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.card}>
            <View style={styles.switchRowFirst}>
              <Text style={styles.rowLabel}>{t('activities.fogOfWar')}</Text>
              <Switch value={fogMode} onValueChange={setFogMode} trackColor={{ true: '#4a6b46' }} />
            </View>

            <View style={styles.switchRow}>
              <Text style={styles.rowLabel}>{t('mobile.activityTracksOverlay')}</Text>
              <Switch
                value={showActivityTracks}
                onValueChange={setShowActivityTracks}
                trackColor={{ true: '#4a6b46' }}
              />
            </View>

            <View style={styles.switchRow}>
              <Text style={styles.rowLabel}>{t('mobile.clearCompletedBlocks')}</Text>
              <Switch
                value={clearCompletedBlocks}
                onValueChange={setClearCompletedBlocks}
                trackColor={{ true: '#4a6b46' }}
              />
            </View>
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f6f4ee',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
  },
  title: { fontSize: 20, fontWeight: '800', color: '#1c1917' },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#eae6dc',
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    paddingHorizontal: 16,
    paddingBottom: 32,
    gap: 14,
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 16,
    gap: 12,
  },
  section: { fontSize: 11, fontWeight: '800', color: '#78716c', textTransform: 'uppercase' },
  themeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  themeCard: {
    width: '47%',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#eae6dc',
    padding: 8,
    alignItems: 'center',
    gap: 6,
  },
  themeCardActive: { borderColor: '#4a6b46', backgroundColor: '#f0fdf4' },
  swatchBox: {
    width: '100%',
    height: 44,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e5e0d5',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  swatchRoad: { width: '120%', height: 6, transform: [{ rotate: '-18deg' }] },
  themeLabel: { fontSize: 12, fontWeight: '700', color: '#1c1917' },
  switchRowFirst: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#eae6dc',
  },
  rowLabel: { fontSize: 15, fontWeight: '600', color: '#1c1917' },
});
