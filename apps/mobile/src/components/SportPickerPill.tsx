import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTranslation } from 'react-i18next';
import type { SportMode } from '../store/useMobileStore';

export function sportIconName(
  sport: SportMode,
): 'walk-outline' | 'fitness-outline' | 'bicycle-outline' {
  if (sport === 'bike') return 'bicycle-outline';
  if (sport === 'run') return 'fitness-outline';
  return 'walk-outline';
}

interface SportTriggerPillProps {
  sport: SportMode;
  open: boolean;
  showLabel?: boolean;
  onPress: () => void;
}

export const SportTriggerPill: React.FC<SportTriggerPillProps> = ({
  sport,
  open,
  showLabel = false,
  onPress,
}) => {
  const { t } = useTranslation();
  const label =
    sport === 'bike'
      ? t('sidebar.sport.bike')
      : sport === 'run'
        ? t('sidebar.sport.run')
        : t('sidebar.sport.walk');

  return (
    <Pressable
      onPress={() => {
        void Haptics.selectionAsync();
        onPress();
      }}
      style={[
        styles.triggerPill,
        showLabel && styles.triggerPillLabeled,
        open && styles.triggerPillOpen,
      ]}
      accessibilityLabel={t('preferences.sport.title')}
    >
      <Ionicons name={sportIconName(sport)} size={17} color={open ? '#ffffff' : '#2f4c2c'} />
      {showLabel && (
        <Text style={[styles.triggerLabel, open && styles.triggerLabelOpen]} numberOfLines={1}>
          {label}
        </Text>
      )}
      <Ionicons
        name={open ? 'chevron-up' : 'chevron-down'}
        size={13}
        color={open ? '#ffffff' : '#57534e'}
      />
    </Pressable>
  );
};

interface SportSegmentedBarProps {
  sport: SportMode;
  onSelect: (sport: SportMode) => void;
}

export const SportSegmentedBar: React.FC<SportSegmentedBarProps> = ({ sport, onSelect }) => {
  const { t } = useTranslation();
  const options: {
    id: SportMode;
    icon: 'walk-outline' | 'fitness-outline' | 'bicycle-outline';
    label: string;
  }[] = [
    { id: 'walk', icon: 'walk-outline', label: t('sidebar.sport.walk') },
    { id: 'run', icon: 'fitness-outline', label: t('sidebar.sport.run') },
    { id: 'bike', icon: 'bicycle-outline', label: t('sidebar.sport.bike') },
  ];

  return (
    <View style={styles.segBar}>
      {options.map((sp) => {
        const active = sport === sp.id;
        return (
          <Pressable
            key={sp.id}
            onPress={() => {
              void Haptics.selectionAsync();
              onSelect(sp.id);
            }}
            style={[styles.segBtn, active && styles.segBtnActive]}
          >
            <Ionicons name={sp.icon} size={15} color={active ? '#ffffff' : '#44403c'} />
            <Text style={[styles.segLabel, active && styles.segLabelActive]} numberOfLines={1}>
              {sp.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  triggerPill: {
    height: 38,
    paddingHorizontal: 11,
    borderRadius: 999,
    backgroundColor: '#e5efe4',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  triggerPillLabeled: {
    height: 48,
    paddingHorizontal: 16,
  },
  triggerPillOpen: {
    backgroundColor: '#4a6b46',
  },
  triggerLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: '#2f4c2c',
  },
  triggerLabelOpen: {
    color: '#ffffff',
  },
  segBar: {
    flexDirection: 'row',
    backgroundColor: '#eae6dc',
    borderRadius: 999,
    padding: 3,
    gap: 3,
  },
  segBtn: {
    flex: 1,
    height: 36,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  segBtnActive: {
    backgroundColor: '#4a6b46',
  },
  segLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#44403c',
  },
  segLabelActive: {
    color: '#ffffff',
  },
});
