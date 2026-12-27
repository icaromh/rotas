import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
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
 * - Needle always rotates by `-mapBearing` so the red/orange tip points to North.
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
          {/* North pointer (burnt orange / bright coral) */}
          <View
            style={[styles.triangleUp, { borderBottomColor: isHeading ? '#fdba74' : '#ea580c' }]}
          />
          {/* Center pivot */}
          <View style={[styles.pivot, { backgroundColor: isHeading ? '#ffffff' : '#1c1917' }]} />
          {/* South pointer */}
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
  triangleUp: {
    width: 0,
    height: 0,
    borderLeftWidth: 4.5,
    borderRightWidth: 4.5,
    borderBottomWidth: 10,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  pivot: {
    width: 3,
    height: 3,
    borderRadius: 1.5,
    marginVertical: -1,
    zIndex: 2,
  },
  triangleDown: {
    width: 0,
    height: 0,
    borderLeftWidth: 4.5,
    borderRightWidth: 4.5,
    borderTopWidth: 10,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
});
