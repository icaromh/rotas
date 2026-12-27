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
  setActivities(tracks: number[][][]): Promise<string>;
  setLiveState(
    liveTrail: number[][],
    livePosition: number[] | null,
    completedBlocks: number[][][],
  ): Promise<string>;
  setClearCompletedBlocks(enabled: boolean): Promise<string>;
  getDebugStats(): Promise<FogDebugStats>;
  searchPlaces?(query: string, biasLat: number, biasLng: number): Promise<NativePlaceResult[]>;
}

const nativeModule = requireOptionalNativeModule<RotasFogTilesNativeModule>('RotasFogTiles');

export const isNativeFogTilesAvailable = nativeModule != null;

export async function getFogTileUrlTemplate(): Promise<string | null> {
  if (!nativeModule) return null;
  return nativeModule.getTileUrlTemplate();
}

export async function setFogActivities(tracks: number[][][]): Promise<string | null> {
  if (!nativeModule) return null;
  return nativeModule.setActivities(tracks);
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
