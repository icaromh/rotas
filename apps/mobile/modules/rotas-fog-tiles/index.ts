import { requireOptionalNativeModule } from 'expo';

interface RotasFogTilesNativeModule {
  getTileUrlTemplate(): Promise<string>;
  setActivities(tracks: number[][][]): Promise<string>;
  setLiveState(
    liveTrail: number[][],
    livePosition: number[] | null,
    completedBlocks: number[][][],
  ): Promise<string>;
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
