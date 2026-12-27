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
