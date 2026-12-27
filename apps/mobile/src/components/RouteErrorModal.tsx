import React from 'react';
import { Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

const ERROR_LOST_IMG = require('../../assets/mascot/error-lost.png');
const ERROR_SERVER_IMG = require('../../assets/mascot/error-server.png');

export interface RouteErrorState {
  kind: 'lost' | 'server';
  message: string;
}

interface Props {
  error: RouteErrorState | null;
  onDismiss: () => void;
  onRetry?: () => void;
}

export function classifyPlanError(err: unknown): RouteErrorState {
  const message = err instanceof Error ? err.message : 'Failed to generate route.';
  const lower = message.toLowerCase();
  const isServer =
    lower.includes('500') ||
    lower.includes('502') ||
    lower.includes('503') ||
    lower.includes('504') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('network') ||
    lower.includes('failed to fetch') ||
    lower.includes('overpass');

  return {
    kind: isServer ? 'server' : 'lost',
    message,
  };
}

export const RouteErrorModal: React.FC<Props> = ({ error, onDismiss, onRetry }) => {
  const { t } = useTranslation();

  if (!error) return null;

  const isServer = error.kind === 'server';

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onDismiss}>
      <Pressable style={styles.backdrop} onPress={onDismiss}>
        <Pressable style={styles.card} onPress={() => {}}>
          <Image
            source={isServer ? ERROR_SERVER_IMG : ERROR_LOST_IMG}
            style={styles.mascot}
            resizeMode="contain"
          />
          <Text style={styles.title}>
            {isServer ? t('mobile.planErrorServerTitle') : t('mobile.planErrorLostTitle')}
          </Text>
          <Text style={styles.message}>{error.message}</Text>
          <View style={styles.actions}>
            <Pressable onPress={onDismiss} style={styles.secondaryBtn}>
              <Text style={styles.secondaryLabel}>{t('mobile.dismiss')}</Text>
            </Pressable>
            {onRetry && (
              <Pressable
                onPress={() => {
                  onDismiss();
                  onRetry();
                }}
                style={styles.primaryBtn}
              >
                <Text style={styles.primaryLabel}>{t('mobile.tryAgain')}</Text>
              </Pressable>
            )}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.48)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#fdfbf7',
    borderRadius: 26,
    padding: 22,
    alignItems: 'center',
    gap: 10,
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 18,
    elevation: 10,
  },
  mascot: {
    width: 156,
    height: 156,
    marginBottom: 2,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
    textAlign: 'center',
  },
  message: {
    fontSize: 13.5,
    lineHeight: 19,
    color: '#4b5563',
    textAlign: 'center',
    marginBottom: 6,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
    marginTop: 4,
  },
  secondaryBtn: {
    flex: 1,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#ece9e1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#374151',
  },
  primaryBtn: {
    flex: 1,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#4a6b46',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#ffffff',
  },
});
