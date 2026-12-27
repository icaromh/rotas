import { requireOptionalNativeModule } from 'expo';

export interface FogDebugStats {
  tracks: number;
  points: number;
  setActMs: number;
  req: number;
  ram: number;
  disk: number;
  empty: number;
  ren: number;
  err: number;
  avgMs: number;
  maxMs: number;
  clipMs: number;
  drawMs: number;
  encMs: number;
  port: number;
  fp: string;
}

export interface NativePlaceResult {
  label: string;
  subtitle: string;
  lat: number;
  lng: number;
}

interface RotasFogTilesNativeModule {
  getTileUrlTemplate(): Promise<string>;
  getTrackTileUrlTemplate?(): Promise<string>;
  setTrackStyle?(hexColor: string, opacity: number): Promise<string>;
  setActivities(tracks: number[][][]): Promise<string>;
  setLiveState(
    liveTrail: number[][],
    livePosition: number[] | null,
    completedBlocks: number[][][],
  ): Promise<string>;
  setClearCompletedBlocks(enabled: boolean): Promise<string>;
  setCityStreets?(covered: number[][][], uncovered: number[][][]): Promise<string>;
  clearCityStreets?(): Promise<void>;
  getDebugStats(): Promise<FogDebugStats>;
  searchPlaces?(query: string, biasLat: number, biasLng: number): Promise<NativePlaceResult[]>;
}

const nativeModule = requireOptionalNativeModule<RotasFogTilesNativeModule>('RotasFogTiles');

export const isNativeFogTilesAvailable = nativeModule != null;

// Deduplicate expensive JS -> Native bridge transfers when multiple tabs mount with the same 2,000+ activities array
let lastSyncedRef: unknown = null;
let lastSyncedCount = -1;
let lastSyncedUrlPromise: Promise<string | null> | null = null;

export async function getFogTileUrlTemplate(): Promise<string | null> {
  if (!nativeModule) return null;
  return nativeModule.getTileUrlTemplate();
}

export async function getTrackTileUrlTemplate(): Promise<string | null> {
  if (!nativeModule?.getTrackTileUrlTemplate) return null;
  return nativeModule.getTrackTileUrlTemplate();
}

export async function setTrackTileStyle(hexColor: string, opacity: number): Promise<string | null> {
  if (!nativeModule?.setTrackStyle) return null;
  return nativeModule.setTrackStyle(hexColor, opacity);
}

export async function setFogActivities(
  tracks: number[][][],
  sourceRef?: unknown,
): Promise<string | null> {
  if (!nativeModule) return null;
  const ref = sourceRef ?? tracks;
  if (lastSyncedUrlPromise && ref === lastSyncedRef && tracks.length === lastSyncedCount) {
    return lastSyncedUrlPromise;
  }
  lastSyncedRef = ref;
  lastSyncedCount = tracks.length;
  lastSyncedUrlPromise = nativeModule.setActivities(tracks);
  return lastSyncedUrlPromise;
}

export async function setFogLiveState(
  liveTrail: number[][],
  livePosition: number[] | null,
  completedBlocks: number[][][],
): Promise<string | null> {
  if (!nativeModule) return null;
  return nativeModule.setLiveState(liveTrail, livePosition, completedBlocks);
}

export async function setFogClearCompletedBlocks(enabled: boolean): Promise<string | null> {
  if (!nativeModule?.setClearCompletedBlocks) return null;
  return nativeModule.setClearCompletedBlocks(enabled);
}

export async function setCityStreetsTiles(
  covered: number[][][],
  uncovered: number[][][],
): Promise<string | null> {
  if (!nativeModule?.setCityStreets) return null;
  const url = await nativeModule.setCityStreets(covered, uncovered);
  return url || null;
}

export async function clearCityStreetsTiles(): Promise<void> {
  if (!nativeModule?.clearCityStreets) return;
  await nativeModule.clearCityStreets();
}

export async function getFogDebugStats(): Promise<FogDebugStats | null> {
  if (!nativeModule) return null;
  return nativeModule.getDebugStats();
}

export async function searchPlacesNative(
  query: string,
  biasLat: number,
  biasLng: number,
): Promise<NativePlaceResult[]> {
  if (!nativeModule?.searchPlaces) return [];
  try {
    const rows = await nativeModule.searchPlaces(query, biasLat, biasLng);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}
