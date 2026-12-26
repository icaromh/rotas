import React from 'react';
import { Modal, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useMobileStore } from '../store/useMobileStore';

interface Props {
  visible: boolean;
  onClose: () => void;
}

const THEMES: { id: 'classic' | 'minimal' | 'dark'; labelKey: string; bg: string; road: string }[] = [
  { id: 'classic', labelKey: 'mobile.themeClassic', bg: '#f4f3ef', road: '#fde68a' },
  { id: 'minimal', labelKey: 'mobile.themeMinimal', bg: '#f8fafc', road: '#cbd5e1' },
  { id: 'dark', labelKey: 'mobile.themeDark', bg: '#0f172a', road: '#334155' },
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
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.header}>
            <Text style={styles.title}>{t('mobile.mapLayers')}</Text>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <Ionicons name="close" size={18} color="#374151" />
            </Pressable>
          </View>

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

          <View style={styles.switchRow}>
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
        </Pressable>
      </Pressable>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.35)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: 34,
    gap: 14,
  },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 18, fontWeight: '800', color: '#111827' },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#f3f4f6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  section: { fontSize: 11, fontWeight: '800', color: '#6b7280', textTransform: 'uppercase' },
  themeRow: { flexDirection: 'row', gap: 10 },
  themeCard: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#e5e7eb',
    padding: 8,
    alignItems: 'center',
    gap: 6,
  },
  themeCardActive: { borderColor: '#4a6b46', backgroundColor: '#f0fdf4' },
  swatchBox: {
    width: '100%',
    height: 38,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  swatchRoad: { width: '120%', height: 6, transform: [{ rotate: '-18deg' }] },
  themeLabel: { fontSize: 12, fontWeight: '700', color: '#374151' },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#f3f4f6',
  },
  rowLabel: { fontSize: 14, fontWeight: '700', color: '#1f2937' },
});
