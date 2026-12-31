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
  reqErr?: number;
  listenerErr?: number;
  restarts?: number;
  listenerHealthy?: boolean;
  serverGen?: number;
  avgMs: number;
  maxMs: number;
  clipMs: number;
  drawMs: number;
  encMs: number;
  port: number;
  fp: string;
}

export interface TileServerRestartEvent {
  port: number;
  restarts: number;
}

export interface TileServerHealthResult {
  port: number;
  restarted: boolean;
  restarts: number;
  serverGen: number;
  listenerHealthy: boolean;
}

export interface NativePlaceResult {
  label: string;
  subtitle: string;
  lat: number;
  lng: number;
}

export interface EventSubscriptionLike {
  remove(): void;
}

export interface RotasFogTilesNativeModule {
  ensureServerHealthy?(): Promise<TileServerHealthResult>;
  getTileUrlTemplate(): Promise<string>;
  getTrackTileUrlTemplate?(): Promise<string>;
  getCityStreetsTileUrlTemplate?(): Promise<string>;
  setTrackStyle?(hexColor: string, opacity: number): Promise<string>;
  setActivities(tracks: number[][][]): Promise<string>;
  setLiveState(
    liveTrail: number[][],
    livePosition: number[] | null,
    completedBlocks: number[][][],
  ): Promise<string>;
  setClearCompletedBlocks(enabled: boolean): Promise<string>;
  setCompletedBlocks?(blocks: number[][][]): Promise<string>;
  setCityStreets?(covered: number[][][], uncovered: number[][][]): Promise<string>;
  clearCityStreets?(): Promise<void>;
  getDebugStats(): Promise<FogDebugStats>;
  searchPlaces?(query: string, biasLat: number, biasLng: number): Promise<NativePlaceResult[]>;
  canShareToInstagramStories?(): Promise<boolean>;
  shareToInstagramStories?(fileUri: string, asSticker: boolean): Promise<boolean>;
  saveImageToPhotos?(fileUri: string): Promise<'saved' | 'denied' | 'error'>;
  copyImageToClipboard?(fileUri: string): Promise<boolean>;
  addListener?(
    eventName: 'onTileServerRestarted',
    listener: (event: TileServerRestartEvent) => void,
  ): EventSubscriptionLike;
}

