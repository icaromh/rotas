import React from 'react';
import { Platform, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import {
  GlassContainer,
  GlassView,
  isLiquidGlassAvailable,
  type GlassStyle,
} from 'expo-glass-effect';

const HAS_LIQUID_GLASS = Platform.OS === 'ios' && isLiquidGlassAvailable();

interface GlassSurfaceProps extends ViewProps {
  style?: StyleProp<ViewStyle>;
  glassStyle?: GlassStyle;
  isInteractive?: boolean;
  tintColor?: string;
  fallbackColor?: string;
}

/**
 * Native iOS 26+ Liquid Glass surface (`GlassView`) with a warm frosted fallback
 * on older iOS versions and non-iOS platforms.
 */
export const GlassSurface: React.FC<GlassSurfaceProps> = ({
  style,
  glassStyle = 'regular',
  isInteractive = false,
  tintColor,
  fallbackColor = 'rgba(246, 244, 238, 0.96)',
  children,
  ...rest
}) => {
  if (HAS_LIQUID_GLASS) {
    // Give interactive light glass controls a bright frosted tint so icons stay
    // crisp and high-contrast even over dark Fog of War or dark map themes.
    const effectiveTint = tintColor ?? (isInteractive ? 'rgba(255, 255, 255, 0.78)' : undefined);
    return (
      <GlassView
        glassEffectStyle={glassStyle}
        isInteractive={isInteractive}
        tintColor={effectiveTint}
        colorScheme="light"
        style={style}
        {...rest}
      >
        {children}
      </GlassView>
    );
  }

  return (
    <View style={[{ backgroundColor: fallbackColor }, style]} {...rest}>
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
