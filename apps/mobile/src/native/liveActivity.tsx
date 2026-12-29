import React from 'react';
import { Platform } from 'react-native';
import { createLiveActivity, type LiveActivity } from 'expo-widgets';
import { HStack, Image, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { font, foregroundStyle, padding } from '@expo/ui/swift-ui/modifiers';

export interface LiveActivityState {
  distanceKm: number;
  elapsedSeconds: number;
  nextCue: string;
  isPaused: boolean;
  encounterBanner?: string;
}

interface RotasLiveActivityProps {
  routeName: string;
  distanceText: string;
  elapsedText: string;
  nextCue: string;
  statusLabel: string;
  isPaused: boolean;
  encounterBanner?: string;
}

function formatTimer(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

const RotasRecordingActivity = createLiveActivity<RotasLiveActivityProps>(
  'RotasRecording',
  (props) => {
    'widget';

    const accent = props.isPaused ? '#f59e0b' : '#22c55e';

    return {
      banner: (
        <VStack alignment="leading" spacing={8} modifiers={[padding({ all: 14 })]}>
          <HStack alignment="center" spacing={6}>
            <Image
              systemName={props.isPaused ? 'pause.circle.fill' : 'record.circle.fill'}
              color={accent}
              size={14}
            />
            <Text modifiers={[font({ size: 12, weight: 'bold' }), foregroundStyle(accent)]}>
              {props.statusLabel}
            </Text>
            <Spacer />
            <Text modifiers={[font({ size: 12, weight: 'semibold' }), foregroundStyle('#9ca3af')]}>
              Rotas
            </Text>
          </HStack>

          <HStack alignment="bottom" spacing={12}>
            <VStack alignment="leading" spacing={2}>
              <Text modifiers={[font({ size: 22, weight: 'bold' })]}>{props.distanceText}</Text>
              <Text
                modifiers={[
                  font({ size: 12, weight: props.encounterBanner ? 'bold' : 'medium' }),
                  foregroundStyle(props.encounterBanner ? '#fbbf24' : '#9ca3af'),
                ]}
              >
                {props.encounterBanner || props.nextCue}
              </Text>
            </VStack>
            <Spacer />
            <Text modifiers={[font({ size: 22, weight: 'bold', design: 'monospaced' })]}>
              {props.elapsedText}
            </Text>
          </HStack>
        </VStack>
      ),
      compactLeading: (
        <HStack alignment="center" spacing={4}>
          <Image
            systemName={props.isPaused ? 'pause.circle.fill' : 'location.north.fill'}
            color={accent}
            size={13}
          />
          <Text modifiers={[font({ size: 12, weight: 'bold' })]}>{props.distanceText}</Text>
        </HStack>
      ),
      compactTrailing: (
        <Text
          modifiers={[
            font({ size: 12, weight: 'bold', design: 'monospaced' }),
            foregroundStyle(accent),
          ]}
        >
          {props.elapsedText}
        </Text>
      ),
      minimal: (
        <Image
          systemName={props.isPaused ? 'pause.circle.fill' : 'location.north.fill'}
          color={accent}
          size={14}
        />
      ),
      expandedLeading: (
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[font({ size: 11, weight: 'bold' }), foregroundStyle(accent)]}>
            {props.statusLabel}
          </Text>
          <Text modifiers={[font({ size: 18, weight: 'bold' })]}>{props.distanceText}</Text>
        </VStack>
      ),
      expandedTrailing: (
        <VStack alignment="trailing" spacing={2}>
          <Text modifiers={[font({ size: 11, weight: 'semibold' }), foregroundStyle('#9ca3af')]}>
            Rotas
          </Text>
          <Text modifiers={[font({ size: 18, weight: 'bold', design: 'monospaced' })]}>
            {props.elapsedText}
          </Text>
        </VStack>
      ),
      expandedBottom: (
        <HStack alignment="center" spacing={6} modifiers={[padding({ top: 4 })]}>
          <Image
            systemName={props.encounterBanner ? 'pawprint.fill' : 'map.fill'}
            color={props.encounterBanner ? '#fbbf24' : '#60a5fa'}
            size={13}
          />
          <Text
            modifiers={[
              font({ size: 13, weight: 'semibold' }),
              foregroundStyle(props.encounterBanner ? '#fbbf24' : '#ffffff'),
            ]}
          >
            {props.encounterBanner || props.nextCue}
          </Text>
        </HStack>
      ),
    };
  },
);

let currentActivity: LiveActivity<RotasLiveActivityProps> | null = null;
let currentRouteName = 'Live Explore';
let lastUpdateAt = 0;
let lastPausedState = false;
let lastEncounterBanner = '';

export async function startLiveActivity(routeName: string): Promise<void> {
  if (Platform.OS !== 'ios') return;
  try {
    // End any stale instances first
    for (const inst of RotasRecordingActivity.getInstances()) {
      await inst.end('immediate').catch(() => {});
    }
    currentRouteName = routeName || 'Live Explore';
    lastUpdateAt = Date.now();
    lastPausedState = false;
    currentActivity = RotasRecordingActivity.start(
      {
        routeName: currentRouteName,
        distanceText: '0.00 km',
        elapsedText: '00:00',
        nextCue: currentRouteName,
        statusLabel: 'RECORDING',
        isPaused: false,
      },
      'rotas://live',
    );
  } catch {
    // Live Activities may be disabled in iOS Settings
  }
}

export async function updateLiveActivity(state: LiveActivityState): Promise<void> {
  if (Platform.OS !== 'ios' || !currentActivity) return;
  const now = Date.now();
  const pauseChanged = state.isPaused !== lastPausedState;
  const banner = state.encounterBanner || '';
  const bannerChanged = banner !== lastEncounterBanner;
  if (now - lastUpdateAt < 1800 && !pauseChanged && !bannerChanged) return;
  lastUpdateAt = now;
  lastPausedState = state.isPaused;
  lastEncounterBanner = banner;

  try {
    await currentActivity.update({
      routeName: currentRouteName,
      distanceText: `${state.distanceKm.toFixed(2)} km`,
      elapsedText: formatTimer(state.elapsedSeconds),
      nextCue: state.nextCue || currentRouteName,
      statusLabel: state.isPaused ? 'PAUSED' : 'RECORDING',
      isPaused: state.isPaused,
      encounterBanner: banner || undefined,
    });
  } catch {
    // Ignore transient update errors
  }
}

export async function endLiveActivity(): Promise<void> {
  if (Platform.OS !== 'ios') return;
  try {
    if (currentActivity) {
      await currentActivity.end('immediate');
      currentActivity = null;
    }
    for (const inst of RotasRecordingActivity.getInstances()) {
      await inst.end('immediate').catch(() => {});
    }
  } catch {
    currentActivity = null;
  }
}
