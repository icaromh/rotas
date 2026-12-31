import { requireOptionalNativeModule } from 'expo';
import { createRotasFogTilesClient, type RotasFogTilesNativeModule } from './client';

export type {
  EventSubscriptionLike,
  FogDebugStats,
  NativePlaceResult,
  RotasFogTilesNativeModule,
  TileServerHealthResult,
  TileServerRestartEvent,
} from './client';
export { createRotasFogTilesClient } from './client';

const nativeModule = requireOptionalNativeModule<RotasFogTilesNativeModule>('RotasFogTiles');
const client = createRotasFogTilesClient(nativeModule);

export const {
  isNativeFogTilesAvailable,
  resetFogActivitiesSyncCache,
  ensureTileServerHealthy,
  subscribeTileServerRestarted,
  getFogTileUrlTemplate,
  getTrackTileUrlTemplate,
  getCityStreetsTileUrlTemplate,
  setTrackTileStyle,
  setFogActivities,
  setFogLiveState,
  setFogClearCompletedBlocks,
  setFogCompletedBlocks,
  setCityStreetsTiles,
  clearCityStreetsTiles,
  getFogDebugStats,
  searchPlacesNative,
  canShareToInstagramStoriesNative,
  shareToInstagramStoriesNative,
  saveImageToPhotosNative,
  copyImageToClipboardNative,
} = client;
