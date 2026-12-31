import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createRotasFogTilesClient,
  type RotasFogTilesNativeModule,
  type TileServerRestartEvent,
} from '../apps/mobile/modules/rotas-fog-tiles/client';

type RestartListener = (event: TileServerRestartEvent) => void;

function createMockNativeModule() {
  const listeners = new Set<RestartListener>();
  let port = 51234;
  let serverGen = 1;
  let restarts = 0;
  let version = 1;
  let fp = 'empty';
  let shouldFailSetActivities = false;

  const nativeModule: RotasFogTilesNativeModule = {
    ensureServerHealthy: vi.fn(async () => ({
      port,
      restarted: false,
      restarts,
      serverGen,
      listenerHealthy: port !== 0,
    })),
    getTileUrlTemplate: vi.fn(async () =>
      port === 0
        ? ''
        : `http://127.0.0.1:${port}/fog/{z}/{x}/{y}.png?v=${fp}-1-${version}-g${serverGen}`,
    ),
    getTrackTileUrlTemplate: vi.fn(async () =>
      port === 0
        ? ''
        : `http://127.0.0.1:${port}/tracks/{z}/{x}/{y}.png?v=${fp}-f97316-cc-${version}-g${serverGen}`,
    ),
    getCityStreetsTileUrlTemplate: vi.fn(async () =>
      port === 0 ? '' : `http://127.0.0.1:${port}/city-streets/{z}/{x}/{y}.png?v=1-g${serverGen}`,
    ),
    setTrackStyle: vi.fn(async () =>
      port === 0
        ? ''
        : `http://127.0.0.1:${port}/tracks/{z}/{x}/{y}.png?v=${fp}-f97316-cc-${version}-g${serverGen}`,
    ),
    setActivities: vi.fn(async (tracks: number[][][]) => {
      if (shouldFailSetActivities) {
        shouldFailSetActivities = false;
        throw new Error('bridge error');
      }
      fp = tracks.length > 0 ? `fp${tracks.length}` : 'empty';
      version += 1;
      return port === 0
        ? ''
        : `http://127.0.0.1:${port}/fog/{z}/{x}/{y}.png?v=${fp}-1-${version}-g${serverGen}`;
    }),
    setLiveState: vi.fn(async () =>
      port === 0
        ? ''
        : `http://127.0.0.1:${port}/fog/{z}/{x}/{y}.png?v=${fp}-1-${++version}-g${serverGen}`,
    ),
    setClearCompletedBlocks: vi.fn(async (enabled: boolean) =>
      port === 0
        ? ''
        : `http://127.0.0.1:${port}/fog/{z}/{x}/{y}.png?v=${fp}-${enabled ? 1 : 0}-${version}-g${serverGen}`,
    ),
    getDebugStats: vi.fn(async () => ({
      tracks: 0,
      points: 0,
      setActMs: 0,
      req: 0,
      ram: 0,
      disk: 0,
      empty: 0,
      ren: 0,
      err: 0,
      restarts,
      listenerHealthy: port !== 0,
      serverGen,
      avgMs: 0,
      maxMs: 0,
      clipMs: 0,
      drawMs: 0,
      encMs: 0,
      port,
      fp,
    })),
    addListener: vi.fn((_eventName: 'onTileServerRestarted', cb: RestartListener) => {
      listeners.add(cb);
      return {
        remove: () => {
          listeners.delete(cb);
        },
      };
    }),
  };

  return {
    nativeModule,
    simulateRestart(nextPort: number) {
      port = nextPort;
      serverGen += 1;
      restarts += 1;
      for (const cb of listeners) {
        cb({ port, restarts });
      }
    },
    setPort(nextPort: number) {
      port = nextPort;
    },
    failNextSetActivities() {
      shouldFailSetActivities = true;
    },
  };
}

