import React from 'react';
import { Platform, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import {
  GlassContainer,
  GlassView,
  isLiquidGlassAvailable,
  type GlassStyle,
} from 'expo-glass-effect';

import { COLORS } from '../theme/tokens';

const HAS_LIQUID_GLASS = Platform.OS === 'ios' && isLiquidGlassAvailable();

interface GlassSurfaceProps extends ViewProps {
  style?: StyleProp<ViewStyle>;
  glassStyle?: GlassStyle;
  isInteractive?: boolean;
  tintColor?: string;
  fallbackColor?: string;
}

/**
 * High-contrast warm-paper overlay surface (`rgba(247, 244, 238, 0.94)`) with subtle
 * `#E6E0D6` border so map controls and floating chips never leak street labels through.
 */
export const GlassSurface: React.FC<GlassSurfaceProps> = ({
  style,
  glassStyle = 'regular',
  isInteractive = false,
  tintColor,
  fallbackColor = COLORS.bgOverlayPaper,
  children,
  ...rest
}) => {
  if (HAS_LIQUID_GLASS) {
    const effectiveTint = tintColor ?? COLORS.bgOverlayPaper;
    return (
      <GlassView
        glassEffectStyle={glassStyle}
        isInteractive={isInteractive}
        tintColor={effectiveTint}
        colorScheme="light"
        style={[
          {
            borderWidth: 1,
            borderColor: COLORS.borderSubtle,
          },
          style,
        ]}
        {...rest}
      >
        {children}
      </GlassView>
    );
  }

  return (
    <View
      style={[
        {
          backgroundColor: fallbackColor,
          borderWidth: 1,
          borderColor: COLORS.borderSubtle,
        },
        style,
      ]}
      {...rest}
    >
      {children}
    </View>
  );
};

interface GlassStackProps extends ViewProps {
  spacing?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Groups adjacent Liquid Glass buttons so iOS 26+ renders native fluid glass merging.
 */
export const GlassStack: React.FC<GlassStackProps> = ({
  spacing = 8,
  style,
  children,
  ...rest
}) => {
  if (HAS_LIQUID_GLASS) {
    return (
      <GlassContainer spacing={spacing} style={style} {...rest}>
        {children}
      </GlassContainer>
    );
  }
  return (
    <View style={style} {...rest}>
      {children}
    </View>
  );
};

export { HAS_LIQUID_GLASS };