export function createRotasFogTilesClient(nativeModule: RotasFogTilesNativeModule | null) {
  // Deduplicate expensive JS -> Native bridge transfers when multiple tabs mount with the same 2,000+ activities array.
  // IMPORTANT: Never cache a static URL string across NWListener restarts — on a dedup hit we still fetch the live
  // URL template (0-cost native call) so a restarted server port is always reflected immediately.
  let lastSyncedRef: unknown = null;
  let lastSyncedCount = -1;
  let inFlightSyncPromise: Promise<string | null> | null = null;
  let inFlightHealthPromise: Promise<TileServerHealthResult | null> | null = null;

  function resetFogActivitiesSyncCache(): void {
    lastSyncedRef = null;
    lastSyncedCount = -1;
    inFlightSyncPromise = null;
  }

  async function ensureTileServerHealthy(): Promise<TileServerHealthResult | null> {
    if (!nativeModule?.ensureServerHealthy) return null;
    // Coalesce concurrent foreground checks across multiple mounted <RotasMap> tabs
    if (inFlightHealthPromise) {
      return inFlightHealthPromise;
    }
    const promise = nativeModule.ensureServerHealthy().finally(() => {
      if (inFlightHealthPromise === promise) {
        inFlightHealthPromise = null;
      }
    });
    inFlightHealthPromise = promise;
    return promise;
  }

  function subscribeTileServerRestarted(
    listener: (event: TileServerRestartEvent) => void,
  ): () => void {
    if (!nativeModule || typeof nativeModule.addListener !== 'function') {
      return () => {};
    }
    const sub = nativeModule.addListener('onTileServerRestarted', (event) => {
      listener(event);
    });
    return () => {
      sub.remove();
    };
  }

  async function getFogTileUrlTemplate(): Promise<string | null> {
    if (!nativeModule) return null;
    const url = await nativeModule.getTileUrlTemplate();
    return url || null;
  }

  async function getTrackTileUrlTemplate(): Promise<string | null> {
    if (!nativeModule?.getTrackTileUrlTemplate) return null;
    const url = await nativeModule.getTrackTileUrlTemplate();
    return url || null;
  }

  async function getCityStreetsTileUrlTemplate(): Promise<string | null> {
    if (!nativeModule?.getCityStreetsTileUrlTemplate) return null;
    const url = await nativeModule.getCityStreetsTileUrlTemplate();
    return url || null;
  }

  async function setTrackTileStyle(hexColor: string, opacity: number): Promise<string | null> {
    if (!nativeModule?.setTrackStyle) return null;
    const url = await nativeModule.setTrackStyle(hexColor, opacity);
    return url || null;
  }

  async function setFogActivities(
    tracks: number[][][],
    sourceRef?: unknown,
  ): Promise<string | null> {
    if (!nativeModule) return null;
    const ref = sourceRef ?? tracks;
    if (ref === lastSyncedRef && tracks.length === lastSyncedCount) {
      if (inFlightSyncPromise) {
        await inFlightSyncPromise;
      }
      const liveUrl = await nativeModule.getTileUrlTemplate();
      return liveUrl || null;
    }
    lastSyncedRef = ref;
    lastSyncedCount = tracks.length;
    const syncPromise = nativeModule
      .setActivities(tracks)
      .then((url) => url || null)
      .catch((err) => {
        if (lastSyncedRef === ref) {
          resetFogActivitiesSyncCache();
        }
        throw err;
      });
    inFlightSyncPromise = syncPromise;
    const result = await syncPromise;
    if (inFlightSyncPromise === syncPromise) {
      inFlightSyncPromise = null;
    }
    return result;
  }

  async function setFogLiveState(
    liveTrail: number[][],
    livePosition: number[] | null,
    completedBlocks: number[][][],
  ): Promise<string | null> {
    if (!nativeModule) return null;
    const url = await nativeModule.setLiveState(liveTrail, livePosition, completedBlocks);
    return url || null;
  }

  async function setFogClearCompletedBlocks(enabled: boolean): Promise<string | null> {
    if (!nativeModule?.setClearCompletedBlocks) return null;
    const url = await nativeModule.setClearCompletedBlocks(enabled);
    return url || null;
  }

  async function setFogCompletedBlocks(blocks: number[][][]): Promise<string | null> {
    if (!nativeModule?.setCompletedBlocks) return null;
    const url = await nativeModule.setCompletedBlocks(blocks);
    return url || null;
  }

  async function setCityStreetsTiles(
    covered: number[][][],
    uncovered: number[][][],
  ): Promise<string | null> {
    if (!nativeModule?.setCityStreets) return null;
    const url = await nativeModule.setCityStreets(covered, uncovered);
    return url || null;
  }

  async function clearCityStreetsTiles(): Promise<void> {
    if (!nativeModule?.clearCityStreets) return;
    await nativeModule.clearCityStreets();
  }

  async function getFogDebugStats(): Promise<FogDebugStats | null> {
    if (!nativeModule) return null;
    return nativeModule.getDebugStats();
  }

  async function searchPlacesNative(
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

  async function canShareToInstagramStoriesNative(): Promise<boolean> {
    if (!nativeModule?.canShareToInstagramStories) return false;
    try {
      return Boolean(await nativeModule.canShareToInstagramStories());
    } catch {
      return false;
    }
  }

  async function shareToInstagramStoriesNative(
    fileUri: string,
    asSticker: boolean,
  ): Promise<boolean> {
    if (!nativeModule?.shareToInstagramStories) return false;
    try {
      return Boolean(await nativeModule.shareToInstagramStories(fileUri, asSticker));
    } catch {
      return false;
    }
  }

  async function saveImageToPhotosNative(
    fileUri: string,
  ): Promise<'saved' | 'denied' | 'error' | null> {
    if (!nativeModule?.saveImageToPhotos) return null;
    try {
      return await nativeModule.saveImageToPhotos(fileUri);
    } catch {
      return 'error';
    }
  }

  async function copyImageToClipboardNative(fileUri: string): Promise<boolean | null> {
    if (!nativeModule?.copyImageToClipboard) return null;
    try {
      return Boolean(await nativeModule.copyImageToClipboard(fileUri));
    } catch {
      return false;
    }
  }

  return {
    isNativeFogTilesAvailable: nativeModule != null,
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
  };
}