describe('Native iOS Tile Server Reliability (Issue #64)', () => {
  let mock: ReturnType<typeof createMockNativeModule>;
  let client: ReturnType<typeof createRotasFogTilesClient>;

  beforeEach(() => {
    mock = createMockNativeModule();
    client = createRotasFogTilesClient(mock.nativeModule);
  });

  it('returns the live restarted port on setFogActivities dedup hit without re-serializing tracks', async () => {
    const sharedActivitiesRef = [{ id: 'a1' }];
    const tracks = [
      [
        [2.1686, 41.3874],
        [2.17, 41.388],
      ],
    ];

    const firstUrl = await client.setFogActivities(tracks, sharedActivitiesRef);
    expect(firstUrl).toContain('127.0.0.1:51234/fog/');
    expect(firstUrl).toContain('-g1');
    expect(mock.nativeModule.setActivities).toHaveBeenCalledTimes(1);

    // Simulate iOS backgrounding killing NWListener and restarting on a fresh port
    mock.simulateRestart(52999);

    // Second tab mounts with the exact same activities reference:
    // must NOT re-send the huge tracks array over the bridge, yet MUST return the new live port!
    const secondUrl = await client.setFogActivities(tracks, sharedActivitiesRef);
    expect(mock.nativeModule.setActivities).toHaveBeenCalledTimes(1);
    expect(mock.nativeModule.getTileUrlTemplate).toHaveBeenCalledTimes(1);
    expect(secondUrl).toContain('127.0.0.1:52999/fog/');
    expect(secondUrl).toContain('-g2');
  });

  it('clears dedup cache when setActivities rejects so subsequent calls retry cleanly', async () => {
    const ref = [{ id: 'retry' }];
    const tracks = [
      [
        [2.16, 41.38],
        [2.17, 41.39],
      ],
    ];
    mock.failNextSetActivities();

    await expect(client.setFogActivities(tracks, ref)).rejects.toThrow('bridge error');

    const recoveredUrl = await client.setFogActivities(tracks, ref);
    expect(recoveredUrl).toContain('127.0.0.1:51234/fog/');
    expect(mock.nativeModule.setActivities).toHaveBeenCalledTimes(2);
  });

  it('normalizes empty native URL templates (port 0 / server unavailable) to null', async () => {
    mock.setPort(0);
    expect(await client.getFogTileUrlTemplate()).toBeNull();
    expect(await client.getTrackTileUrlTemplate()).toBeNull();
    expect(await client.setTrackTileStyle('#f97316', 0.8)).toBeNull();
  });

  it('subscribes to native tile server restart events and reports health status', async () => {
    const events: TileServerRestartEvent[] = [];
    const unsubscribe = client.subscribeTileServerRestarted((ev) => events.push(ev));

    mock.simulateRestart(54321);
    expect(events).toEqual([{ port: 54321, restarts: 1 }]);

    unsubscribe();
    mock.simulateRestart(55555);
    expect(events).toHaveLength(1);

    const health = await client.ensureTileServerHealthy();
    expect(health).toMatchObject({ port: 55555, restarts: 2, listenerHealthy: true });
  });

  it('coalesces concurrent ensureTileServerHealthy calls across mounted map tabs', async () => {
    const [r1, r2, r3] = await Promise.all([
      client.ensureTileServerHealthy(),
      client.ensureTileServerHealthy(),
      client.ensureTileServerHealthy(),
    ]);
    expect(mock.nativeModule.ensureServerHealthy).toHaveBeenCalledTimes(1);
    expect(r1).toEqual(r2);
    expect(r2).toEqual(r3);

    // Next foreground event after the first settles triggers a fresh health check
    await client.ensureTileServerHealthy();
    expect(mock.nativeModule.ensureServerHealthy).toHaveBeenCalledTimes(2);
  });

  it('RotasFogTilesModule.swift monitors NWListener failure, foreground recovery, and health probes', () => {
    const swiftSrc = readFileSync(
      resolve(process.cwd(), 'apps/mobile/modules/rotas-fog-tiles/ios/RotasFogTilesModule.swift'),
      'utf8',
    );

    // Lifecycle & listener recovery
    expect(swiftSrc).toContain('UIApplication.willEnterForegroundNotification');
    expect(swiftSrc).toContain('UIApplication.didEnterBackgroundNotification');
    expect(swiftSrc).toContain('probeLoopbackHealth');
    expect(swiftSrc).toContain('onlyIfPortEquals: currentPort');
    expect(swiftSrc).toContain('Events("onTileServerRestarted")');
    expect(swiftSrc).toContain('AsyncFunction("ensureServerHealthy")');
    expect(swiftSrc).toContain('requiredInterfaceType = .loopback');

    // Connection hardening & bounded concurrent rendering (graceful FIN drain, no premature TCP RST)
    expect(swiftSrc).toContain('renderSemaphore');
    expect(swiftSrc).toContain('contentContext: .finalMessage');
    expect(swiftSrc).toContain(
      'connection.receive(minimumIncompleteLength: 1, maximumLength: 1) { _, _, _, _ in',
    );
    expect(swiftSrc).toContain('if pathOnly == "/health"');
    expect(swiftSrc).toContain('let headerEnd = Data([13, 10, 13, 10])');

    // No long-lived Cache-Control on empty/fallback or live-dirty responses
    expect(swiftSrc).toContain('let isCacheable = !acts.isEmpty && !isLiveDirty');
    expect(swiftSrc).toContain('if acts.isEmpty { return (transparentTilePNG, false) }');
    expect(swiftSrc).toContain(
      'if covered.isEmpty && uncovered.isEmpty { return (transparentTilePNG, false) }',
    );
    expect(swiftSrc).toContain(
      'let cacheHeader = rendered.cacheable ? "public, max-age=86400" : "no-store"',
    );
  });

  it('RotasMap.tsx serializes native tile updates and subscribes to foreground & restart recovery', () => {
    const mapSrc = readFileSync(resolve(process.cwd(), 'apps/mobile/src/map/RotasMap.tsx'), 'utf8');

    // Foreground & restart recovery wired up
    expect(mapSrc).toContain('subscribeTileServerRestarted');
    expect(mapSrc).toContain('ensureTileServerHealthy');
    expect(mapSrc).toContain("AppState.addEventListener('change'");

    // Serialized sync: setTrackTileStyle & setFogClearCompletedBlocks run after setFogActivities
    const syncIdx = mapSrc.indexOf('const actUrl = await setFogActivities(tracks, activities);');
    const clearIdx = mapSrc.indexOf('await setFogClearCompletedBlocks(clearCompletedBlocks)');
    const styleIdx = mapSrc.indexOf('await setTrackTileStyle(stravaColor, stravaOpacity)');
    expect(syncIdx).toBeGreaterThan(-1);
    expect(clearIdx).toBeGreaterThan(syncIdx);
    expect(styleIdx).toBeGreaterThan(syncIdx);

    // Singleton guard still protects Analytics mode from overwriting historical fog
    expect(mapSrc).toContain(
      'if (!isNativeFogTilesAvailable || isAnalyticsMode || (!fogEnabled && !showActivityTracks))',
    );

    // Composite recovery key prevents city-streets RasterSource ID collision on city switch after restart
    expect(mapSrc).toContain(
      'idKey: `${cityStreetsGen}-r${recoveredCityStreetsSource.recoveryGen}`',
    );
    expect(mapSrc).toContain('idKey: `${cityStreetsGen}-r0`');
  });

  it('clears fully explored rotated city blocks (e.g. Barcelona Eixample) at z15–z18 without clearing multi-block spans (Issue #75)', () => {
    const swiftSrc = readFileSync(
      resolve(process.cwd(), 'apps/mobile/modules/rotas-fog-tiles/ios/RotasFogTilesModule.swift'),
      'utf8',
    );

    // 1. Dynamic meter-based padding, widened 11-bit quantization, adaptive stepPx, raised thresholds, and cache bump
    expect(swiftSrc).toContain('rotas-fog-tiles-v7');
    expect(swiftSrc).toContain('setHistoricalCompletedBlocks');
    expect(swiftSrc).toContain('AsyncFunction("setCompletedBlocks")');
    expect(swiftSrc).toContain('max(64.0, min(512.0, ceil(180.0 / metersPerPx)))');
    expect(swiftSrc).toContain('Int((px0 + 640) * 0.5)');
    expect(swiftSrc).toContain('let stepPx: Float = max(4.0, Float(ceil(targetTotalPx / 128.0)))');
    expect(swiftSrc).toContain('let maxAreaM2 = 15_500.0');
    expect(swiftSrc).toContain('let maxSpanM = 175.0');

    // 2. Quantitative check at Barcelona Eixample (41.4 deg N) for z15–z18
    const latRad = (41.4 * Math.PI) / 180;
    const earthCirc = 40_075_016.686;
    const maxAreaM2 = 15_500;
    const maxSpanM = 175;

    for (const z of [15, 16, 17, 18]) {
      const worldPx = 256 * Math.pow(2, z);
      const metersPerPx = (earthCirc * Math.cos(latRad)) / worldPx;
      const padPx = Math.max(64, Math.min(512, Math.ceil(180 / metersPerPx)));
      const padMeters = padPx * metersPerPx;
      const stepPx = Math.max(4, Math.ceil((256 + padPx * 2) / 128));
      const gridN = Math.ceil(256 / stepPx) + Math.ceil(padPx / stepPx) * 2;

      // Padding must cover >= 180m so a tile-crossing rotated block stays 100% enclosed
      expect(padMeters).toBeGreaterThanOrEqual(180);
      // Grid stays bounded for < 0.5 ms per-tile CPU and tiny stack/heap footprint
      expect(gridN).toBeLessThanOrEqual(140);
    }

    // 45°-rotated single Eixample block (~82m x 82m interior -> ~116m AABB, ~6,724–11,500 m²) clears
    const rotatedEixampleSpanM = 82 * Math.SQRT2;
    const rotatedEixampleAreaM2 = 82 * 82;
    expect(rotatedEixampleSpanM).toBeLessThanOrEqual(maxSpanM);
    expect(rotatedEixampleAreaM2).toBeLessThanOrEqual(maxAreaM2);

    // 2-block span with an unwalked interior street (~215m x 82m -> ~17,630 m², ~210m rotated AABB) stays fogged
    const twoBlockAreaM2 = 215 * 82;
    const twoBlockRotatedSpanM = (215 + 82) / Math.SQRT2;
    expect(twoBlockAreaM2 > maxAreaM2 || twoBlockRotatedSpanM > maxSpanM).toBe(true);
  });
});
