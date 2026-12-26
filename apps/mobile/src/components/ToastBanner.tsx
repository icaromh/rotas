import React, { useEffect } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useMobileStore } from '../store/useMobileStore';

export const ToastBanner: React.FC = () => {
  const toast = useMobileStore((s) => s.toast);
  const clearToast = useMobileStore((s) => s.clearToast);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => {
      clearToast();
    }, 3000);
    return () => clearTimeout(id);
  }, [toast, clearToast]);

  if (!toast) return null;

  const bg =
    toast.tone === 'error'
      ? '#dc2626'
      : toast.tone === 'success'
        ? '#4a6b46'
        : '#111827';
  const iconName =
    toast.tone === 'error'
      ? 'alert-circle'
      : toast.tone === 'success'
        ? 'checkmark-circle'
        : 'information-circle';

  return (
    <SafeAreaView style={styles.wrap} edges={['top']} pointerEvents="box-none">
      <Pressable onPress={clearToast} style={[styles.pill, { backgroundColor: bg }]}>
        <Ionicons name={iconName} size={18} color="#ffffff" />
        <Text style={styles.text} numberOfLines={2}>
          {toast.message}
        </Text>
      </Pressable>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    top: 8,
    left: 16,
    right: 16,
    alignItems: 'center',
    zIndex: 999,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 10,
    elevation: 8,
    maxWidth: '100%',
  },
  text: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
});
