import { useMobileStore } from '../src/store/useMobileStore';

/**
 * Intercepts incoming iOS Share Sheet / "Open in Rotas" file URLs (e.g.
 * `file:///private/var/mobile/.../com.icaromh.rotas-Inbox/Afternoon_Ride.gpx`
 * or `rotas:///private/.../Afternoon_Ride.gpx`) BEFORE Expo Router tries to
 * match them as navigation screens and shows "Unmatched Route".
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  if (!path) return path;
  const lower = path.toLowerCase();
  const isSharedTrackFile =
    lower.startsWith('file://') ||
    lower.includes('-inbox/') ||
    lower.endsWith('.gpx') ||
    lower.endsWith('.tcx') ||
    lower.endsWith('.geojson');

  if (isSharedTrackFile) {
    let normalized = path;
    if (normalized.startsWith('rotas:///')) {
      normalized = `file:///${normalized.slice('rotas:///'.length)}`;
    } else if (normalized.startsWith('/')) {
      normalized = `file://${normalized}`;
    }
    useMobileStore.getState().setPendingSharedFileUrl(normalized);
    return '/(tabs)/live';
  }

  if (lower.includes('settings') && lower.includes('strava=connected')) {
    return '/(tabs)/settings?strava=connected';
  }

  return path;
}
