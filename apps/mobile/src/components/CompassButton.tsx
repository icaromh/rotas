import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { GlassSurface } from './GlassSurface';

interface CompassButtonProps {
  mode: 'north' | 'heading';
  mapBearing: number;
  onPress: () => void;
  accessibilityLabel: string;
}

/**
 * Interactive Liquid Glass compass button:
 * - Rotates by `-mapBearing` with a clear `N` label + burnt-orange North pointer.
 * - Active olive tint when in `heading` mode (map follows iPhone orientation).
 */
export function CompassButton({
  mode,
  mapBearing,
  onPress,
  accessibilityLabel,
}: CompassButtonProps) {
  const isHeading = mode === 'heading';
  const needleRotation = `${(-mapBearing).toFixed(1)}deg`;

  return (
    <Pressable
      onPress={() => {
        void Haptics.selectionAsync();
        onPress();
      }}
      accessibilityLabel={accessibilityLabel}
    >
      <GlassSurface
        isInteractive
        tintColor={isHeading ? '#4a6b46' : undefined}
        fallbackColor={isHeading ? '#4a6b46' : 'rgba(255,255,255,0.95)'}
        style={styles.circleBtn}
      >
        <View style={[styles.needleWrap, { transform: [{ rotate: needleRotation }] }]}>
          <Text style={[styles.northLabel, { color: isHeading ? '#fdba74' : '#ea580c' }]}>N</Text>
          <View
            style={[styles.triangleUp, { borderBottomColor: isHeading ? '#fdba74' : '#ea580c' }]}
          />
          <View
            style={[
              styles.triangleDown,
              { borderTopColor: isHeading ? 'rgba(255,255,255,0.85)' : '#57534e' },
            ]}
          />
        </View>
      </GlassSurface>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  circleBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  needleWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  northLabel: {
    fontSize: 9,
    fontWeight: '900',
    lineHeight: 10,
    marginBottom: 1,
  },
  triangleUp: {
    width: 0,
    height: 0,
    borderLeftWidth: 4,
    borderRightWidth: 4,
    borderBottomWidth: 8,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  triangleDown: {
    width: 0,
    height: 0,
    borderLeftWidth: 4,
    borderRightWidth: 4,
    borderTopWidth: 8,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
});
