import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import * as Haptics from 'expo-haptics';

interface Props {
  label: string;
  loading?: boolean;
  loadingLabel?: string;
  disabled?: boolean;
  haptic?: boolean;
  onPress: () => void | Promise<void>;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  spinnerColor?: string;
  icon?: React.ReactNode;
}

export const AsyncButton: React.FC<Props> = ({
  label,
  loading = false,
  loadingLabel,
  disabled = false,
  haptic = true,
  onPress,
  style,
  textStyle,
  spinnerColor = '#ffffff',
  icon,
}) => {
  const isDisabled = disabled || loading;

  return (
    <Pressable
      onPress={() => {
        if (isDisabled) return;
        if (haptic) void Haptics.selectionAsync();
        void onPress();
      }}
      disabled={isDisabled}
      style={({ pressed }) => [
        styles.btn,
        style,
        pressed && !isDisabled && { opacity: 0.82 },
        isDisabled && { opacity: 0.68 },
      ]}
    >
      {loading ? (
        <>
          <ActivityIndicator size="small" color={spinnerColor} />
          {loadingLabel ? <Text style={[styles.label, textStyle]}>{loadingLabel}</Text> : null}
        </>
      ) : (
        <>
          {icon}
          <Text style={[styles.label, textStyle]}>{label}</Text>
        </>
      )}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  btn: {
    minHeight: 44,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
  },
  label: {
    fontSize: 14,
    fontWeight: '800',
    color: '#ffffff',
  },
});
