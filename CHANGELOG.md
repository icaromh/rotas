# Changelog

## [Unreleased]

### Fixed
- **Automatic Mobile API Failover & Resilient Strava Settings (`apps/mobile/src/api/config.ts`, `apps/mobile/src/api/client.ts`, `apps/mobile/app/(tabs)/settings.tsx`, `tests/apiFallback.test.ts`)**:
  - Added `fetchWithApiFallback()` across all mobile API callers (`/api/auth/*`, `/api/strava/*`, `/api/activities*`, `/api/roads`, `/api/plan`, `/api/neighborhoods`) so when `https://www.rotas.cc` times out (e.g. during regional ISP Cloudflare IP blocks in Spain), requests automatically fail over within 4.5s to `https://rotas.icaromh.com` and stay on the healthy origin for 10 minutes.
  - Prevented the Strava connection row in Settings from silently disappearing when `/api/strava/status` fails or times out; it now stays visible using the last known connection state and only hides if the server explicitly reports `configured: false`.
- **Straight-Avenue Coverage Gaps on Simplified Strava Polylines (`packages/core/src/coverageMatcher.ts`, `tests/coverageMatcher.test.ts`)**:
  - Raised `MAX_ACTIVITY_SEGMENT_METERS` from `150 m` to `450 m` in `buildActivitySegmentGrid()` so simplified Strava `summary_polyline` straight-avenue segments (typically `160–350 m`, e.g. Passeig de Maragall) are matched cleanly without gaps on both Web and Mobile Progress maps, while still rejecting genuine metro/GPS teleport jumps (`> 450 m`).

### Performance
- **D1 Batch Lookup Primary-Key Optimization & Redundant Index Cleanup (`worker/activities.ts`, `migrations/0009_drop_redundant_activities_user_idx.sql`, `tests/workerOptimizations.test.ts`)**:
  - Removed SQL `ORDER BY` from `POST /api/activities/batch` and sorted the ≤50 returned rows in JS instead, switching SQLite from a full-user `idx_activities_user_started` index scan (~2,533 rows per batch) to direct `PRIMARY KEY (user_id, id)` point lookups (**~64× fewer D1 rows read** during full syncs).
  - Dropped the now-redundant single-column `idx_activities_user_id` index (`0009_drop_redundant_activities_user_idx.sql`) to reduce D1 write amplification on every activity insert/update.

### Added
- **Public Blog Share Cards, Weekly Cron & Settings Showcase (`worker/publicShareCard.ts`, `worker/index.ts`, `wrangler.jsonc`, `migrations/0008_public_share_cards.sql`, `src/api/shareCard.ts`, `src/components/BlogShareCardsSection.tsx`, `src/pages/Settings.tsx`, `tests/publicShareCard.test.ts`)**:
  - Added opt-in public SVG share card endpoints (`GET /api/public/share/:token/city.svg`, `GET /api/public/share/:token/weekly.svg`, and `GET /api/public/share/:token/data.json`) gated by 256-bit CSPRNG capability tokens hashed with SHA-256 at rest.
  - Supported query-selectable themes (`?theme=paper`, `?theme=dark`, and `?theme=auto` with `prefers-color-scheme: dark`) for seamless light/dark blog embedding.
  - Added authenticated management endpoints (`GET/POST/DELETE /api/share-card/config`, `POST /api/share-card/refresh`) and a weekly Cloudflare Worker Cron Trigger (`0 6 * * 1`) that precomputes compact SVG track snapshots in D1 so public blog requests consume near-zero Worker CPU.
  - Added a **Public blog share cards** section to Web Settings (`BlogShareCardsSection`) showcasing live Paper/Dark/Auto SVG previews of both cards with one-click copy buttons for `<picture>` dark-mode HTML snippets, city/display-name editing, manual refresh, token rotation, and revocation (localized in `en-US`, `pt-BR`, and `es-ES`).

## [2.69.0] - 2026-12-31
### Fixed
- **Bike A→B Routing Multi-Candidate Node Snapping (`packages/core/src/noveltyRouter.ts`, `tests/noveltyRouter.test.ts`)**:
  - Upgraded `solveOnNoveltyRoadGraph` from single-node snapping to multi-source, multi-target Dijkstra across the top 16 nearest nodes within a bounded radius (35–120 m, capped at 35% of straight-line distance), fixing false `"No connected street path found between start and destination"` errors in directed `bike` mode when an address sits next to a disconnected courtyard, bike-lane stub, or one-way dead-end.

### Added

- **Activity Share Card Surrounds & New Area Percentage (`apps/mobile/src/components/ActivityShareModal.tsx`, `apps/mobile/src/utils/activityShareGeometry.ts`, `apps/mobile/src/components/LibrarySheet.tsx`, `apps/mobile/src/components/SyncSummaryModal.tsx`, `apps/mobile/src/utils/cityProgressUpdater.ts`, `tests/activityShareGeometry.test.ts`)**:
  - Added surrounding Overture Maps street context (`fetchActivitySurroundingRoadsForShare`) and nearby previously-explored user tracks underneath the active route on **Paper atlas** and **Dark field** activity share cards (screen-space deduplicated & shared across slides via Skia path cache so swiping stays lag-free).
  - Added **New area %** (`formatNewAreaPct` / `computeActivityNewAreaPct`) across all 4 activity share templates (**Paper atlas**, **Dark field**, **Sticker · vertical**, **Sticker · compact**) alongside distance, new street km, and city exploration delta.
  - Added fast, bbox-clipped on-the-fly discovery calculation (`computeActivityDiscoveryMetrics`) in `LibrarySheet` so sharing any recorded or imported activity — even older or batch-synced ones outside `recent_activity_impacts` — immediately displays its new area %, new km, city name, country flag, and city % gain.

## [2.68.3] - 2026-12-31

### Performance

- **Incremental `&since=` Activity Delta Sync on Mobile & Web (`apps/mobile/src/api/client.ts`, `src/api/auth.ts`, `src/components/LibraryModal.tsx`, `tests/webActivitiesBatch.test.ts`, `tests/oomGuardrails.test.ts`)**:
  - Updated Mobile `refreshAndCacheActivities()` to persist `lastCloudSyncServerTime` and pass `&since=` (with a 5-second overlap window for SQLite second-granularity timestamps) to `GET /api/activities?ids_only=1`, cutting routine app-open D1 manifest scans from all user activities down to only newly created rows.
  - Added an in-session activity cache + incremental `&since=` delta sync to Web `fetchCloudActivities()` (automatically invalidated on login, register, logout, clear, and single-activity delete) so switching views/modals avoids re-downloading the entire activity library.

## [2.68.2] - 2026-12-31

### Fixed

- **Web PWA Unbounded `GET /api/activities` Worker `exceededCpu` (HTTP 503) (`src/api/auth.ts`, `tests/webActivitiesBatch.test.ts`, `tests/oomGuardrails.test.ts`, #84)**:
  - Switched `fetchCloudActivities()` on Web to fetch the lightweight ID manifest via `GET /api/activities?ids_only=1` and download activity payloads in bounded chunks of 40 via `POST /api/activities/batch` (max 3 concurrent requests), eliminating `124–132 ms` single-request Worker CPU spikes at 2,500+ activities.
- **`POST /api/roads` Overture PMTiles Decoding CPU (`worker/overture.ts`, `tests/overture.test.ts`, #85)**:
  - Replaced `feature.toGeoJSON()` in `buildOsmElementsFromTiles()` with direct tile-pixel Web Mercator projection (`projectTilePixel`), early MVT LineString & tile-pixel `feature.bbox()` pre-filtering before `loadGeometry()`, safe-integer numeric node deduplication keys (`nodeCoordKey`), and a fast-path `access_restrictions` guard to cut cold-cache Worker CPU time.
- **Ops Telemetry & Persistent Agent Guardrails (`scripts/ops-report.mjs`, `.agents/AGENTS.md`, `docs/AGENT_GUIDE_CODE_QUALITY_AND_UX.md`)**:
  - Updated `ops-report.mjs` to prefer `ROTAS_CF_OPS_TOKEN` (preventing Wrangler 4 OAuth hijacking from `.env.local`) and added `queryId: 'rotas-errors'` + request URL/method parsing so live D1 stats, Worker telemetry, and recent error endpoints all appear together.
  - Documented the new Cloudflare Worker CPU, D1, and observability guardrails in `.agents/AGENTS.md` and `docs/AGENT_GUIDE_CODE_QUALITY_AND_UX.md`.

## [2.68.1] - 2026-12-31

### Performance

- **Instant Share Card Carousel Rendering (`apps/mobile/src/utils/cityShareGeometry.ts`, `apps/mobile/src/components/CityShareModal.tsx`, `apps/mobile/src/components/ShareCardCarouselSheet.tsx`, `tests/cityShareGeometry.test.ts`)**:
  - Added zero-allocation numeric screen-space deduplication (1.5 pt bins, sub-pixel `< 1.1 pt` skip, 10,000 cap for unvisited streets and 6,000 cap for covered streets) in `projectCityShareArtwork`, cutting large-city Skia JSI `moveTo`/`lineTo` calls and GPU stroke vertices by ~80% with zero visible quality loss.
  - Simplified `CityShareModal`'s **Sticker · vertical** slide to draw only the gold city boundary + explored green tracks (dropping the heavy gray road grid from transparent photo overlays).
  - Memoized `CarouselSlideContent` and kept all 4 lightweight slides mounted after initial `stageHeight` measurement so swiping between slides is completely lag-free with zero pop-in.

## [2.68.0] - 2026-12-31

### Changed & Added

- **Strava-Inspired Swipeable Share Sheet Carousel & Clipboard Copy (`apps/mobile/src/components/ShareCardCarouselSheet.tsx`, `apps/mobile/src/components/CityShareModal.tsx`, `apps/mobile/src/components/ActivityShareModal.tsx`, `apps/mobile/modules/rotas-fog-tiles/`)**:
  - Replaced the top segmented theme bar and oversized stacked footer buttons with a clean horizontal swipeable carousel (peeking neighbor cards + pagination dots) sized dynamically from the measured sheet stage height to guarantee zero overlap on any iPhone screen.
  - Added 4 swipeable card styles for both City Progress and Activity Share: **Paper atlas**, **Dark field**, **Sticker · vertical** (stacked transparent stats + route/city outline), and **Sticker · compact** (compact transparent overlay strip).
  - Replaced the bottom buttons with a compact circular icon row (**Stories**, **Save**, **Copy**, **Share**), adding native `copyImageToClipboard` (`UIPasteboard.general.setData(..., forPasteboardType: "public.png")`) to preserve PNG alpha transparency when pasting stickers directly into Instagram Stories or Messages.
  - Memoized `shareData` in `SyncSummaryModal.tsx` and wrapped `SkImage` disposal in `try/finally`.

## [2.67.0] - 2026-12-31

### Changed

- **Stage 1 Worker & D1 Scalability Optimizations (`worker/polyline.ts`, `worker/activities.ts`, `worker/strava.ts`, `worker/coverage.ts`, `worker/planner.ts`, `worker/auth.ts`, `migrations/0007_activities_sync_index.sql`, `tests/workerOptimizations.test.ts`, #81)**:
  - Added compact `poly5:` Google Encoded Polyline storage codec (`worker/polyline.ts`) for `activities.coordinates_json`, shrinking new D1 activity rows by 5–8× while remaining 100% backward-compatible with legacy JSON coordinate rows across `/api/activities`, `/api/activities/batch`, and `/api/plan`.
  - Eliminated redundant D1 writes on unchanged rows via conditional `ON CONFLICT DO UPDATE ... WHERE` guards in `/api/activities` and `/api/coverage`, and switched historical `/api/strava/backfill` to `ON CONFLICT DO NOTHING` (preserving higher-resolution webhook GPS streams and cutting backfill re-sync writes to zero).
  - Added covering composite D1 indexes (`idx_activities_user_started` and `idx_activities_user_created` in `migrations/0007_activities_sync_index.sql`) plus incremental delta manifest support (`GET /api/activities?ids_only=1&since=<iso>` with `serverTime`).
  - Added a bounded 30-second in-isolate session cache in `worker/auth.ts` (invalidated on `/api/auth/logout`) to avoid repeated `sessions JOIN users` D1 reads during bursty batch syncs.

## [2.66.0] - 2026-12-31

### Added

- **One-Tap Save to Photos on Share Cards (`apps/mobile/src/components/ActivityShareModal.tsx`, `apps/mobile/src/components/CityShareModal.tsx`, `apps/mobile/src/utils/instagramShare.ts`, `apps/mobile/modules/rotas-fog-tiles/`)**:
  - Added a direct **Save image** button on both Activity and City Progress 9:16 share modals, backed by native `PHAssetCreationRequest` (`saveImageToPhotos` with `.addOnly` authorization and `NSPhotoLibraryAddUsageDescription`) to save lossless PNGs — preserving alpha transparency in Sticker mode — directly to the iOS Photos library with automatic Share Sheet fallback.
  - Added explicit `SkImage.dispose()` cleanup right after PNG encoding in both share modals and localized all new strings in `en-US`, `pt-BR`, and `es-ES`.

## [2.65.0] - 2026-12-31

### Added

- **Instagram Stories & Activity Share Cards (`apps/mobile/src/components/ActivityShareModal.tsx`, `apps/mobile/src/utils/activityShareGeometry.ts`, `apps/mobile/src/utils/instagramShare.ts`, `apps/mobile/src/components/CityShareModal.tsx`, `apps/mobile/src/components/SyncSummaryModal.tsx`, `apps/mobile/src/components/LibrarySheet.tsx`, `apps/mobile/modules/rotas-fog-tiles/`, `tests/activityShareGeometry.test.ts`)**:
  - Added 9:16 Cartógrafo de Bolso **Activity Share Cards** (`ActivityShareModal`) with Skia route projection (`projectActivityShareArtwork`), start/end markers, tabular discovery stats (`+X.XX km` new streets, city `%` delta, total distance, Explorer Level), Cappuccino/Limoncello discovery stamp badges, and `rotas.cc` watermark.
  - Added **Share story** entry points in `SyncSummaryModal` (post-recording, GPX import, and Strava webhook sync) and `LibrarySheet` (any past recorded or imported activity).
  - Added **Transparent Sticker** mode to both `ActivityShareModal` and `CityShareModal` (alongside **Paper atlas** and **Dark field**) for overlaying transparent PNGs onto photos in Instagram Stories.
  - Added direct native `instagram-stories://share` handoff via `UIPasteboard` (`com.instagram.sharedSticker.backgroundImage` / `stickerImage`) with `LSApplicationQueriesSchemes` (`instagram-stories`) and automatic fallback to the native iOS Share Sheet (`expo-sharing`).
  - Localized all new share card strings across `en-US`, `pt-BR`, and `es-ES` in both `packages/core/src/locales/` and `src/i18n/locales/`, and added unit tests in `tests/activityShareGeometry.test.ts`.

## [2.64.1] - 2026-12-31

### Fixed

- **Web Progress Northern Barcelona / Large-City Street Cutoff Parity (`src/pages/Analytics.tsx`, `src/utils/webAnalyticsHelpers.ts`, `tests/webAnalyticsProgress.test.ts`)**:
  - Enabled uncapped `coveredPolylines` / `uncoveredPolylines` rendering (`collectPolylines = true`) in Web Progress so 100% of streets across large cities (including northern Barcelona districts like Horta and Nou Barris) render without hitting the 24,000-segment cutoff.
  - Matched mobile's `24 m` GPS matching tolerance (fixing dashed gaps on wide avenues), passed `remainingChunks` to `accumulator.addRoadData` to distribute segment caps evenly across chunks, added road-chunk retry with backoff (`fetchRoadChunkWithRetry`), and auto-rehydrated legacy cached cities lacking polylines on focus.

### Added

- **Cross-Platform Parity Ledger (`docs/CROSS_PLATFORM_PARITY_LEDGER.md`)**:
  - Documented the complete inventory of iOS features, bug fixes, and scale guardrails across Fog of War, Progress, Planner, Gamification, and Sync with live status tracking for **iOS → Web → Android**.

## [2.64.0] - 2026-12-31

### Added

- **Road-Verified Completed City Block Clearing in iOS Fog of War (`packages/core/src/blockCompletion.ts`, `apps/mobile/src/utils/cityCoverageRunner.ts`, `apps/mobile/src/storage/db.ts`, `apps/mobile/modules/rotas-fog-tiles/`, `apps/mobile/src/map/RotasMap.tsx`, `tests/blockCompletion.test.ts`, `tests/nativeTileReliability.test.ts`)**:
  - Added `extractCompletedBlocksFromRoadData(elements, activityGrid, toleranceMeters)` in `@rotas/core` so background city discovery (`cityCoverageRunner.ts`) compares GPS tracks directly against the real Overture street graph as chunks stream in, extracting compact 4–12 vertex completed block rings (only where `>= 95%` of perimeter is covered and zero uncompleted interior streets exist) while immediately discarding raw road segments.
  - Added a dedicated `completed_blocks` SQLite table (`saveCompletedBlocksForCity` / `loadAllCompletedBlocks`, capped at 2,500 per city / 5,000 total) and wired `setFogCompletedBlocks` through `RotasMap.tsx` → `RotasFogTilesModule.swift`.
  - Implemented pure-Swift scanline odd-even polygon rasterization into the 256×256 fog mask for persistent road-verified blocks (cached in RAM & `rotas-fog-tiles-v7` disk cache via `blocksFingerprint`), achieving 100% accuracy on squares, triangles, rotated Eixample blocks, and large plazas/parks while keeping blocks with unwalked interior alleys fogged.

## [2.63.0] - 2026-12-31

### Fixed & Changed

- **Web Progress Map Zoom-Out & Disappearing Boundaries Fix + Mobile UI Parity (`src/pages/Analytics.tsx`, `src/utils/webAnalyticsHelpers.ts`, `tests/webAnalyticsProgress.test.ts`)**:
  - Fixed a race condition where cloud coverage sync (`/api/coverage`) matched cached rows strictly by `${divisionId}:${sport}`, wiping out locally cached city polygons, country codes, and covered/uncovered street segments whenever mobile (`sport: 'all'`, Overture IDs) and web (`sport: 'bike'`, Overpass IDs) rows differed.
  - Replaced the worldwide `fitBounds` across all synced activities with `pickInitialFocusTarget`, focusing once on the current/top city (or single most recent activity) and preventing late-arriving async loads from hijacking the camera after user selection.
  - Brought Web Progress to visual and functional parity with Mobile Progress: removed the aggregate "Cities completed" and "Combined coverage" KPI number cards and oversized refresh button, and added the accessible **Cities | Recent** segmented tab switcher, **Current city** spotlight card (with **Share** and **Plan nearby** actions), horizontal **country filter chips** (filtering the list and focusing the map), and compact `% / km / A–Z` sort pill.
  - Added automated regression tests in `tests/webAnalyticsProgress.test.ts`.

## [2.62.1] - 2026-12-31

### Fixed

- **Enclosed City Block Fog of War Clearing on iOS (`apps/mobile/modules/rotas-fog-tiles/ios/RotasFogTilesModule.swift`, `tests/nativeTileReliability.test.ts`)**:
  - Replaced the fixed `64 px` enclosed-block flood-fill padding with a meter-based dynamic margin (`~180 m`, capped at `512 px`) and adaptive `stepPx` (`gridN <= 130` cells) so completed city blocks crossing tile edges at `z16–z18` no longer leak into exterior fog.
  - Raised single-block thresholds (`maxAreaM2 = 15_500`, `maxSpanM = 175`) so 45°-rotated and larger single blocks (such as Barcelona Eixample blocks) clear cleanly while multi-block spans with unwalked interior streets stay fogged.
  - Widened `seenSegs` endpoint quantization to 11-bit bins (`[-640, +3454]` px) to avoid edge clamping in high-zoom padding zones, bumped the fog disk cache to `rotas-fog-tiles-v6`, and added automated regression tests.

## [2.62.0] - 2026-12-31

### Added

- **Web Parity Phase 4 — Strava Auto-Sync UX, Sync Summary & 9:16 Share Cards (`src/api/strava.ts`, `src/components/SyncSummaryModal.tsx`, `src/components/CityShareModal.tsx`, `src/pages/Settings.tsx`, `src/pages/Analytics.tsx`)**:
  - Added **Strava auto-sync** Connect/Disconnect and rate-limit-safe historical backfill runner (`POST /api/strava/backfill` with live batch progress & cancel) in Web Settings (`Settings.tsx`).
  - Added `SyncSummaryModal` on Web after GPX/TCX/FIT imports or Strava historical backfills with a direct CTA to Progress (`/analytics`).
  - Added HTML5 Canvas **1080×1920 (9:16) City Progress Share Card** (`CityShareModal.tsx`) with **Paper atlas** and **Dark field** themes, polygon-clipped street network rendering, Explorer Level badge, and 1-click Web Share API / PNG download from every city card in Progress.

## [2.61.0] - 2026-12-31

### Added

- **Web Parity Phase 3 — Multi-Waypoint Overture Planner & Unified Route Library (`src/components/NavigateBar.tsx`, `src/pages/Planner.tsx`, `src/components/LibraryModal.tsx`, `src/utils/savedRoutesStorage.ts`, `src/components/Sidebar.tsx`, `src/components/TopNav.tsx`)**:
  - Upgraded Web Explore Navigation (`NavigateBar` + `Planner.tsx`) to support multi-waypoint `A → B → C → …` routes (up to 10 stops), stop removal, loop-back toggle, Cartógrafo de Bolso styling, and unified Cloudflare Worker `POST /api/plan` Overture pedestrian/cycling routing (matching iPhone).
  - Added a unified **My routes** (`LibraryModal`) accessible from `TopNav` with **Saved plans | Recorded | Imported** tabs, paginated rendering (40 items per page), GPX export, preview launch, and delete support, plus a 1-click **Save** action in the route results sidebar.

## [2.60.0] - 2026-12-30

### Added

- **Web Parity Phase 2 — Country-Grouped Progress & Unified Gamification (`packages/core/src/achievements.ts`, `packages/core/src/quests.ts`, `packages/core/src/medalGeometry.ts`, `src/api/gamification.ts`, `src/components/MasteryMedalSvg.tsx`, `src/components/QuestsAndBadgesModal.tsx`, `src/pages/Analytics.tsx`, `src/api/auth.ts`)**:
  - Promoted `achievements.ts`, `quests.ts`, and `medalGeometry.ts` into `@rotas/core` so Web and iPhone share the exact same mastery tracks, daily/weekly quests, polynomial XP curve, weekly streaks, and Field Atlas medallion geometry.
  - Added `<MasteryMedalSvg />` (all 6 tier-evolving Field Atlas SVG silhouettes) and `<QuestsAndBadgesModal />` on Web with the dark-ink Explorer Level & Rank header, Daily/Weekly quests with Claim & Claim all synced via `GET/POST /api/gamification`, 2-column Collector's Medal Grid, Badge Inspection 5-tier roadmap, and the 8-rank Cartographer Guild Explorer Ranks & XP Guide.
  - Upgraded Web Progress (`/analytics`) with the Cartógrafo de Bolso warm paper/ink palette, Explorer Level HUD card, and ISO-2 country-grouped city list with localized country names and flags.

## [2.59.0] - 2026-12-30

### Fixed

- **Vite Dual-React `useRef` Crash in pnpm Workspace (`vite.config.ts`, `tests/viteConfig.test.ts`)**:
  - Added `resolve.dedupe: ['react', 'react-dom']` to `vite.config.ts` so dependencies with optional React peers (such as `posthog-js/react`) resolve to the root `react@19.2.7` instead of `apps/mobile`'s `react@19.3.0`, and added a unit regression test.

### Added

- **Web PWA Feature Parity Plan & Phase 1 Foundation (`docs/WEB_FEATURE_PARITY_PLAN.md`, `packages/core/src/tokens.ts`, `src/style.css`, `src/router.tsx`, `src/components/TopNav.tsx`, `src/components/MobileBottomNav.tsx`, `src/components/ui/Button.tsx`, `src/utils/*`, `package.json`, `vite.config.ts`)**:
  - Documented the 4-phase Web PWA Feature Parity plan (Cartógrafo de Bolso + `@rotas/core` foundation, country-grouped Progress + unified Gamification, multi-waypoint Overture Planner + unified Library, and Strava auto-sync + 9:16 Share Cards).
  - Promoted the **Cartógrafo de Bolso** design tokens (`COLORS`, `RADIUS`, `SPACING`) into `@rotas/core` and Tailwind v4 `@theme` variables, wired `@rotas/core` as a workspace dependency in the Web PWA, replaced 7 duplicated web utilities (`coverageMatcher`, `divisionCoverage`, `blockCompletion`, `routeTimeline`, `routeSharing`, `liveNavigation`, `gpxExport`) with `@rotas/core` re-exports, and refreshed Web chrome (`TopNav`, `MobileBottomNav`, `Button`, PWA manifest theme color `#F7F4EE`) to match iPhone.

## [2.58.2] - 2026-12-30

### Fixed

- **Intermittent Partial / Half-Baked Native Tile Rendering on iOS (#64) (`apps/mobile/modules/rotas-fog-tiles/ios/RotasFogTilesModule.swift`, `apps/mobile/modules/rotas-fog-tiles/client.ts`, `apps/mobile/modules/rotas-fog-tiles/index.ts`, `apps/mobile/src/map/RotasMap.tsx`, `tests/nativeTileReliability.test.ts`)**:
  - Hardened `FogTileEngine`'s loopback `NWListener` to prefer the `.loopback` interface, monitor `.failed`/`.cancelled`/`.waiting` state transitions, probe `/health` on `UIApplication.willEnterForegroundNotification` / `didBecomeActiveNotification`, auto-restart when iOS reclaims the listening socket after backgrounding, and emit `onTileServerRestarted` to JS.
  - Hardened `NWConnection` handling with fragmented HTTP header buffering (`\r\n\r\n`), explicit `connection.cancel()` after `.contentProcessed`, separate `networkQueue` vs. semaphore-bounded `renderQueue` (max 4 concurrent renders), and `Cache-Control: no-store` on empty/fallback or live-dirty tile responses.
  - Fixed `setFogActivities` dedup caching so cache hits always fetch the current live port/generation instead of returning a stale pre-restart URL, and serialized `setFogActivities`, `setFogClearCompletedBlocks`, and `setTrackTileStyle` in `RotasMap.tsx` alongside foreground/restart `<RasterSource>` recovery.
  - Added automated regression tests in `tests/nativeTileReliability.test.ts` covering port-restart cache invalidation, empty URL normalization, restart subscriptions, and native/map reliability invariants.

## [2.58.1] - 2026-12-30

### Added

- **Mandatory PR Performance Reviewer Agent & Skill (`.agents/skills/pr-performance-reviewer/SKILL.md`, `.agents/AGENTS.md`)**:
  - Added a dedicated read-only `pr-performance-reviewer` workspace skill and mandatory PR review gate in `.agents/AGENTS.md` that automatically audits every opened PR for Skia/Metal GPU budgets, React Native virtualization & hook safety, MapLibre Fabric rules, 2,000+ route OOM guardrails, Cloudflare Worker 10 ms CPU limits, and Web PWA performance, posting a Proof of Safety checklist and `APPROVED_FOR_MERGE` verdict on the PR before merging.

## [2.58.0] - 2026-12-30

### Added

- **Cross-Worktree iOS Build Acceleration (`scripts/ios-push-js.sh`, `apps/mobile/plugins/withCcache.js`, `apps/mobile/app.config.ts`, `package.json`, `docs/AGENT_GUIDE_MOBILE_IOS.md`)**:
  - Added the `withCcache` Expo config plugin (`apple.ccacheEnabled: "true"`) and path-normalized `~/Library/Preferences/ccache/ccache.conf` so C/C++/ObjC++ pods (`@shopify/react-native-skia`, `react-native-reanimated`, etc.) share compiled objects across git worktrees.
  - Added `pnpm run mobile:ios:push-js` (`scripts/ios-push-js.sh`) to APFS-clone `main`'s prebuilt Release `Rotas.app`, bundle a worktree's JS/assets + Hermes bytecode, re-sign the top-level `.app` without touching nested widget/framework signatures, and install/launch on `IcoPhone` in ~15 seconds whenever native-defining files haven't changed (even in fresh worktrees without `apps/mobile/ios/`).

## [2.57.0] - 2026-12-30

### Changed

- **Field Atlas Medallions & Redesigned Badge Celebration / Inspection UI (`apps/mobile/src/components/MasteryMedal.tsx`, `apps/mobile/src/utils/medalGeometry.ts`, `apps/mobile/src/components/BadgeCelebrationModal.tsx`, `apps/mobile/src/components/QuestsAndBadgesModal.tsx`, `apps/mobile/src/components/SyncSummaryModal.tsx`, `apps/mobile/src/utils/achievements.ts`, locales)**:
  - Built a reusable GPU-rendered Skia `<MasteryMedal />` with tier-evolving Field Atlas silhouettes (dashed parchment stamp for **Locked**, hammered stitched coin for **Bronze**, faceted compass octagon for **Silver**, 16-scallop cartographer wax seal for **Gold**, heraldic diamond shield for **Platinum**, and 12-point obsidian & 24k gold compass rosette for **Legend**).
  - Split `BadgeCelebrationModal` into two purpose-built experiences aligned with `tokens.ts`: a full-screen warm-ink (`#1C1B18`) unlock celebration with subtle Skia topographic contour rings and a bottom pill CTA (`Next badge` / `Continue`), and a native swipe-to-dismiss iOS `pageSheet` on warm paper (`#F7F4EE`) for badge inspection with a 5-tier medallion silhouette stepper and header-docked navigation.
  - Upgraded the **Badges** tab in `QuestsAndBadgesModal` to a 2-column Collector's Medal Grid (replacing the dimmed `0.65` maxed-row opacity with a warm gold `Max` seal) and updated `SyncSummaryModal` unlocked badge rows to display tier-accurate mini medallions.

## [2.56.0] - 2026-12-30

### Added

- **Explorer Ranks Progression List (`apps/mobile/src/components/QuestsAndBadgesModal.tsx`, locales)**:
  - Added an **Explorer ranks** card inside the Explorer rank & XP sheet displaying all 8 ranks from `Lv. 1–4` to `Lv. 50+`, with checkmarks for unlocked ranks, a highlighted **Current** row and tag for the active rank, and level ranges plus cumulative XP milestones for upcoming ranks.

## [2.55.6] - 2026-12-30

### Fixed

- **Dense Metro Municipality Discovery & Accurate City Denominators (`apps/mobile/src/utils/cityCoverageRunner.ts`, `apps/mobile/app/(tabs)/analytics.tsx`)**:
  - Raised the per-cluster visited municipality limit from `6` → `24` so smaller municipalities inside dense metro areas (such as **Sant Adrià de Besòs** and **Santa Coloma de Gramenet** next to Barcelona) are no longer dropped by area sorting.
  - Added automatic retry on transient `/api/roads` chunk errors and a minimum 75% chunk-completion guard so dropped road chunks can no longer deflate a city's total street length or inflate its `%`.

## [2.55.5] - 2026-12-30

### Fixed

- **CPU-Safe Polygon Seam Union & Regression Tests (`worker/overture.ts`, `tests/overture.test.ts`, `tests/backend.contract.test.ts`, `.agents/AGENTS.md`)**:
  - Added vertex decimation before `polyclip-ts` boolean union on dense multi-island cities (fixing a Cloudflare Free Tier 10 ms CPU `503` on **Porto Alegre**).
  - Added unit regression test for `mergeTilePolygons` seam dissolution and live contract test verifying full stitched bounds for both **Lisboa** and **Porto Alegre** (`8/8` passing).
  - Enforced the **Regression Test Requirement** in `.agents/AGENTS.md` so every bug fix ships with an automated regression test.

## [2.55.4] - 2026-12-30

### Fixed

- **Dissolve Internal Tile-Seam Lines on Split City Polygons (`worker/overture.ts`, `polyclip-ts`)**:
  - Replaced raw `MultiPolygon` concatenation in `mergeTilePolygons` with exact 2D polygon boolean union (`polyclip-ts`), removing internal buffered vector-tile seam lines across multi-tile cities like **Lisboa**, **Loures**, and **Porto Alegre** and bumping the `/api/neighborhoods` edge cache to `v8`.

## [2.54.3] - 2026-12-30

### Fixed

- **Merge Split PMTiles City Polygons Across Tile Boundaries (`worker/overture.ts`)**:
  - Merged `Polygon` / `MultiPolygon` fragments sharing the same Overture `division_id` across adjacent z10/z12 vector tiles (instead of keeping only the largest single-tile piece), fixing vertical tile-seam clipping on cities like **Lisboa** and **Loures**, and bumped the `/api/neighborhoods` edge cache key to `v7`.

## [2.54.2] - 2026-12-30

### Fixed

- **Full-City Street Grid Coverage on 9:16 Share Card (`apps/mobile/src/utils/cityShareGeometry.ts`, `apps/mobile/src/components/CityShareModal.tsx`)**:
  - Removed the early `22,000`-segment cutoff that dropped road chunks after the southwest corner of large cities like Barcelona, simplified sub-18 m curve micro-vertices so all 16 chunks load cleanly across the entire city, and clipped explored/unvisited streets to the city boundary polygon via Skia `<Group clip={boundaryPath}>`.

## [2.54.1] - 2026-12-30

### Changed

- **City Share Card Street Grid (`apps/mobile/src/utils/cityShareGeometry.ts`, `apps/mobile/src/components/CityShareModal.tsx`)**:
  - Removed the solid gray polygon fill inside the city boundary and automatically fetch + render the city's actual unvisited street network in delicate gray (clipped to the city boundary and cached in-memory) beneath the lush green explored streets.

## [2.54.0] - 2026-12-30

### Added

- **9:16 City Progress Share Card for Instagram Stories (`apps/mobile/src/components/CityShareModal.tsx`, `apps/mobile/src/utils/cityShareGeometry.ts`, `apps/mobile/app/(tabs)/analytics.tsx`, `tests/cityShareGeometry.test.ts`, locales)**:
  - Added a **Share** button to the **Current City** spotlight card and every city row in the **Progress** tab.
  - Renders a clean 9:16 Cartógrafo de Bolso Story poster (selectable **Paper atlas** or **Dark field** themes, zero blue GPS dot or UI clutter) showing the city's gold boundary polygon, unvisited street grid, lush green explored streets, `%` progress bar, `covered / total km`, Explorer Level, and `rotas.cc` watermark, exported via Skia `makeImageFromView` to PNG and shared via the native iOS Share Sheet (`expo-sharing`).

## [2.53.0] - 2026-12-30

### Added

- **Automatic Background City Coverage Discovery (`apps/mobile/src/utils/cityCoverageRunner.ts`, `apps/mobile/src/api/stravaBackfill.ts`, `apps/mobile/app/(tabs)/analytics.tsx`, `apps/mobile/app/_layout.tsx`, `apps/mobile/src/store/useMobileStore.ts`)**:
  - Extracted an OOM-safe, chunked background city discovery & street coverage runner that automatically executes right after Strava historical backfill completes (and on app startup / Progress mount whenever activities exist with empty cached cities).
  - Streams each computed city (starting with the largest cluster, e.g. Barcelona) immediately into SQLite, D1 cloud, and the Progress tab map & list via `citySyncVersion`, so city borders and discovery percentages populate automatically without any manual recompute button.

## [2.52.2] - 2026-12-30

### Changed

- **Automatic First-Time Strava Sync (`apps/mobile/app/(tabs)/settings.tsx`, `apps/mobile/src/api/stravaBackfill.ts`, `apps/mobile/src/store/useMobileStore.ts`)**:
  - Removed the manual **Import Strava history** button from Settings. Connecting Strava for the first time now automatically kicks off the background historical backfill (persisting `stravaBackfilledAthleteId` once complete), while the live Strava webhook handles all new activities automatically going forward.

## [2.53.0] - 2026-12-30

### Added

- **Unified RPG Progression System, Explorer Ranks, Weekly Streaks & Achievement Explanations (`packages/core/src/progression.ts`, `apps/mobile/src/utils/achievements.ts`, `apps/mobile/src/utils/quests.ts`, `apps/mobile/src/components/QuestsAndBadgesModal.tsx`, `apps/mobile/src/components/BadgeCelebrationModal.tsx`, `worker/gamification.ts`, `migrations/0006_gamification_state.sql`, `docs/GAMIFICATION_AND_PROGRESSION_DESIGN.md`, `tests/progression.test.ts`, locales)**:
  - Replaced the flat `100 XP/level` hybrid calculation with a shared polynomial RPG curve ($\Delta\text{XP}(L) = \text{round}_{50}(150 \times L^{1.35})$) in `@rotas/core`, unifying XP across new Fog-of-War streets (`+120 XP/km`), Mastery badge level-up bonuses (`+150` to `+2,500 XP`), cat encounters (`+75` / `+150 XP`), daily/weekly quests, and sport-adjusted distance (`+15 XP/km`).
  - Added 8 **Cartographer Guild Explorer Ranks** (_Street wanderer_ → _World chronicler_), Strava-style **Weekly Streaks** with earnable **Streak Freezes** (1 freeze per 4 consecutive weeks, max 2 stored), and rebalanced `city_mastery` early milestones (`1%`, `2%`, `5%`...) for large cities.
  - Added explanatory subtitles to every Quest and Mastery Badge row, upgraded `BadgeCelebrationModal` inspection mode with track descriptions, lore quotes, next-level XP previews, and a 5-tier **Bronze → Legend** milestone roadmap, and made both the Explorer Level banner (**XP Guide & Breakdown**) and Companion coins (**Companion Codex** for Cappuccino & Limoncello) tappable.
  - Added Cloudflare D1 migration `0006_gamification_state.sql` and authenticated `GET`/`POST /api/gamification` endpoints for cloud-syncing quest XP, claimed periods, and streak freezes.

## [2.52.1] - 2026-12-30

### Fixed

- **Strava OAuth Browser Callback Routing (`wrangler.jsonc`, `worker/strava.ts`)**:
  - Added `"run_worker_first": ["/api/*"]` to Cloudflare Workers `assets` config so browser `Accept: text/html` navigations to `/api/strava/callback` always execute the Worker instead of falling back to the SPA `index.html`.
  - Upgraded the mobile `/api/strava/callback` response to return a clean auto-redirecting HTML confirmation page with a fallback **Open Rotas** deep-link button (`rotas://settings?strava=connected`).

## [2.52.0] - 2026-12-30

### Added

- **Gradual Strava Historical Backfill & Local Backup CLI (`worker/strava.ts`, `apps/mobile/src/api/stravaBackfill.ts`, `apps/mobile/app/(tabs)/settings.tsx`, `scripts/backup-strava.mjs`, `tests/stravaWebhook.test.ts`, locales)**:
  - Added `POST /api/strava/backfill` using `summary_polyline` decoding (100 activities per 1 Strava read call, bulk-upserted into D1 with `429` rate-limit protection) so importing 2,000–3,000 historical activities uses only ~20–30 API reads.
  - Added background **Import Strava history** runner with live batch/activity progress UI and Pause/Cancel control in **Settings → Account**, suppressing achievement/summary popups until the bulk import finishes.
  - Added `pnpm run strava:backup` (`scripts/backup-strava.mjs`, supporting `STRAVA_ACCESS_TOKEN` or `--from-d1`) to save raw Strava payloads and Rotas-ready GeoJSON tracks to gitignored `.backups/strava/`.

## [2.51.0] - 2026-12-30

### Added

- **Live Strava Webhook & Mobile Auto-Sync Summary (`worker/strava.ts`, `apps/mobile/src/api/client.ts`, `apps/mobile/app/(tabs)/settings.tsx`, `apps/mobile/app/_layout.tsx`, `apps/mobile/app/+native-intent.tsx`, locales)**:
  - Activated Cloudflare Worker Strava secrets (`STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `STRAVA_WEBHOOK_VERIFY_TOKEN`, `STRAVA_WEBHOOK_SUBSCRIPTION_ID`) and registered the live Strava Push Subscription (`#406355`) against `https://www.rotas.cc/api/webhooks/strava`.
  - Added `format=json` OAuth URL support to `GET /api/strava/connect` and added **Strava auto-sync** Connect/Disconnect controls in **Settings → Account**.
  - Added automatic foreground & startup cloud-sync detection in `_layout.tsx`: whenever new activities arrive in the background (e.g., from Strava's webhook), Rotas automatically calculates new streets discovered, city progress delta, new badge level-ups, and Cappuccino/Limoncello encounters, presenting `SyncSummaryModal` as soon as you open the app.

## [2.50.0] - 2026-12-30

### Changed

- **Cartógrafo de Bolso (Pocket Cartographer) Design System (`apps/mobile/src/theme/tokens.ts`, `QuestsAndBadgesModal.tsx`, `GlassSurface.tsx`, `analytics.tsx`, `settings.tsx`, `_layout.tsx`, `achievements.ts`, locales)**:
  - Introduced shared paper-and-ink semantic design tokens (`#F7F4EE` canvas, `#FFFFFF` surface, `#EFEAE0` muted, `#1C1B18` ink, `#66625A` secondary, `#E6E0D6` border, `#3F5E45` brand primary, `#D99B26` reward gold, `#B84A39` danger) and muted tier metals (`#A97142` Bronze, `#7E8B99` Silver, `#D99B26` Gold, `#4B8FB3` Platinum).
  - Applied anti-slop rules across `QuestsAndBadgesModal`, `Progress`, `Settings`, and map overlays: removed colored `borderLeftWidth` stripes, replaced rainbow icon tints with warm-neutral `#F2EDE4` icon circles, upgraded `EncounterCoin` with double metallic rings + overlapping count pills + dashed `Discover more` slot, split Badges into `In progress` / `Maxed` eyebrow sections, and switched map overlay pills/buttons to high-contrast warm-paper (`rgba(247, 244, 238, 0.94)` + `1px` border) so street labels never bleed through.

## [2.49.0] - 2026-12-30

### Added

- **Quests & Badges 1-Column Idle-Game Modal (`apps/mobile/src/components/QuestsAndBadgesModal.tsx`, `apps/mobile/src/utils/quests.ts`, `apps/mobile/src/store/useMobileStore.ts`, `apps/mobile/app/(tabs)/analytics.tsx`, locales, `tests/quests.test.ts`)**:
  - Replaced the 2-column Badges grid with a vertical 1-column **Quests & Badges** modal featuring a fixed dark **Explorer Lv.** XP header card, **Daily | Weekly | Badges** segmented tabs with claimable count badges, live reset countdowns, and a **Claim all** button (shown when `>= 2` quests are claimable).
  - Implemented data-driven Daily and Weekly quests (sessions, new streets, distance, streak, active days, mascot encounters) with automatic sorting (`claimable` → `in_progress` by `%` desc → `claimed`), persisted claims & XP progression, and `BadgeRow` items with tier-colored left accent bars (`borderLeftWidth: 3`), quick filters (`All`, `Near unlock`, `Maxed`) with empty states, and a compact horizontal **Cappuccino & Limoncello** strip at the top of the **Badges** tab.

## [2.48.2] - 2026-12-30

### Fixed

- **GPX & TCX Sport Detection on Import (`packages/core/src/activityParser.ts`, `tests/activityParser.test.ts`)**:
  - Parsed GPX `<type>` (including Strava's `<type>cycling</type>`, `<type>running</type>`, numeric type codes, and track-name fallbacks) and TCX `<Activity Sport="...">` attributes so imported bike rides and runs are saved with the right sport (`bike` / `run` / `walk`) instead of defaulting to `walk`.

## [2.48.1] - 2026-12-30

### Fixed

- **iOS Share `.gpx` "Unmatched Route" Fix (`apps/mobile/app/+native-intent.tsx`, `apps/mobile/app/_layout.tsx`, `apps/mobile/src/store/useMobileStore.ts`)**:
  - Added Expo Router `+native-intent.tsx` to intercept incoming iOS `file://` / `rotas:///private/...-Inbox/*.gpx` URLs before Expo Router attempts to match them as a screen route, redirecting cleanly to the map and opening the **Import as activity / Open as route** prompt.
- **Show Discovered Cappuccino & Limoncello in Import/Sync Summary (`apps/mobile/src/utils/cityProgressUpdater.ts`, `apps/mobile/src/components/SyncSummaryModal.tsx`, locales)**:
  - Returned `discoveredCats` from `computeNewActivitiesImpact` and rendered a **Mascots found!** card inside `SyncSummaryModal` showing each discovered cat's illustration, name, and rarity badge (tappable to open the full-screen celebration modal), including when importing via the iOS Share Sheet.

## [2.48.0] - 2026-12-30

### Added

- **Local Backend Ops Dashboard & Daily Health Digest (`scripts/ops-report.mjs`, `package.json`)**:
  - Added `pnpm run ops:report` (CLI & `--json` daily digest) and `pnpm run ops:dashboard` (local web dashboard on `http://127.0.0.1:4311`) showing live `/api/health` latency, Cloudflare D1 storage/read/write Free Tier quota bars, D1 table counts (`users`, `activities` + 24h/7d growth, `coverage`, `live_tracks`, `strava_connections`), latest Worker deployment, and—when `CLOUDFLARE_API_TOKEN` is set in `.env.local`—24h Worker invocations, error rates, CPU p50/p99, and recent error logs.

## [2.47.1] - 2026-12-30

### Added

- **Live Recording GPS Breadcrumb Track (`apps/mobile/src/map/RotasMap.tsx`)**:
  - Rendered the active recording's `liveTrail` directly on MapLibre (`live-trail-casing` + `live-trail-line`, emerald `#16a34a` with crisp white halo connected seamlessly to the current GPS dot) so you can see the exact path you've already walked/run/ridden in real time while recording.

## [2.47.0] - 2026-12-30

### Added

- **iOS Share `.gpx` File With Rotas (`apps/mobile/app.config.ts`, `apps/mobile/ios/Rotas/Info.plist`, `apps/mobile/app/_layout.tsx`, locales)**:
  - Registered `com.topografix.gpx` document type & UTType in iOS so sharing/opening `.gpx` files from Files, WhatsApp, Strava, AirDrop, or Safari offers **Rotas** and prompts whether to **Import as activity** (saving locally/cloud + updating city progress & cat encounters) or **Open as route** (launching directly in Planner to preview or follow turn-by-turn).
- **Strava OAuth & Webhook Auto-Sync Backend (`migrations/0005_strava_connections.sql`, `worker/strava.ts`, `worker/index.ts`, `tests/stravaWebhook.test.ts`)**:
  - Added D1 `strava_connections` migration and Cloudflare Worker endpoints for Strava OAuth (`/api/strava/status`, `/api/strava/connect`, `/api/strava/callback`, `/api/strava/disconnect`) and real-time Strava Webhooks (`GET`/`POST /api/webhooks/strava`) that automatically ingest newly saved Strava activities and GPS streams into D1 via `ctx.waitUntil`.
- **Retroactive Cat Encounter Discovery on Imports & Syncs (`apps/mobile/src/utils/cityProgressUpdater.ts`)**:
  - Imported GPX/TCX files and cloud/Strava-synced activities now retroactively check if your track passed within 45 m of **Cappuccino** or **Limoncello** on that date, awarding the encounter and leveling up the **Cat spotter** RPG Mastery badge.

## [2.46.4] - 2026-12-29

### Fixed

- **Novelty Routing Street Deduplication for Large Libraries (`packages/core/src/noveltyRouter.ts`, `apps/mobile/src/routing/mobilePlanner.ts`, `tests/noveltyRouter.test.ts`)**:
  - Replaced raw activity point capping with `clipAndDedupeActivitiesForBbox`, which deduplicates repeated street traversals using ~12 m undirected spatial cell pairs and raises the on-device budget to `120,000` unique points.
  - Prevents hundreds of repeated commute tracks (e.g., 2,276 activities in Barcelona) from exhausting the point cap and evicting older explored streets out of the novelty graph.

## [2.46.3] - 2026-12-29

### Changed

- **Zero-Warning Lint Cleanup Across Web & Mobile (`src/`, `apps/mobile/`, `tests/`)**:
  - Resolved all 70 `oxlint` warnings across 20 files (3 `no-unused-vars`, 51 `react(refs)` render-phase ref reads/writes, and 16 `react(set-state-in-effect)` synchronous state updates inside effects), bringing the entire monorepo to **0 errors and 0 warnings**.

## [2.46.2] - 2026-12-29

### Fixed

- **On-Device Novelty Graph Activity Sampling (`apps/mobile/src/routing/mobilePlanner.ts`)**:
  - Added ~14 m spatial decimation when clipping local activities and raised the on-device road graph point budget to `35,000` (while keeping the Worker payload capped at `10,000`), preventing dense 1 Hz recordings in large libraries (2,000+ routes) from truncating older visited streets out of novelty avoidance.

### Added

- **Route Planner Diagnostics Export (`apps/mobile/src/routing/mobilePlanner.ts`, `apps/mobile/app/(tabs)/settings.tsx`, locales)**:
  - Captures a structured `RouteDebugSnapshot` on every planned route (waypoints, bbox, novelty penalty, `includeFootways`, visited vs. unvisited graph edge counts, activity point cap status, and new vs. repeat km) and surfaces a **Share route debug JSON** button inside **Settings → About**.

## [2.46.1] - 2026-12-29

### Fixed

- **Route Preview Locate Me Overlap (`apps/mobile/src/components/RoutePreviewPlayer.tsx`, `apps/mobile/app/(tabs)/planner.tsx`)**:
  - Wired `onHeightChange` (`onLayout`) on `RoutePreviewPlayer` so the GPS Locate Me button dynamically sits 12 px above the route preview dock instead of overlapping its top-right close button.

## [2.46.0] - 2026-12-29

### Added

- **Cappuccino & Limoncello Daily Street Encounters (`apps/mobile/src/utils/catEncounters.ts`, `apps/mobile/src/components/CatEncounterModal.tsx`, `apps/mobile/assets/mascot/limoncello.png`, `apps/mobile/src/native/liveActivity.tsx`, `apps/mobile/src/map/RotasMap.tsx`, `apps/mobile/app/(tabs)/live.tsx`, `apps/mobile/app/(tabs)/planner.tsx`, `apps/mobile/app/(tabs)/analytics.tsx`, `tests/catEncounters.test.ts`, locales)**:
  - Generated a matching hand-drawn explorer mascot illustration for **Limoncello** (tabby & white with golden eyes and yellow backpack) alongside **Cappuccino** (Siamese).
  - Deterministic daily spawns place **Cappuccino** (daily) and **Limoncello** (rare) on unvisited streets nearby, rendered as paw/sparkle quest markers on top of the Fog of War in both **Record** and **Planner**.
  - Walking, running, or riding within 45 m during Live Recording automatically discovers and saves the encounter to SQLite, pushes an instant **Lock Screen & Dynamic Island Live Activity** alert (even while the iPhone is locked), plays a haptic + optional voice cue, and presents a full-screen discovery celebration modal.
  - Added a **Cappuccino & Limoncello** collection card and a 7th RPG Mastery track (**Cat spotter**) inside the **Progress → Badges** modal.

## [2.45.1] - 2026-12-29

### Added

- **Choose on Map in Navigation Place Search (`apps/mobile/src/components/PlaceSearchModal.tsx`, `apps/mobile/app/(tabs)/planner.tsx`, locales)**:
  - Added a **Choose on map** option to the navigation place search modal for both Starting point (**A**) and Destination (**B**), allowing users to drop a starting pin or destination directly by tapping the map, with a live top prompt banner and instant **A** pin preview.

## [2.45.0] - 2026-12-29

### Added

- **Cloud Sync Status Indicator & Clear Device Cache (`apps/mobile/app/(tabs)/settings.tsx`, `apps/mobile/src/store/useMobileStore.ts`, `apps/mobile/src/api/client.ts`, `apps/mobile/app/_layout.tsx`, `apps/mobile/app/(tabs)/live.tsx`, locales)**:
  - Persisted `lastCloudSyncAt` whenever cloud sync succeeds (on app startup, sign-in, recording save, GPX import, or manual Sync Now) and surfaced a live Cloud Sync status banner in **Settings → Account & Cloud Sync** showing whether all activities are saved in the cloud (or how many are pending upload) along with the exact last-synced timestamp.
  - Added **Clear device cache** inside **Settings → My activities** to safely wipe cached city boundaries/progress, native map street tiles, and recent searches while keeping all recorded and imported activities intact.
- **iCloud Sync Roadmap Documentation (`docs/ROADMAP_FUTURE_IDEAS.md`)**:
  - Documented iCloud Sync (CloudKit / iCloud Drive) under the paid Apple Developer Program section since Apple restricts `com.apple.developer.icloud-services` entitlements to paid developer accounts.

## [2.44.0] - 2026-12-29

### Changed

- **Decluttered Progress Sheet & Floating Map HUD (`apps/mobile/app/(tabs)/analytics.tsx`)**:
  - Removed the manual recompute-from-zero button, the `0/19 · X% (km)` subtitle line, the `6/6` badge counter chip, and the inline Badges tab from the Progress bottom sheet.
  - Added a floating top-left circular **Trophy / Badges** glass button on the Progress map (matching the Search button on Planner) that opens the RPG Mastery & Explorer Level screen in a native iOS `pageSheet` modal, alongside floating frosted-glass **Streak** and **This week** pills on the map.
  - Moved the city sort control (`%` / `km` / `A–Z`) out of the sheet header into the **Cities** list toolbar row so it scopes exclusively to the city list.

## [2.43.2] - 2026-12-29

### Changed

- **RPG Fantasy Map Style Redesign (`apps/mobile/src/map/RotasMap.tsx`, `apps/mobile/src/components/LayersSheet.tsx`)**:
  - Updated the mobile **Fantasy** vector map theme to match the custom RPG-like Google Maps design spec: lush `#99cc66` meadow land, `#97d384` forest, `#addd95` shrub/grass, `#ffe3af` sand, `#fdfefe` ice, `#5095d4` water/waterways with `#73def9` water labels, seamless `#f5f5dc` parchment roads (no dark stroke) with `#4c5f76` white-haloed road labels, `#a97a5c` unpaved trails, `#4b3621` city labels (neighborhoods hidden), and hidden buildings/urban landuse blocks.
  - Updated the **Fantasy** theme preview swatch in `LayersSheet` to `#99cc66` / `#f5f5dc` and fixed waterway/casing layer selectors for Minimal and Dark themes as well.

## [2.43.1] - 2026-12-29

### Changed

- **Dynamic Overlap-Free Locate Me Positioning Across All Tabs (`apps/mobile/app/(tabs)/planner.tsx`, `apps/mobile/app/(tabs)/live.tsx`, `apps/mobile/app/(tabs)/analytics.tsx`)**:
  - Replaced hardcoded `bottom` offsets on the GPS Locate button with live `onLayout` dock height tracking (for fixed cards in **Planner** and **Record**) and Reanimated `animatedPosition` tracking (for draggable `BottomSheet`s in **Planner** and **Progress**), so the GPS button always glides 12 px above whatever panel is below without ever overlapping.

## [2.43.0] - 2026-12-29

### Added

- **Recorded vs. External Activity History & Single-Activity Deletion (`apps/mobile/src/components/LibrarySheet.tsx`, `apps/mobile/src/storage/db.ts`, `apps/mobile/src/api/client.ts`, `worker/activities.ts`, locales)**:
  - Expanded **My routes** (`LibrarySheet`) into **Recorded**, **Imported**, and **Saved plans** tabs with a source summary strip (`Rotas` vs `External` activity counts and km), per-activity source pills, and 60-item pagination for large imported libraries.
  - Added single-activity delete (`DELETE /api/activities?id=<id>` + local SQLite + store removal) on both recorded and imported activities for easy management and debugging.

## [2.42.0] - 2026-12-29

### Added

- **RPG Tiered Mastery System & Full-Screen Celebration Showcase (`apps/mobile/src/utils/achievements.ts`, `apps/mobile/src/components/BadgeCelebrationModal.tsx`, `apps/mobile/src/components/SyncSummaryModal.tsx`, `apps/mobile/app/(tabs)/analytics.tsx`, `tests/achievements.test.ts`, locales)**:
  - Upgraded Badges into 6 evolving RPG Mastery tracks (**Distance**, **Daily streak**, **City conqueror**, **Cities explored**, **World traveler**, **Sessions**) that level up continuously across **Bronze → Silver → Gold → Platinum → Legend** tiers with an overall **Explorer Level** banner.
  - Added a full-screen Zepp-style dark celebration carousel (`BadgeCelebrationModal`) with radial sunburst glow, metallic tier emblems, `Lv.X` crests, `<` / `>` swipe navigation, and pagination dots—accessible both from newly leveled-up chips in `SyncSummaryModal` and by tapping any mastery card in **Progress → Badges**.

## [2.41.0] - 2026-12-29

### Added

- **Post-Upload & Recording Discovery Summary (`apps/mobile/src/utils/cityProgressUpdater.ts`, `apps/mobile/src/components/SyncSummaryModal.tsx`, `apps/mobile/app/(tabs)/live.tsx`, `apps/mobile/app/(tabs)/settings.tsx`)**:
  - Automatically recomputes touched cities after saving a recording, importing GPX/TCX/ZIP files, or syncing new cloud activities, and presents a native Discovery Summary sheet showing total km, real activity date/range, new streets discovered (`+X.XX km`), per-city before → after `%` progress bars, and newly unlocked badges.
- **Progress Tab Redesign (`apps/mobile/app/(tabs)/analytics.tsx`)**:
  - Added live GPS blue dot + heading beam and a bottom-right thumb-zone **Locate me** button on the Progress map.
  - Added a **Current city** spotlight card with a **"Plan nearby"** shortcut, inline progress bars on every city row, and a **Recent** activity impact history tab (`Cities | Recent | Badges`).

### Changed

- **Map-First Planner & Thumb-Zone Ergonomics (`apps/mobile/app/(tabs)/planner.tsx`, `apps/mobile/app/(tabs)/live.tsx`)**:
  - Planner now opens as an unobstructed map for casual browsing with a compact **"Plan route"** pill; tapping it opens the Gap Fill / Draw / Navigate dock (with a close button to return to browsing).
  - Moved **Search** to the top-left and moved **Locate me** into the bottom-right thumb zone across **Record**, **Planner**, and **Progress**.
- **Real GPX / TCX Activity Dates (`packages/core/src/activityParser.ts`, `tests/activityParser.test.ts`)**:
  - Extracted real `<time>` timestamps from GPX `<metadata>` / `<trkpt>` and TCX `<Id>` / `<Time>` instead of defaulting to the import date, with unit tests.

## [2.40.0] - 2026-12-29

### Added

- **On-Device Cached Road Graph for Instant Multi-Waypoint Routing (`packages/core/src/noveltyRouter.ts`, `apps/mobile/src/routing/mobilePlanner.ts`, `tests/noveltyRouter.test.ts`)**:
  - Shared `buildNoveltyRoadGraph` and `solveOnNoveltyRoadGraph` in `@rotas/core` so mobile caches a ~3 km × 3 km Overture road graph locally in RAM on the first Navigate tap and solves every subsequent `B → C → D → ...` stop (and Loop toggle) directly on-device in ~2–5 ms with zero server round-trips, falling back automatically to `/api/plan` if stops span outside the cached area.

## [2.39.0] - 2026-12-29

### Added

- **iOS Deep-Link Handoff for Shared Route Links (`src/pages/Preview.tsx`, `src/router.tsx`, `apps/mobile/app/preview.tsx`, `apps/mobile/app/(tabs)/planner.tsx`, locales)**:
  - Opening a shared `https://www.rotas.cc/preview?route=...` link on iOS now automatically attempts to open the installed Rotas iPhone app via the `rotas://preview?...` custom protocol and displays an **"Open in Rotas app"** button.
  - Unified `?route=` (and backwards-compatible `?r=`), `name`, `mode`, and `distance` parameters across Web and Mobile, auto-framed the shared route on arrival, and added safe close navigation when cold-launched from a link.

## [2.38.1] - 2026-12-28

### Changed

- **Instant Multi-Point Tap Chaining in Planner (`apps/mobile/app/(tabs)/planner.tsx`)**:
  - Tapping the map in **Navigate** mode now immediately chains and routes `A → B → C → ...` from the very first tap instead of stopping on a single-pin popup card, and keeps the camera steady when appending subsequent stops so you can rapidly tap across blocks.

## [2.38.0] - 2026-12-28

### Changed

- **Hide City Labels Under Fog of War & Dashed Current-City Boundary (`apps/mobile/src/map/RotasMap.tsx`, `apps/mobile/src/store/useMobileStore.ts`)**:
  - Hid `place-name` city/neighborhood map labels whenever Fog of War is active so the fog veil stays clean.
  - Rendered the boundary of the city containing your GPS pin as a crisp dashed outline on top of the Fog of War (resolved offline from cached cities first, with edge-cached Overture fallback) so you can see your city limits and explored progress through the fog.

## [2.37.0] - 2026-12-28

### Changed

- **Shared Map Camera Across All Tabs & Isolated Progress Layers (`apps/mobile/src/store/useMobileStore.ts`, `apps/mobile/src/map/RotasMap.tsx`, `apps/mobile/app/(tabs)/analytics.tsx`)**:
  - Synchronized map camera position (`center`, `zoom`, `bearing`) across **Record**, **Planner**, and **Progress** tabs via `sharedMapCamera` so switching tabs always keeps your exact map view.
  - Kept **Record** and **Planner** sharing all layer options (`mapTheme`, Fog of War, activity tracks, track color/opacity, completed blocks), while isolating **Progress** to its own clean Classic map style without inheriting Record/Planner layer settings.

## [2.36.1] - 2026-12-28

### Changed

- **Fix GPX/TCX/GeoJSON Import on iOS Hermes (`packages/core/src/activityParser.ts`, `tests/activityParser.test.ts`)**:
  - Replaced bare `crypto.randomUUID()` calls with a Hermes-safe `generateActivityId()` fallback so importing GPX/TCX/GeoJSON files on iOS no longer throws `Property 'crypto' doesn't exist`.

## [2.36.0] - 2026-12-28

### Added

- **Interactive Multi-Waypoint Route Builder (`apps/mobile/app/(tabs)/planner.tsx`, `apps/mobile/src/routing/mobilePlanner.ts`, `apps/mobile/src/map/RotasMap.tsx`, `worker/planner.ts`)**:
  - Upgraded **Navigate** mode to support chaining up to 10 waypoints (`A → B → C → ...`) via map taps or search, routing each new leg live on the map with lettered pins, **Undo**, **Loop**, and **Clear** controls, plus multi-leg `waypoints[]` support on `/api/plan`.
- **Configurable Footpath & Sidewalk Routing + Automatic Fallback (`worker/overture.ts`, `worker/planner.ts`, `apps/mobile/src/store/useMobileStore.ts`, `apps/mobile/app/(tabs)/settings.tsx`, locales)**:
  - Walking mode now automatically includes true pedestrian alleys and plazas (`footway`/`path` where `subclass` is not `sidewalk` or `crosswalk`) so old-town areas like Barri Gòtic route cleanly without duplicating avenue sidewalks.
  - Added an **"Include footpaths & sidewalks"** (`includeFootways`) toggle in Planner preferences and Settings, plus automatic walk-mode footpath fallback (`usedFootwayFallback`) when a pedestrian-only area has no regular streets.
- **Future Ideas Roadmap (`docs/ROADMAP_FUTURE_IDEAS.md`)**:
  - Documented planned future initiatives: Friends & QR/card invite sharing, secret Fog-gated map treasures, Strava-style weekly streaks, Apple Developer / TestFlight beta, Android feasibility & Kotlin tile-server porting, and Web PWA feature parity.

### Changed

- **Sidewalk-to-Street Completion Credit (`packages/core/src/divisionCoverage.ts`, `src/utils/divisionCoverage.ts`)**:
  - Raised default street-matching tolerance from `24 m` to `28 m` so walking on the sidewalk of wide avenues (e.g., Gran Via, Diagonal) reliably credits the street.
- **Regression Tests (`tests/overture.test.ts`, `tests/planner.test.ts`, `tests/divisionCoverage.test.ts`)**:
  - Added automated regression tests covering pedestrian vs. sidewalk filtering, `includeFootways`, automatic footpath fallback, multi-waypoint `A → B → C` stitching, and wide-avenue sidewalk completion credit.

## [2.35.1] - 2026-12-27

### Changed

- **Fix HTTP 503 CPU/RAM Crashes on Route Planning (`migrations/0004_activities_bbox.sql`, `worker/planner.ts`, `worker/activities.ts`, `apps/mobile/src/routing/mobilePlanner.ts`, `tests/oomGuardrails.test.ts`)**:
  - Eliminated the unbounded `SELECT coordinates_json FROM activities WHERE user_id = ?` full-table scan in `worker/planner.ts` that exceeded Cloudflare Workers' CPU/RAM limits for accounts with 2,000+ activities.
  - Added spatial bbox columns (`min_lat`, `max_lat`, `min_lng`, `max_lng`) + index to D1 `activities`, bounded Worker D1 reads (`LIMIT 80` + bbox overlap + `12,000`-point bbox clipping), and updated mobile `mobilePlanner.ts` to clip local activities to the planning bbox on-device so `/api/plan` skips D1 scanning altogether.

## [2.35.0] - 2026-12-27

### Added

- **World Exploration Badges (`apps/mobile/src/utils/achievements.ts`, locales)**:
  - Added **Around the world** (`40,075 km` Earth circumference) and tiered **Countries visited** badges (`5`, `15`, `50`, and `195` UN countries / _Complete the world_) localized in `en-US`, `pt-BR`, and `es-ES`.

### Changed

- **Croatia (`HR`) City-Only Filtering (`worker/overture.ts`)**:
  - Mapped Croatian municipalities (`Split`, `Solin`, `Zagreb`, `Dubrovnik`, etc.) via Overture `county` (matching Portugal `PT`) so sub-city districts (`Gradski kotar Lovret`, etc.) are excluded and **Split** is recognized as a city, bumping the edge cache key to `/v6/`.

## [2.34.1] - 2026-12-27

### Changed

- **Hide Uncategorized "Other" Entries & Regression Tests (`packages/core/src/cityProgress.ts`, `apps/mobile/app/(tabs)/analytics.tsx`, `tests/cityProgress.test.ts`)**:
  - Added strict ISO-2 country filtering (`filterValidCities` / `groupCitiesByCountry`) so Progress displays only valid cities grouped by country and completely hides legacy/sub-municipal entries with no country (removing the `"Other"` bucket).
  - Added automated pre-commit regression tests in `tests/cityProgress.test.ts` to guarantee `"Other"` can never reappear.

## [2.34.0] - 2026-12-27

### Changed

- **Uncapped 120 Hz Native City-Street Raster Tiles (`packages/core/src/divisionCoverage.ts`, `apps/mobile/modules/rotas-fog-tiles`, `apps/mobile/src/map/RotasMap.tsx`, `apps/mobile/app/(tabs)/analytics.tsx`)**:
  - Replaced the capped GeoJSON street overlay on iOS Progress with merged contiguous street polylines rendered by the native Swift `RotasFogTiles` engine (`/city-streets/{z}/{x}/{y}.png`), eliminating arbitrary segment limits so 100% of covered (green) and unvisited (gray) streets render at both city-wide zoom and street-level zoom with per-tile spatial culling and O(1) memory.

### Added

- **Automated i18n Localization Guardrail Tests (`tests/i18n.test.ts`, `package.json`)**:
  - Added automated Vitest checks (running in `pnpm run test:run`, `pnpm run test:i18n`, and `.husky/pre-commit`) verifying key parity across `en-US`, `pt-BR`, and `es-ES`, web/mobile locale sync, non-empty values, matching `{{placeholder}}` interpolation tokens, and that every static `t('...')` call in web and mobile resolves in all 3 locales.

## [2.33.1] - 2026-12-27

### Changed

- **Fixed Missing Mobile Localization Keys (`packages/core/src/locales/*`, `src/i18n/locales/*`, `apps/mobile`)**:
  - Added `activities.all` and `mobile.layersTitle` in `en-US`, `pt-BR`, and `es-ES`, and wired `SportPickerPill` / Planner's sport section header to `preferences.sport.title`.
- **Even Unvisited-Street Coverage Across All City Districts (`packages/core/src/divisionCoverage.ts`, `apps/mobile/app/(tabs)/analytics.tsx`)**:
  - Distributed the uncovered-segment visual cap (`24,000` segments) fairly across remaining city road chunks (`addRoadData(json, remainingChunks)`) so northern districts like Horta in Barcelona render gray unvisited streets instead of being starved by southern chunks.
- **Exclude Regional Comarcas from City Progress (`worker/overture.ts`)**:
  - Filtered out super-municipal administrative regions (such as Catalonia's _comarcas_ `Barcelonès`, `Vallès Occidental`, `Baix Llobregat`) that Overture tags as `locality` by dropping any polygon that geometrically contains `>= 2` smaller municipalities, and bumped the Worker edge cache key to `/v4/`.

## [2.33.0] - 2026-12-27

### Changed

- **City-Only Progress Filtering & Country Grouping (`worker/overture.ts`, `apps/mobile/src/storage/db.ts`, `apps/mobile/app/(tabs)/analytics.tsx`)**:
  - Updated `fetchCitiesFromOverture` to return `country` ISO-2 codes and exclude Portuguese sub-city _freguesias_ (`Benfica`, `Alvalade`, `Avenidas Novas`, `Campolide`, etc.) so only true cities/municipalities (`Lisboa`, `Porto`, `Barcelona`, `Porto Alegre`, `Vienna`, etc.) appear.
  - Added a Country filter chip bar (`All`, `🇪🇸 Spain`, `🇵🇹 Portugal`, `🇧🇷 Brazil`, `🇭🇷 Croatia`, etc.) and Country section headers in the **Progress** tab, purging stale sub-city rows on manual Refresh.
- **Automated OOM & Scale Guardrail Tests + Agent Rules (`tests/oomGuardrails.test.ts`, `.agents/AGENTS.md`)**:
  - Added automated pre-commit regression tests verifying `createDivisionCoverageAccumulator` zero-segment discovery mode (`collectSegments = false`), `maxUncoveredSegments` capping with exact `totalMeters`, no SQLite persistence of raw street segments in `saveCachedCities`, and `isNativeFogTilesAvailable` guarding on `activityTracksGeoJson`.
  - Documented the 2,000-route / large-city OOM and Worker CPU guardrails in `.agents/AGENTS.md`.
- **Fix iOS OOM Crash During Large-City Progress Discovery (`packages/core/src/divisionCoverage.ts`, `apps/mobile/src/storage/db.ts`, `apps/mobile/app/(tabs)/analytics.tsx`)**:
  - Added `collectSegments` flag (disabled during multi-city discovery) and `maxUncoveredSegments` cap (`12,000`) to `createDivisionCoverageAccumulator`, stopped persisting tens of thousands of raw street segments into SQLite `city_analytics`, and kept only the currently selected city's street overlay in RAM—cutting memory usage by >99% when analyzing large cities like Porto Alegre.
- **View-Only Recorded Route Replay (`apps/mobile/src/components/LibrarySheet.tsx`, `apps/mobile/app/(tabs)/planner.tsx`)**:
  - Renamed the recorded activity replay button from `Preview` to `View` (`Visualizar` in `pt-BR`, `Ver` in `es-ES`).
  - Closing (`X`) a recorded activity replay now exits cleanly instead of dropping into the planned-route action sheet (`Start navigation` / `Route preferences` / `Save`).
- **Fix Swapped `[lng, lat]` Coordinate Order in Progress Coverage (`apps/mobile/app/(tabs)/analytics.tsx`)**:
  - Converted `LocalActivity.coordinates` (`[lng, lat]`) to `[lat, lng]` before calling `buildActivitySegmentGrid` in both `discoverCitiesFromActivities` and `handleSelectCity`, fixing `0 m` covered results that prevented Porto Alegre, Florianópolis, Lisboa, and other cities from appearing in the Progress list and highlighting covered streets.

## [2.32.0] - 2026-12-27

### Changed

- **Eliminate Worker CPU Timeouts on Multi-City Progress Recomputation (`worker/coverage.ts`, `worker/activities.ts`, `apps/mobile/app/(tabs)/analytics.tsx`)**:
  - Removed heavy all-2,000-activity server-side PBF recomputation from `worker/coverage.ts` and `worker/activities.ts` (which exceeded Cloudflare Worker CPU limits), keeping the Worker strictly on 1 ms edge-cached `/api/neighborhoods` (`mode: 'cities'`) + `/api/roads` tiles and D1 persistence.
  - Enabled `county` subtype in `analytics.tsx` (so Portuguese municipalities like Lisboa appear alongside Porto Alegre, Barcelona, and Vienna) and streamed each discovered city live into the UI, SQLite, and D1 cloud as it finishes.
- **Grouped iOS Settings with Native Subpages (`apps/mobile/app/(tabs)/settings.tsx`)**:
  - Kept the Account & Cloud Sync card prominent at the top of Settings and organized `Route defaults`, `Map & navigation`, `My activities`, `Language`, and `About Rotas` into a clean iOS-style grouped list opening native `pageSheet` subpages.
- **Large-City & Multi-Country Progress Discovery Fix (`worker/overture.ts`, `worker/coverage.ts`, `apps/mobile/app/(tabs)/analytics.tsx`)**:
  - Added `fetchCitiesFromOverture(bbox)` (`locality` & `localadmin` at zoom 10 up to `2,500 km²`, exposed via `POST /api/neighborhoods` with `mode: 'cities'`) — previously `/api/neighborhoods` only returned sub-city neighborhoods up to `25 km²`, causing Lisboa, Porto Alegre, Vienna, and other full cities to return empty.
  - Wired `splitBboxIntoRoadChunks` + `createDivisionCoverageAccumulator` + `pointInGeometry` filtering into both `worker/coverage.ts` and `analytics.tsx` so large municipalities (400–500+ km²) compute cleanly without hitting the 36-tile `/api/roads` limit.

## [2.31.0] - 2026-12-27

### Changed

- **Cloudflare Edge Rate Limiting (`wrangler.jsonc`, `worker/index.ts`)**:
  - Added native Cloudflare Workers `ratelimits` bindings: `AUTH_RATE_LIMITER` (20 req/min per IP on `/api/auth/login` and `/api/auth/register`) and `PLAN_RATE_LIMITER` (30 req/min per IP on `/api/plan` and `/api/overpass`), returning `429 Too Many Requests` with `Retry-After: 60`.
- **API Security Hardening & Legacy Endpoint Cleanup (`worker/index.ts`, `worker/auth.ts`, `worker/overpass.ts`, `worker/planner.ts`, `tests/auth.test.ts`)**:
  - Replaced permissive CORS origin reflection with strict `isAllowedOrigin` allowlist enforcement and `403` preflight rejection for untrusted origins.
  - Removed the unused legacy `/proxy` route alias.
  - Added timing-safe dummy PBKDF2 hashing on unknown login emails plus max email/password length bounds (`254`/`256` chars) in `worker/auth.ts`.
  - Added a `16 KB` payload cap on `/api/overpass` and strict Origin validation on `/api/plan`.
- **Pre-Commit Worker Typecheck & Unit Tests (`.husky/pre-commit`)**:
  - Added `pnpm run typecheck` (covering both `tsconfig.json` and `tsconfig.worker.json`) and `pnpm run test:run` (all unit + component tests) to the pre-commit hook so Worker type errors or broken imports are caught locally before pushing or deploying.
- **Progress Tab (Streaks, Weekly Distance & 11 Achievement Badges) (`apps/mobile/app/(tabs)/analytics.tsx`, `apps/mobile/src/utils/achievements.ts`, `apps/mobile/app/(tabs)/_layout.tsx`)**:
  - Renamed the Analytics tab to `Progress` (`Progresso` in `pt-BR`, `Progreso` in `es-ES`) with the native `trophy` SF Symbol.
  - Added a live stats strip (active daily streak, km explored in the last 7 days, unlocked badge count) and a `Cities` | `Badges` switcher with 11 achievement badges and progress bars computed directly from your activity history.
- **Delta & Batched Cloud Activity Sync (`worker/activities.ts`, `worker/index.ts`, `apps/mobile/src/api/client.ts`)**:
  - Added lightweight `GET /api/activities?ids_only=1` manifest, `GET /api/activities?limit=&offset=` pagination, and `POST /api/activities/batch` selective ID fetching so syncing 2,000+ activities never times out the Cloudflare Worker.
  - Upgraded `refreshAndCacheActivities()` on mobile to diff cloud IDs against local SQLite and download only missing activities in 40-item incremental batches.
- **120 Hz Native Activity Track Tiles for 2,000+ Routes (`apps/mobile/modules/rotas-fog-tiles/`, `apps/mobile/src/map/RotasMap.tsx`)**:
  - Added a `/tracks/{z}/{x}/{y}.png` viewport-culled raster tile endpoint to the native Swift `RotasFogTiles` engine (with 1 px segment deduplication and RAM + disk cache) and deduplicated `setFogActivities` across tabs so importing 2,000+ routes across multiple cities renders at 120 Hz with zero GeoJSON bridge lag.
- **Multi-City Spatial Clustering & Server-Side Background Analytics (`worker/coverage.ts`, `worker/activities.ts`, `worker/index.ts`, `apps/mobile/app/(tabs)/analytics.tsx`)**:
  - Replaced the single global activity bounding box (which broke Overture tile limits when activities spanned Barcelona, Lisbon, and Vienna) with ~25 km regional clustering across all activities.
  - Added `POST /api/coverage/recompute` on the Cloudflare Worker and automatic `ctx.waitUntil` background recomputation on `POST /api/activities`, wired to the Analytics refresh button.
  - Upgraded the Analytics city panel to a real draggable `@gorhom/bottom-sheet` matching Planner, completing the native modal/sheet standardization pass.
- **Shared `SportPickerPill` & Sport Localization Fix (`apps/mobile/src/components/SportPickerPill.tsx`, `apps/mobile/app/(tabs)/live.tsx`, `apps/mobile/app/(tabs)/planner.tsx`)**:
  - Fixed `nav.sport.*` typo to `sidebar.sport.*` so `Walk` / `Run` / `Ride` translate properly in English, Portuguese, and Spanish.
  - Extracted a single reusable `SportTriggerPill` + `SportSegmentedBar` component shared by both Record and Planner so Portuguese labels fit cleanly alongside the Record button.

## [2.30.0] - 2026-12-27

### Changed

- **Planner Information Architecture Redesign & Independent Sport Selector (`apps/mobile/app/(tabs)/planner.tsx`, `apps/mobile/src/store/useMobileStore.ts`)**:
  - Decoupled `plannerSport` (`walk | run | bike`, persisted independently) from Record's `sportMode` so Planner sport can be chosen before planning and switched after planning (automatically re-planning for the new sport or updating ETA on loaded routes).
  - Simplified the Pre-Plan dock into 3 clean tiers: compact Mode segmented control + Sport pill in the header, a single focused input slot per mode, and one bold `Plan` CTA.
  - Redesigned the Post-Plan draggable sheet with a single hero CTA (`Start navigation`) + quiet `Preview` button when collapsed, Bookmark & Close icon buttons in the header, and an expanded drawer containing the `Walk / Run / Ride` switcher, collapsible `Route preferences`, and grouped iOS rows for `Export GPX` and `Share route link`.
- **Replay Recorded Routes (`apps/mobile/src/components/LibrarySheet.tsx`, `apps/mobile/app/(tabs)/planner.tsx`, `apps/mobile/src/store/useMobileStore.ts`)**:
  - Made every recorded activity card in `My routes` tappable (plus an explicit `Preview` button alongside `GPX`) to replay the recorded route on the map with the animated `RoutePreviewPlayer`.
- **Route Preview Restart & Scrub Fix (`apps/mobile/src/components/RoutePreviewPlayer.tsx`)**:
  - Fixed pressing `Play` after a route preview finishes not restarting playback (synced `distanceRef.current = 0` and immediately moved the preview marker back to the start; also synced `distanceRef.current` when scrubbing mid-playback).
- **Seamless & Accurate Completed-Block Fog Clearing (`apps/mobile/modules/rotas-fog-tiles/ios/RotasFogTilesModule.swift`)**:
  - Tightened enclosed-block detection to require both `area <= 9,000 m²` and bounding-box span `<= 105 m × 105 m` so multi-block regions with unwalked interior streets stay fogged while single completed city blocks still clear.
  - Eliminated jagged/serrated postage-stamp edges around cleared blocks by placing the flood-fill barrier inside `rInner - 1 px`, overlapping cleared pocket cells by `2 px` into the surrounding road's transparent core, and bumping the disk tile cache to `rotas-fog-tiles-v5`.
- **Preview Saved Planned Routes (`apps/mobile/src/components/LibrarySheet.tsx`, `apps/mobile/app/(tabs)/planner.tsx`)**:
  - Added a one-tap `Preview` button on every saved planned route inside `My routes` (`LibrarySheet`) that loads the route onto the Planner map, fits bounds, and immediately starts the animated `RoutePreviewPlayer`.
- **Draggable Planner Result Sheet & Named Route Saving (`apps/mobile/app/(tabs)/planner.tsx`, `docs/ROADMAP_APPLE_HEALTH.md`)**:
  - Upgraded the planned route dock to a real gesture-driven draggable `@gorhom/bottom-sheet` (`32%` collapsed with spacious `Navigate live`, `Preview`, and `Save`/`Saved` controls; drag up to `68%` for `GPX`, `Share`, and `Tune route`).
  - Added native iOS `Alert.prompt` naming when saving a planned route and a linked `Saved` button state that opens `My routes` directly.
  - Documented the Apple Health (HealthKit) export roadmap in `docs/ROADMAP_APPLE_HEALTH.md` for future enrollment in a paid Apple Developer account.
- **New Hand-Drawn App Icon (`apps/mobile/assets/icon.png`, `apps/mobile/ios/Rotas/Images.xcassets/AppIcon.appiconset/`, `public/`)**:
  - Replaced the iOS app icon (`1024×1024`) and Web PWA / Apple Touch icons (`180×180`, `192×192`, `512×512`) with the new hand-drawn Siamese cat + map route logo.
- **Custom Hand-Drawn Mascot Splash Screen (`apps/mobile/assets/mascot/splash-mascot.png`, `apps/mobile/ios/Rotas/`, `apps/mobile/app/_layout.tsx`)**:
  - Replaced the iOS LaunchScreen and React Native GPS-lock splash screen with the new custom hand-drawn Siamese cat mascot illustration (`260×260` pt centered on `#f4f1ea`).
- **Live Off-Route Recalculation (`apps/mobile/app/(tabs)/live.tsx`, `apps/mobile/app/(tabs)/planner.tsx`, `apps/mobile/src/store/useMobileStore.ts`)**:
  - Added one-tap `Recalculate` directly inside the live navigation banner (highlighted prominently when off-route) to re-plan from your current GPS position to the original final destination using the same routing preferences without interrupting recording.
- **Recorded Activity History & Saved Planned Routes (`apps/mobile/src/storage/db.ts`, `apps/mobile/src/components/LibrarySheet.tsx`)**:
  - Added a local `saved_routes` SQLite table, a `Save` button on planned routes, and a native `LibrarySheet` (`My routes`) accessible from both Record and Planner so users can browse in-app recordings (distinct from imported activities), re-export GPX to Strava anytime, or reload & navigate saved planned routes.
- **Native Apple MapKit Address Search (`apps/mobile/modules/rotas-fog-tiles/`, `apps/mobile/src/components/PlaceSearchModal.tsx`)**:
  - Replaced public OSM Nominatim address search with native iOS `MKLocalSearch` (Apple Maps residential & street-number geocoder, zero API keys, biased to your current region) with Komoot Photon as fallback.
- **Map Themes Overhaul & Fantasy Theme (`apps/mobile/src/map/RotasMap.tsx`, `apps/mobile/src/components/LayersSheet.tsx`)**:
  - Improved road, water, and label contrast for `Minimal` and `Dark` themes so they remain crisp under Fog of War, and added a vibrant new `Fantasy` (emerald meadow + golden paths + turquoise water) map theme in a 2×2 picker.
- **Completed-Block Fog of War Clearing (`apps/mobile/modules/rotas-fog-tiles/`, `apps/mobile/src/map/RotasMap.tsx`)**:
  - Wired the `Clear completed blocks` toggle into the native Swift 120 Hz `RotasFogTiles` engine using a fast 4px-downsampled padded flood-fill that automatically clears enclosed urban blocks (such as completed Eixample courtyards up to ~28,000 m²) while keeping open unexplored areas fogged.
- **Three-Sport Support (`Walk` / `Run` / `Ride`) & Strava Export App-Name Toggle (`packages/core/`, `apps/mobile/`, `worker/liveTrack.ts`)**:
  - Replaced the 2-way Record sport chevron with a 3-way segmented button group (`Walk`, `Run`, `Ride`) propagated across `@rotas/core` GPX export (`<type>running</type>`), mobile store, Finish & Save sheet, Settings, Planner duration estimates, and Live Tracking.
  - Added a Settings toggle (`Include rotas.cc in Strava export`) that appends ` - rotas.cc` to exported GPX activity names when enabled.
- **Mobile UI Polish & Record Tab (`apps/mobile/`, `src/i18n/locales/`, `packages/core/src/locales/`)**:
  - Renamed the primary recording tab from `Live` to `Record` (`Gravar` in `pt-BR`, `Grabar` in `es-ES`).
  - Added a clear `N` North indicator to `CompassButton`, hid the Live Tracking broadcast button when not actively recording, updated the Draw mode icon (`pencil-outline`), replaced the tiny Undo link with full-size Undo/Clear pill buttons, removed the redundant arrow icon on `Plan`, and replaced the user cursor with native-style blue dot + directional vision cone (and centered chevron arrow during active navigation).

### Added

- **Komoot-Inspired Liquid Glass UI & Secure Live Tracking (`apps/mobile/`, `worker/liveTrack.ts`, `src/pages/Track.tsx`, `migrations/0003_live_tracking.sql`)**:
  - **Native iOS Liquid Glass**: Upgraded tab navigation to `NativeTabs` (`expo-router/native-tabs`) with SF Symbols and live recording badge, and wrapped floating map controls in `GlassSurface` / `GlassStack` (`expo-glass-effect`) with warm frosted fallback.
  - **Redesigned Live Tab**: Added warm-cream (`#f6f4ee`) recording card with tabular timer, olive/burnt-orange pill controls, full-bleed warm-peach `"Recording paused"` banner, and vertical Liquid Glass map controls.
  - **Redesigned Planner Tab**: Added top-left floating Liquid Glass Sport popover (`Walk` / `Bike`), clean `A` / `B` rounded pills, full-screen `PlaceSearchModal` with editable **Home**, **Current location**, SQLite-persisted **Recent searches**, and tap-on-map **Waypoint** card (`Start here` / `Route to here`).
  - **Unguessable Live Tracking Share Links**: Implemented `POST/GET/PUT/DELETE /api/live-track` using 256-bit CSPRNG capability tokens (SHA-256 hashed at rest in D1, 12-hour max TTL, instant revoke & coordinate wipe on Stop/Discard, `no-referrer` / `noindex, nofollow` / `no-store` privacy headers), plus a public live-viewer web page at `/track/:token`.
- **Native iOS Feature Parity (`apps/mobile/`, `packages/core/src/locales/`)**:
  - **Persistent Auth & Settings**: Switched mobile `API_BASE` to canonical `https://www.rotas.cc` (preventing cross-host `308` redirect stripping of `Authorization: Bearer`), cached `AuthUser` in `expo-secure-store` for offline boot, fixed `registerWithEmail` argument ordering, and persisted all app preferences in SQLite (`kv_prefs`).
  - **Unified Async Feedback**: Added `AsyncButton`, `ToastBanner`, and `PlanningOverlay` (with `AbortController` cancel) across Planner, Live, Analytics, and Settings.
  - **Route Arrows & Animated Preview**: Added directional chevrons, Start/End markers, and `RoutePreviewPlayer` (`1x–10x` speed, interactive scrubber, follow camera).
  - **Inline Route Tuning, Sharing & Map Themes**: Added inline "Tune route" controls and novelty detour selector on Planner, `encodeRoute` sharing + `rotas://preview` deep-link playback (`app/preview.tsx`), and `LayersSheet` with Classic/Minimal/Dark map themes, activity tracks overlay, and completed block clearing toggle.
  - **Live Mode & Analytics Parity**: Added heading-rotated blue navigation arrow and completed/remaining route split in Live Mode, tappable `%` city badges on the Analytics map, local city discovery from offline activities, sport/sort filters, About card, and 3-language (`en-US`, `pt-BR`, `es-ES`) mobile localization.

## [2.29.0] - 2026-12-26

### Added

- **Expo Native iOS App & Monorepo (`pnpm-workspace.yaml`, `packages/core/`, `apps/mobile/`)**:
  - Configured a pnpm monorepo (`packages/*`, `apps/*`) with shared pure TypeScript domain logic in `@rotas/core` (`routeSharing`, `routeTimeline`, `coverageMatcher`, `blockCompletion`, `divisionCoverage`, `liveNavigation`, `gpxExport`, `activityParser`, `CLASSIC_VECTOR_STYLE`, and `en-US` / `pt-BR` / `es-ES` localization dictionaries).
  - Implemented the Expo Router iOS app (`@rotas/mobile`, SDK 58) with 4 tabs (`Planner`, `Live`, `Analytics`, `Settings`), native `@maplibre/maplibre-react-native` v11 + `@shopify/react-native-skia` v2 3D-projected cloud Fog of War overlay (`RotasMap`, `SkiaFogOverlay`), offline-first `expo-sqlite` persistence (`activities`, `city_analytics`, `sync_queue`), real Overpass/OSRM route planning (`mobilePlanner.ts`), and `expo-secure-store` session token storage.
  - Added background GPS tracking (`expo-location` + `expo-task-manager`), turn-by-turn voice announcements with `expo-speech` + `expo-audio` audio ducking, Strava GPX export via `expo-file-system` + `expo-sharing`, native iOS Live Activities & Dynamic Island via `expo-widgets` + `@expo/ui/swift-ui` (`liveActivity.tsx`), and `eas.json` build profiles.
- **Server-Side Route Planner (`worker/planner.ts`, `worker/index.ts`, `src/workers/optimizer.worker.ts`, `tests/planner.test.ts`, `apps/mobile/src/routing/mobilePlanner.ts`)**:
  - Added `POST /api/plan` on the Cloudflare Worker running the full **MCPP LP Solver / Orienteering / Novelty Router** engine directly on the server using edge-cached Overpass data and the authenticated user's D1 activities.
  - Enforced a **20 km max path** guard across Gap Fill (`<= 20 km`), Novelty Navigation (`<= 16 km` straight-line / `<= 20 km` route), and Draw Area (`<= 4.5 km` diagonal and `<= 20 km` street network) before invoking the LP solver.
  - Wired the iOS app's Planner (`mobilePlanner.ts`) to `POST /api/plan` so mobile generates the exact same high-quality routes as the web app.
- **Mobile Bearer Token Auth & CORS (`worker/auth.ts`, `worker/index.ts`, `tests/auth.test.ts`)**:
  - Added `extractSessionToken` supporting `Authorization: Bearer <token>` with cookie fallback across `/api/auth/*` endpoints, returning `{ user, token }` on login/register when `X-Rotas-Client: mobile` is present.
  - Added CORS headers (`buildCorsHeaders`, `withCors`, and `OPTIONS` preflight handler) for `/api/*` and `/proxy` requests.

## [2.28.1] - 2026-12-26

### Fixed

- **Exclude Parent Counties/Comarcas from City Discovery (`overpass.ts`, `Analytics.tsx`, `activityStorage.ts`)**: Rejected `admin_level=6|7` fallback polygons (such as _Barcelonès_) that wrap already-discovered `admin_level=8` municipalities, and cleared stale cached/cloud entries on full Refresh so only true cities appear.
- **Always-Visible Analytics Overlay & On-Click Street Loading (`Analytics.tsx`)**: Wired city polygon and `%` badge clicks on the map to `handleFocusCity` so tapping any city directly on the map loads and displays its remaining streets on demand, while keeping city boundary overlays and completed emerald streets continuously visible.

## [2.28.0] - 2026-12-26

### Changed

- **Offline-First Analytics Cache & Uncluttered Analytics Map (`Analytics.tsx`, `activityStorage.ts`, `TopNav.tsx`)**:
  - Added an IndexedDB `city_analytics` store (`DB_VERSION = 3`) caching full city boundary polygons and covered/remaining street segments locally so `/analytics` loads instantaneously and works offline without re-fetching Overpass/Overture chunks on every visit.
  - Hid built-in map `place-name` labels (removing cluttered black city/neighborhood text behind badges), removed raw orange GPS path overlays on Analytics, and switched Analytics mobile header to full-bleed map mode without the top logo bar or Layers button.

## [2.27.0] - 2026-12-26

### Changed

- **Sentence-Case UI Typography (`en-US.json`, `pt-BR.json`, `es-ES.json`)**: Converted all Title Case UI labels, buttons, headings, and navigation items across English, Portuguese, and Spanish to clean Sentence case while preserving proper nouns and acronyms (`Rotas`, `Strava`, `GPX`, `GPS`, `OpenStreetMap`, `GitHub`).

### Added

- **Strava-Compatible GPX Export for Recorded Live Activities (`gpxExport.ts`, `LiveExplore.tsx`, `en-US.json`, `pt-BR.json`, `es-ES.json`)**: Added `buildRecordedGpxContent` and `exportRecordedGpx` (with `<metadata><time>`, `<type>walking|cycling</type>`, per-point UTC `<time>` timestamps, and native iOS/mobile Web Share file sheet support) plus an **Export GPX (Strava)** button in the Stop confirmation modal. Unit-tested in `tests/gpxExport.test.ts`.

## [2.26.5] - 2026-12-26

### Fixed

- **Live Mode GPS Button Clearance (`LiveExplore.tsx`, `style.css`)**: Raised the floating GPS re-center button and MapLibre attribution offset to `calc(10rem + env(safe-area-inset-bottom))` so they sit cleanly above the Live Recording HUD without overlapping the timer.

## [2.26.4] - 2026-12-26

### Fixed

- **iOS & PWA PNG App Icons (`index.html`, `vite.config.ts`, `public/apple-touch-icon.png`, `public/pwa-192x192.png`, `public/pwa-512x512.png`)**: Generated centered PNG icons from `logo.svg` on the Rotas cream background (`#f4f1ea`) and registered `apple-touch-icon` + Web App Manifest icons so saving to the iOS/Android Home Screen displays the Rotas logo instead of a fallback letter.

## [2.26.3] - 2026-12-26

### Fixed

- **Persistent Default Sport Mode & Always-Visible Planner GPS Button (`useAppStore.ts`, `Planner.tsx`, `MapContainer.tsx`)**:
  - Persisted the selected `sportMode` (`walk` / `bike`) in `localStorage` (`rotas_sportMode`) so your choice stays saved across reloads.
  - Raised and repositioned the GPS Locate button (`#locate-me-btn`) on Planner so it always remains clearly visible above the bottom planning dock (and shifts cleanly below the top-right controls whenever Gap-Fill, Navigate, or Route Preview sheets are open).

## [2.26.2] - 2026-12-26

### Changed

- **Aligned PWA Update Banner Style (`PwaToast.tsx`)**: Replaced the mismatched blue icon and pill button with the Rotas design system (`rounded-3xl` frosted card, `#4a6b46` forest-green icon badge, uniform `h-10 rounded-xl` Later/Reload buttons) and positioned it cleanly below the mobile safe area so it never overlaps the bottom tab bar.

## [2.26.1] - 2026-12-26

### Fixed

- **iOS Standalone PWA Top Blur & Safe-Area Overlap (`index.html`, `LiveExplore.tsx`, `TopNav.tsx`, `style.css`)**: Added `viewport-fit=cover` and `apple-mobile-web-app-status-bar-style="black-translucent"` so `env(safe-area-inset-top)` resolves accurately on iOS PWAs, positioned floating top pills at `calc(env(safe-area-inset-top) + 12px)` cleanly below the iOS status bar blur zone, added top safe-area padding to `TopNav`, and lifted Live Mode's bottom attribution/GPS controls clear of the Recording HUD.

## [2.26.0] - 2026-12-26

### Changed

- **Sat-Nav Live Camera, Blue Navigation Arrow & Real-Time Route Completion (`MapContainer.tsx`, `LiveExplore.tsx`, `vite.config.ts`)**:
  - Tilts the camera to `45°` with course-up heading rotation and lower-third padding (`top: 46%`, `bottom: 130px`) during active Live recording/navigation so the cursor sits comfortably above the bottom Stop HUD with maximum forward visibility.
  - Switches the live GPS cursor to a heading-aligned blue navigation arrow (`#2563eb` with thick white outline) when following a route, and dynamically splits the route into muted completed segments behind you and vibrant emerald remaining segments ahead.
  - Raised Workbox `maximumFileSizeToCacheInBytes` to `4 MiB` so PWA precaching succeeds cleanly.
- **Live Recording UX & Stop Confirmation Summary (`LiveExplore.tsx`, `en-US.json`, `pt-BR.json`, `es-ES.json`)**: Kept `MobileBottomNav` visible on `/live` while idle and hid it automatically once recording starts, renamed **Start Live** to **Record** (`Gravar` / `Grabar`), and upgraded **Stop** to always open a confirmation & activity summary modal showing Distance, Duration, Avg Pace/Speed, editable title, sport toggle, and Save / Cancel / Discard actions.

## [2.25.0] - 2026-12-26

### Added

- **Offline-First Live Turn-by-Turn Navigation & Activity Recording (`liveNavigation.ts`, `activityStorage.ts`, `useAppStore.ts`, `useLiveExplore.ts`, `LiveExplore.tsx`, `ActivityOverlayMenu.tsx`)**:
  - Upgraded `computeLiveNavStatus` with monotonic forward-window snapping (preventing loop/Eulerian routes from jumping prematurely to Finish), a "Then..." secondary cue preview, persistent `activeLiveRoute` across refreshes, and optional offline voice + haptic turn guidance (`speechSynthesis` + `vibrate`).
  - Consolidated GPS tracking into a single shared session with Pause/Resume/Stop, live elapsed timer and distance readout, crash-safe IndexedDB auto-checkpointing (`active_session` store), and a **Finish & Save Activity** sheet that permanently clears Fog of War and saves locally first.
  - Added an offline-first `pending` sync queue that merges unsynced local walks with cloud activities and automatically uploads them to `/api/activities` on startup, sign-in, and `online` reconnection. Localized in `en-US`, `pt-BR`, and `es-ES` with unit tests in `tests/liveNavigation.test.ts`.

### Changed

- **Native-Style Mobile UX Redesign (`MobileBottomNav.tsx`, `TopNav.tsx`, `Toolbar.tsx`, `Planner.tsx`, `Analytics.tsx`, `LiveExplore.tsx`, `MapContainer.tsx`, `GapFillBar.tsx`, `NavigateBar.tsx`, `Sidebar.tsx`, `RouteTimeline.tsx`, `Settings.tsx`, `style.css`)**:
  - Added a fixed mobile **Bottom Tab Bar** (`Planner`, `Live`, `Analytics`, `Settings`) with ≥ 48 px icon + label touch targets and safe-area padding, removing crowded top-bar links on mobile while keeping desktop `TopNav` intact.
  - **Planner**: Full-bleed mobile map with floating `44×44 px` top-right Layers & Account pills, bottom-anchored thumb-zone Planning Dock with labeled `44 px` mode buttons (**Draw**, **Loop**, **A → B**), sport toggle, and Plan CTA, plus contextual bottom bars (`GapFillBar`, `NavigateBar`, `Sidebar`, `RouteTimeline`) and thumb-zone GPS Locate button.
  - **Analytics**: Replaced the fixed 50/50 split with a **3-state Bottom Sheet** (`Peek` / `Half` / `Expanded`), compact inline KPI strip + refresh button, and auto-peek on city selection so the map stays unobstructed.
  - **Live Mode**: Upgraded to `44 px` safe-area top controls (`← Planner` + quick **Fog of War** toggle), thumb-zone `44×44 px` GPS Re-center button, `44 px` bottom Start/Stop CTA, and collision-free MapLibre attribution offsets.

## [2.24.0] - 2026-12-26

### Added

- **Completed City-Block (_Quadra_) Fog Clearing (`blockCompletion.ts`, `MapLibreFogLayer.ts`, `streetCompletion.ts`, `MapContainer.tsx`)**: Extracts minimal closed planar faces from the Overture road graph, verifies that ≥ 95% of the block perimeter is completed with no uncompleted interior streets/paths (capped at 8 ha), and triangulates completed block polygons directly into the WebGL2 Fog of War reveal mask so enclosed city blocks clear completely. Unit-tested in `tests/blockCompletion.test.ts`.
- **Hybrid Fog of War & Wide-Boulevard Street Matching (`streetCompletion.ts`, `coverageMatcher.ts`, `divisionCoverage.ts`, `MapLibreFogLayer.ts`, `MapContainer.tsx`)**: Combines spatially deduplicated GPS tracks (~6 m GPU grid deduplication, eliminating any visual gaps on sidewalks, plazas, beaches, and roundabouts) with matched Overture street segments and completed city-block polygons. Increased default street-matching tolerance to `24 m` (`0.0003°` grid, `70%` coverage ratio) so sidewalks along wide boulevards like Avinguda Diagonal properly register as completed. Unit-tested in `tests/streetCompletion.test.ts`.

### Changed

- **Clean Classic Vector Basemap & Redesigned Atmospheric Fog (`styles.ts`, `MapLibreFogLayer.ts`, `MapContainer.tsx`)**:
  - Switched the `classic` map theme from CARTO raster PNG tiles to an OpenFreeMap vector style (`CLASSIC_PALETTE` with flat 2D building footprints), removing street house numbers and noisy POI clutter while keeping street, water, and place labels crisp.
  - Inserted `rotas-gpu-fog` beneath the vector label layers (`water-name`, `road-name`, `place-name`) so street and neighborhood names remain readable above the fog, and automatically hides distracting basemap layers (`cycleway`, `landuse`, `landcover`, `park-lowzoom`, `building-flat`, `rail`) while Fog of War is active.
  - Redesigned the `clouds` fog shader with high-contrast twilight slate mist (`#354259`–`#536582` at `78–86%` opacity) and tighter path sampling (`10m` step, `30m` radius) so cleared bright streets and completed blocks stand out unmistakably against unexplored areas.
- **City-Only Analytics & Automatic Activity Discovery (`Analytics.tsx`, `overpass.ts`, `divisionCoverage.ts`, `style.css`)**: Replaced the manual neighborhood viewport scanner on `/analytics` with automatic **city-only coverage analysis** driven directly by the user's synced Strava/GPX activities. Samples representative points across all synced activities, discovers every visited city (`admin_level=8` with `admin_level=6|7` fallback), splits large city boundaries into cached Overture road chunks with cross-chunk coordinate deduplication and MultiPolygon/hole support, and presents **Cities Completed (≥ 90%)**, combined coverage %, an **All / Completed** filter, sport-scoped lists (eliminating duplicate Bike/Walk rows), unobstructed city boundary polygons + street-level overlays on the map, and accessible native `<progress>` bars. Localized in `en-US`, `pt-BR`, and `es-ES` with unit tests in `tests/divisionCoverage.test.ts`.

## [2.23.2] - 2026-12-25

### Changed

- **100% Full-Screen Live Mode (`LiveExplore.tsx`)**: Removed the top navigation bar (`TopNav`) from `/live` so the map and turn-by-turn navigation HUD occupy 100% of the viewport, loading synced/local activities directly and providing a minimal floating back pill (`← Planner`) in the top-left corner.

## [2.23.1] - 2026-12-25

### Added

- **Live GPS Auto-Follow & 1-Tap Re-center (`MapContainer.tsx`)**: Smoothly keeps the map centered on your live GPS dot (`easeTo`) as you walk or ride in Live mode, automatically pauses auto-follow when you manually drag the map to look around, and turns the GPS button into a 1-tap **Re-center** pill to snap back and resume following. Localized in `en-US`, `pt-BR`, and `es-ES`.

## [2.23.0] - 2026-12-25

### Added

- **Live Turn-by-Turn Route Following (`liveNavigation.ts`, `LiveExplore.tsx`, `Sidebar.tsx`, `useAppStore.ts`)**: Added a one-tap **Navigate Live** button on generated routes (both desktop and mobile) that loads the route directly into `/live` with automatic GPS tracking and Fog of War, rendering the route with directional arrows and a real-time top navigation banner showing the next turn cue (`↰`, `↱`, `↶`, `⚑`), distance to turn, remaining km, and off-route alerts. Localized in `en-US`, `pt-BR`, and `es-ES` with unit tests in `tests/liveNavigation.test.ts`.

## [2.22.2] - 2026-12-25

### Fixed

- **Unobstructed Mobile Route Preview (`Sidebar.tsx`, `RouteTimeline.tsx`, `MapContainer.tsx`)**: Collapsed the mobile route card by default into a sleek 1-line bottom summary bar (`distance · time · Preview · Expand`) leaving ~85% of the screen for the map, automatically hid `Sidebar` on mobile while the `RouteTimeline` scrubber is active at the bottom, and reduced mobile `fitBounds` bottom padding from `350px` to `130px`.

## [2.22.1] - 2026-12-25

### Added

- **Route Direction Arrows & Turn Cue Indicators (`MapContainer.tsx`)**: Added crisp directional chevrons spaced along the entire generated/previewed route (`symbol-placement: 'line'`) plus Start (`▶`), Finish (`⚑`), and zoomed-in turn-cue dots (`extractTurnWaypoints`) so the direction of travel is immediately clear on the map.

### Changed

- **Softly Dimmed Past Tracks During Route Preview (`MapContainer.tsx`)**: Automatically fades and softens (`opacity <= 0.14`, `line-blur: 1.5`) previously imported Strava/GPX paths whenever a generated or shared route is in preview so the active route stands out cleanly.

## [2.22.0] - 2026-12-25

### Fixed

- **Broken/Missing Map Tiles on Zoom In/Out (`vite.config.ts`, `src/map/styles.ts`)**: Upgraded the Workbox tile cache from `osm-tiles` (`statuses: [0, 200]`) to `map-tiles-cors-v2` (`statuses: [200]` only + `cleanupOutdatedCaches: true`) and capped CARTO raster `maxzoom` at `19`, preventing old opaque status-0 responses from breaking MapLibre's CORS WebGL tile fetches across zoom levels on mobile and desktop.

### Added

- **Explore Navigation A → B (`noveltyRouter.ts`, `optimizer.worker.ts`, `NavigateBar.tsx`, `Toolbar.tsx`, `MapContainer.tsx`, `Planner.tsx`)**: Added a point-to-point **Navigate** mode that routes from your GPS/chosen Start (**A**) to any clicked Destination (**B**) while penalizing already-walked/cycled streets (`2×` Balanced, `5×` Explore, `10×` Max New) using Min-Heap Dijkstra, displaying New vs. Repeated km and supporting Route Timeline preview, watch-ready GPX export, and Share. Localized in `en-US`, `pt-BR`, and `es-ES` with unit tests in `tests/noveltyRouter.test.ts`.

## [2.21.1] - 2026-12-25

### Changed

- **Unified World Discovery & On-Demand City Boundary Inspection (`Analytics.tsx`, `TopNav.tsx`, `ActivityOverlayMenu.tsx`)**:
  - Removed the Bike vs. Walk split on `/analytics` so all synced walks, runs, and rides count toward a single unified discovery percentage per city across the complete walkable + rideable street network.
  - Clicking any city (including previously saved cities loaded from cache or cloud) now hydrates its official geographic boundary and street segments on demand, rendering a bold dark slate city boundary (`#0f172a`), **neutral gray (`#94a3b8`)** remaining/uncompleted streets, and **emerald green (`#16a34a`)** completed streets.
  - Removed Fog of War from `/analytics` (and hid the Fog toggle in the Analytics Layers menu) so city boundaries and remaining streets are always unobstructed.

## [2.21.0] - 2026-12-25

### Changed

- **Information Architecture & UX Reorganization (`TopNav.tsx`, `Settings.tsx`, `About.tsx`, `LiveExplore.tsx`, `ActivityOverlayMenu.tsx`, `router.tsx`)**:
  - Streamlined the top navbar to 4 clean primary routes (**Planner**, **Live**, **Analytics**, **Settings**), replaced the blocking `AboutModal` popup with a dedicated `/about` page linked from Settings and the user menu, and consolidated all routing defaults, activity import/clear, track colors, Fog of War, and language controls into a single `/settings` page.
  - Promoted **Live GPS Clear** out of the Activities dropdown into a standalone `/live` screen with automatic Fog of War and a minimal Start/Stop HUD.
  - Slimmed `ActivityOverlayMenu` into a lightweight **Layers** popover (`Show My Paths` + `Fog of War` + link to Settings).
- **Unified Planner Dock, Compact Route Card & Tighter Gap-Fill Rings (`Toolbar.tsx`, `Sidebar.tsx`, `GapFillBar.tsx`, `MapContainer.tsx`, `Planner.tsx`)**:
  - Grouped `Draw`, `Gap Fill` (Magic Wand), `Bike / Walk`, and `Plan` into one centered floating pill dock instead of splitting buttons across opposite corners.
  - Removed the static `"Explore Every Inch"` marketing header from `Sidebar.tsx` and placed `New Plan` cleanly in the compact route result header.
  - Tightened Gap-Fill visual rings (`sqrt(km) * 0.22`) and presets to **`2 km` · `5 km` · `8 km`** (matching realistic urban exploration loops).
- **Unified MapLibre GL on Analytics & Feature-Flagged Experimental Map Themes (`Analytics.tsx`, `mapThemes.ts`)**:
  - Migrated `/analytics` from Leaflet to **MapLibre GL** so every map view in the app shares the exact same engine, basemap, and GPU Fog of War.
  - Hid experimental fantasy/3D map styles behind `ENABLE_EXPERIMENTAL_MAP_THEMES = false` (preserving all code intact while showing only **Classic** in the UI). Localized in `en-US`, `pt-BR`, and `es-ES`.

## [2.20.0] - 2026-12-25

### Added

- **Live In-Polygon Street Calculation Animation (`planningAnimation.ts`, `MapContainer.tsx`, `Planner.tsx`, `Loader.tsx`)**: Replaced the full-screen blocking loader during route generation with a sleek non-blocking bottom status pill and an animated MapLibre visualization clipped strictly inside the demarcated polygon—featuring a glowing polygon-clipped scan wave while fetching road data, softly illuminated candidate streets inside the area, and 7 simultaneous glowing route-exploration probes walking along real connected streets in real time until the optimized route completes. Added unit tests in `tests/planningAnimation.test.ts`.

## [2.19.0] - 2026-12-25

### Added

- **3D MapLibre GL Migration & HD-2D Toytown Vector Styles (`MapContainer.tsx`, `src/map/styles.ts`, `mapThemes.ts`)**: Migrated the Planner and Preview map from Leaflet to native `maplibre-gl` (`v6.23.1`) with OpenFreeMap vector tiles, 3D extruded pastel buildings (`fill-extrusion`), and a floating **2D / 3D** pitch toggle (`48°` tilted 3D view on **Pixel RPG**, **Adventure**, and **RPG Atlas**; flat `2D` on **Classic** and **Night**).
- **WebGL2 GPU Fog of War (`src/map/MapLibreFogLayer.ts`)**: Implemented a custom WebGL2 `CustomLayerInterface` rendering cleared activity/live-GPS blobs into a half-resolution framebuffer and shading the fog with 4×4 Bayer ordered dithering, twinkling zoom-aware sparkles, and a golden frontier glow in **Pixel RPG** mode (or sunlit procedural clouds in other themes).
- **Native Polygon Drawing & Smart Magic Wand (`Toolbar.tsx`, `Planner.tsx`, `MapContainer.tsx`)**: Replaced `leaflet-draw` and the old neighborhood Magic Wand with native MapLibre polygon drawing (`Finish`, `Delete last point`, `Cancel`, `Clear area`, and `4 km²` limit validation), and repurposed the Magic Wand toolbar button to launch the **Auto Gap-Fill Loop** flow with concentric `~2 / ~5 / ~10 km` rings. Localized in `en-US`, `pt-BR`, and `es-ES`.

## [2.18.0] - 2026-12-25

### Added

- **Pixel RPG Map Theme (`mapThemes.ts`, `FogOverlayLayer.ts`, `MapContainer.tsx`, `Analytics.tsx`, `style.css`)**: Added a retro pixel-art RPG map style featuring a warm sunlit cream-and-sand town palette, a **world-locked 4×4 Bayer ordered-dithered indigo-purple Fog of War** (semi-transparent checkerboard so unexplored streets stay faintly visible under chunky retro pixel edges), and a **16×16 pixel-art explorer sprite** (cyclist in Ride mode, adventurer in Walk mode) for both Live GPS Clear and Route Timeline preview markers. Localized in `en-US`, `pt-BR`, and `es-ES`.

## [2.17.3] - 2026-12-25

### Fixed

- **Clear Activities Confirm Button Visibility (`ActivityOverlayMenu.tsx`)**: Replaced `Button variant="ghost"` (whose `bg-transparent` overrode `bg-red-600`) with a solid `bg-red-600 hover:bg-red-700 text-white` confirmation button so "Yes, Delete" is clearly legible by default.

## [2.17.2] - 2026-12-25

### Fixed

- **Map Theme Switching Blanking Tiles (`MapContainer.tsx`, `Analytics.tsx`, `style.css`)**: Moved the dynamic `map-theme-${mapTheme}` class off the Leaflet `ref={mapRef}` root element onto an outer wrapper `<div>` so React re-renders never overwrite Leaflet's runtime `.leaflet-container` classes, applied theme CSS filters directly to `img.leaflet-tile`, and guarded `tileLayer.setUrl()` so tiles only reload when the basemap URL actually changes (Voyager ↔ Dark Matter).

## [2.17.1] - 2026-12-25

### Changed

- **Navbar Polish (`TopNav.tsx`)**: Changed navigation links (`Planner`, `Analytics`, `About`) to `font-medium` with route-aware active highlighting instead of always-bold text, hid the duplicate Analytics pie-chart icon on desktop (`md:hidden`), and turned the user initials avatar into an interactive dropdown menu showing name, email, Analytics shortcut, and Sign Out.
- **Safe Activity Deletion (`ActivityOverlayMenu.tsx`)**: Added an inline 2-step confirmation (`Cancel` / `Yes, Delete`) before clearing imported activities so users cannot accidentally wipe their local and cloud history with a single click.
- **Authoritative OpenStreetMap Completion & Street-Level Inspection (`overpass.ts`, `divisionCoverage.ts`, `Analytics.tsx`)**: Switched `/analytics` to query complete, unclipped **OpenStreetMap** municipal boundaries (`admin_level=9|10`, with Overture Maps fallback) and OpenStreetMap street graphs instead of tile-clipped zoom-12 Overture polygons, and added direct street-level rendering (green = completed, red = remaining) plus a data-source badge whenever a neighborhood is selected. Localized in `en-US`, `pt-BR`, and `es-ES`.

## [2.17.0] - 2026-12-25

### Added

- **Fantasy & Pokémon-Inspired Map Themes (`mapThemes.ts`, `MapContainer.tsx`, `Analytics.tsx`, `style.css`)**: Added 4 selectable map styles persisted in `useAppStore`: **Classic** (CARTO Voyager), **Adventure** (vibrant Pokémon-inspired emerald grass, cerulean water, and sunlit golden roads), **RPG Atlas** (warm antique fantasy parchment), and **Night** (CARTO Dark Matter).
- **One-Tap Map Style Picker (`ActivityOverlayMenu.tsx`, `PreferencesModal.tsx`)**: Added a visual 4-theme swatch switcher in both the quick overlay menu and Route Settings modal, fully localized in `en-US`, `pt-BR`, and `es-ES`.

## [2.16.0] - 2026-12-25

### Added

- **In-Preview Live Route Tweaks (`Sidebar.tsx`, `Planner.tsx`)**: Added a collapsible **Tune Route** drawer inside the generated-route preview sidebar allowing instant experimentation with **Avoid Completed Streets**, **Return to Start (Loop vs. Open Route)**, and **Polygon Expansion (`0–100 m`)**, reusing cached road data in memory so toggle recalculations run in milliseconds without re-fetching.
- **Open-Path Optimization (`closeLoop: false`)**: Added `closeLoop` support to `useAppStore.ts`, `PreferencesModal.tsx`, `optimizer.worker.ts` (cutting the closed Eulerian cycle at its longest redundant deadhead run), and `orienteering.ts` (using 100% of the distance budget without forcing a return leg). Localized in `en-US`, `pt-BR`, and `es-ES` with unit tests (`tests/orienteering.test.ts`).

## [2.15.1] - 2026-12-25

### Changed

- **Finalized Cloud Fog Preset**: Baked the tuned cloud parameters (`fogOpacity: 1`, `fogBrushMeters: 40`, `featherSpread: 1.65`, `cloudScale: 2.2`, `contrast: 1`, `lightStrength: 1.9`, `shadowColor: #afbed0`, `highlightColor: #ffffff`, `minAlpha: 0.96`) into `DEFAULT_CLOUD_CONFIG` in `FogOverlayLayer.ts` across both Planner and `/analytics`, and removed the temporary `CloudDebugPanel`.

## [2.15.0] - 2026-12-25

### Added

- **Live Cloud Fog Tuner (`CloudDebugPanel.tsx`)**: Added an interactive floating debug panel (visible whenever Fog of War is enabled) to tune `fogOpacity`, `minAlpha`, `cloudScale`, `contrast`, `lightStrength`, `fogBrushMeters`, `featherSpread`, `shadowColor`, and `highlightColor` in real time, with one-click **Reset** and **Copy Config JSON**. Localized in `en-US`, `pt-BR`, and `es-ES`.

## [2.14.2] - 2026-12-25

### Fixed

- **Zero-Lag Fog Panning (`FogOverlayLayer.ts`)**: Increased canvas pre-padding to `0.4` (40% buffer beyond all edges) and added synchronous edge-proximity redraws on `move` so the cloud fog always renders _ahead_ of incoming map tiles during scrolling instead of waiting for `moveend`.

## [2.14.1] - 2026-12-25

### Changed

- **Procedural Cloud Fog of War (`FogOverlayLayer.ts`)**: Upgraded the flat dark fog layer to a seamless tileable `256×256` procedural cloud texture (periodic 5-octave fBm noise with sunlit white highlights and cool sky-slate shadows) tiled in Leaflet layer coordinates via `createPattern`, with 3-pass soft feathered `destination-out` cutouts so clouds gently part around walked/cycled streets and the live GPS dot.

## [2.14.0] - 2026-12-25

### Added

- **Mobile-Optimized Game-Style Fog of War (`FogOverlayLayer.ts`)**: Restored and upgraded `FogOverlayLayer` with an 80% dark veil (`#000000`) punched clear along synced Strava/GPX paths, featuring per-activity bounding-box viewport culling, 2x capped DPR for iPhone stability, zoom-proportional street brush width, and `> 150 m` GPS jump filtering. Available on both the Planner map (`MapContainer.tsx`) and `/analytics` heatmap (`Analytics.tsx`).
- **Ephemeral Live GPS Fog-Clearing (`useLiveExplore.ts`)**: Added a **Live GPS Clear** toggle in `ActivityOverlayMenu.tsx` using `watchPosition` + Screen Wake Lock API to clear the fog around your live blue dot while walking outdoors without recording or saving workouts (keeping Strava as the source of truth). Localized in `en-US`, `pt-BR`, and `es-ES`.

## [2.13.1] - 2026-12-25

### Fixed

- **Accurate Street Completion Matching (`coverageMatcher.ts`)**: Added `45°` undirected street-axis heading alignment, tightened GPS matching tolerance from `20 m` to `15 m`, and filtered out GPS pause/teleport jumps (`> 150 m` single steps) so perpendicular intersection stubs and GPS jumps no longer inflate neighborhood completion percentages. Updated unit tests in `tests/coverageMatcher.test.ts`.

## [2.13.0] - 2026-12-25

### Added

- **Dedicated Analytics Page (`/analytics`)**: Replaced the coverage modal with a dedicated split-view Analytics page (`src/pages/Analytics.tsx`, `src/router.tsx`) featuring an interactive Leaflet neighborhood completion heatmap (color-coded polygons from `0%` slate to `80%+` emerald with centered `%` pill badges, hover tooltips, click-to-focus, Strava track overlay, and Walk/Ride toggle).
- **Clickable Home Logo & Nav Link**: Wrapped the Rotas logo and title in `TopNav.tsx` in a `<Link to="/">` to navigate home, and added an **Analytics** link/icon pointing to `/analytics` (`en-US`, `pt-BR`, `es-ES`).

## [2.12.2] - 2026-12-25

### Fixed

- **Gap-Fill Loop Footprint Rings**: Replaced raw geometric radius rings (2 km / 5 km / 10 km radius) with realistic street-grid **loop-footprint rings** (`radius ≈ loopKm / 3.5`, so `~2 km` ≈ 0.6 km radius, `~5 km` ≈ 1.4 km radius, `~10 km` ≈ 2.8 km radius) and simplified `GapFillBar.tsx` to a single intuitive loop distance picker (`2 / 5 / 10 km` + custom km).

## [2.12.1] - 2026-12-25

### Fixed

- **City & Area Progress (`CoverageModal.tsx`)**: Added an immediate **Visible Map Area** completion summary card, converted Overpass fallback payloads via `osmtogeojson`, streamed neighborhood completion results live into the UI as each area finishes, and surfaced actionable error feedback instead of failing silently when zoomed out too far.

## [2.12.0] - 2026-12-25

### Added

- **Interactive Map Radius Picker (2 km / 5 km / 10 km)**: Replaced the blocking Gap-Fill modal with a live interactive map picker (`GapFillBar.tsx` + concentric geodesic `L.circle` rings in `MapContainer.tsx`). Clicking **Gap Fill** now renders labeled `2 km`, `5 km`, and `10 km` rings directly on the map; clicking anywhere on the map (or tapping **My GPS**) moves the start pin and rings immediately so you can visually frame unvisited Strava gaps before generating a loop.
- **Expanded Overture Tile Limit**: Increased `MAX_TILES_PER_REQUEST` in `worker/overture.ts` from `16` to `36` to support larger radius gap-fill queries smoothly.

## [2.11.1] - 2026-12-25

### Fixed

- **Avoid Completed Streets Cost Weight**: Reduced the transit cost multiplier for already-completed inside-polygon streets in `optimizer.worker.ts` from `1.5x` to `1.001x` (a minimal 0.1% tie-breaker), ensuring the optimizer only skips completed streets when unnecessary and always uses them as bridges whenever doing so reduces total physical walking/cycling distance. Added unit test in `tests/optimizer.test.ts`.

## [2.11.0] - 2026-12-25

### Added

- **Distance-Budgeted Gap-Fill Loop (Phase 3 — Arc Orienteering)**:
  - Added multi-start Arc Orienteering solver (`src/workers/orienteering.ts`, `solveArcOrienteering`) integrated into `optimizer.worker.ts` (`requestType: 'gap_fill'`), generating closed loops anchored at a start point that maximize newly-completed streets while staying within a custom distance budget (`1–50 km`) and avoiding already-completed streets.
  - Added `GapFillModal.tsx` and a **Gap Fill** button in `Toolbar.tsx` supporting `3 / 5 / 10 / 15 / 20 km` presets or custom distance, Walk/Ride mode, and Map Center or My GPS start location. Localized in `en-US`, `pt-BR`, and `es-ES` with unit tests (`tests/orienteering.test.ts`).

## [2.10.0] - 2026-12-25

### Added

- **City & Neighborhood Completion Percentage (Phase 2)**:
  - Added `migrations/0002_coverage.sql` (`user_division_progress` D1 table) and `/api/coverage` Worker endpoints (`worker/coverage.ts`) to persist per-user neighborhood/city progress across devices.
  - Added `src/utils/divisionCoverage.ts` (`computeDivisionCoverage`, `extractOuterRing`, `extractActivityPolylines`) and unit tests (`tests/divisionCoverage.test.ts`).
  - Added `CoverageModal.tsx` accessible from `TopNav.tsx` to scan neighborhoods in the current map viewport against synced Strava/GPX activities, showing combined city progress and sortable per-neighborhood completion bars. Localized in `en-US`, `pt-BR`, and `es-ES`.

## [2.9.0] - 2026-12-24

### Added

- **Avoid Completed Streets (Gap-Filling Phase 1)**: Added spatial segment-coverage matching (`src/utils/coverageMatcher.ts`) comparing synced Strava/GPX activities against Overture/OSM street segments (`buildActivitySegmentGrid`, `isSegmentCompleted`).
- **Preferences & Route Stats**: Added an **"Avoid Completed Streets"** toggle in `PreferencesModal.tsx` (`useAppStore.ts`) that skips already-completed streets as required targets in `optimizer.worker.ts` (keeping them as low-cost `1.5x` inside-polygon bridges), shows a **New vs. Repeated** km breakdown in `Sidebar.tsx`, and alerts cleanly when an area is 100% completed. Localized in `en-US`, `pt-BR`, and `es-ES` with unit tests (`tests/coverageMatcher.test.ts`).

## [2.8.0] - 2026-12-24

### Added

- **User Accounts & Cloud Activity Sync (Cloudflare D1)**: Added `rotas-db` Cloudflare D1 database (`migrations/0001_initial.sql`) with `users`, `sessions`, and `activities` tables.
- **Worker Auth & Activities API**: Implemented PBKDF2-SHA256 authentication (`/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`) in `worker/auth.ts` with HttpOnly session cookies, plus batched activity sync (`/api/activities` `GET`/`POST`/`DELETE`) in `worker/activities.ts`.
- **Automatic Activity Overlay & Auth UI**: Added `AuthModal.tsx`, `src/api/auth.ts`, and TopNav account controls; signed-in users automatically sync local IndexedDB activities to D1 and see all uploaded Strava/GPX paths overlaid on the map on load. Localized in `en-US`, `pt-BR`, and `es-ES` with unit tests (`tests/auth.test.ts`).

## [2.7.1] - 2026-12-24

### Fixed

- **Mobile Viewport Layout**: Changed `RouteTimeline.tsx` from `fixed top-4` (which was hidden underneath the 64px `TopNav` bar at `z-[9999]`) to `absolute top-3 inset-x-3` inside the map container, and compacted mobile `Sidebar.tsx` spacing/padding (`max-h-[58vh]`) so the Bike/Walk switcher, route stats, and timeline scrubber all fit cleanly on mobile viewports without overlapping or clipping.

## [2.7.0] - 2026-12-24

### Added

- **In-Preview Sport Switcher**: Added a Bike/Walk segmented toggle (`#switch-sport-bike` / `#switch-sport-walk`) in `Sidebar.tsx` when viewing a generated route in `Planner.tsx`, allowing users to switch between cycling and walking and immediately regenerate the route for the same polygon without redrawing. Localized in `en-US`, `pt-BR`, and `es-ES`.

## [2.6.0] - 2026-12-24

### Added

- **Watch-Ready GPX Turn Waypoints (`extractTurnWaypoints`)**: Enhanced `buildGpxContent` in `src/utils/gpxExport.ts` to emit GPX 1.1 `<wpt>` elements for `Start`, `Turn Right`, `Sharp Right`, `Turn Left`, `Sharp Left`, `U-turn`, and `Finish` with kilometer markers and standard watch symbols (`Flag, Green`, `Right`, `Left`, `U-Turn`, `Flag, Checkered`), XML escaping, and unit tests in `tests/gpxExport.test.ts`.
- **Overture Street Name Propagation**: Forwarded Overture street names into `tags.name` on `OsmWayElement` in `worker/overture.ts`.

## [2.5.0] - 2026-12-24

### Added

- **Exact Eulerian Degree Balancing (`balanceEulerianDegrees`)**: Added a binary-heap Min-Cost Flow Dijkstra repair pass in `optimizer.worker.ts` that repairs any vertex degree imbalance (`inDegree !== outDegree`) from LP fractional rounding, guaranteeing a valid closed Eulerian circuit on all graphs.
- **Integer MILP & Balanced Heuristic**: Enabled integer constraints (`model.ints`) in `javascript-lp-solver` for contracted graphs up to 200 super-edges, upgraded `solveMCPPHeuristic` to orient bidirectional edges to minimize initial vertex imbalance, and added `inDegree === outDegree` assertions on all integration fixtures.

## [2.4.0] - 2026-12-24

### Added

- **Topological Graph Contraction (`contractGraph`)**: Collapsed degree-2 geometry node chains into super-edges in `optimizer.worker.ts` while preserving full intermediate polyline curvature, shrinking LP solver problem sizes by ~4x–5x (e.g., 2,235 segments → 593 super-edges) and eliminating unnecessary greedy fallbacks.
- **Turn-Aware Hierholzer**: Updated `hierholzer` in `optimizer.worker.ts` to score outgoing edges by turn angle relative to incoming compass bearing (`computeBearing`, `turnAngleDeg`), preferring straight continuations and strongly penalizing U-turns (`> 150°`).

## [2.3.0] - 2026-12-24

### Added

- **Route Timeline Preview**: Added an interactive kilometer-based timeline scrubber (`RouteTimeline.tsx`, `useRouteTimeline.ts`, `routeTimeline.ts`) for both the Planner and shared Preview pages, featuring Play/Pause, playback speed (`1x` / `2x` / `4x`), exact distance interpolation, and dual-color map rendering (dark red `#991b1b` for already-traveled segments, pinkish-red `#fb7185` for remaining segments) with full localization (`en-US`, `pt-BR`, `es-ES`) and unit tests (`tests/routeTimeline.test.ts`).

### Fixed

- **Route Optimizer (Iteration 1)**: Assigned unique per-segment edge IDs (`${wayId}_${index}`) in `optimizer.worker.ts` so LP solver constraints/variables no longer collide across multi-node ways; tightened `isTarget` polygon boundary filtering to prevent outside-polygon spikes; added a 5x outside-polygon transit penalty; reversed `oneway=-1` segments in bike mode; and recorded true edge distances on deadhead/bridging edges.

## [2.2.1] - 2026-11-20

### Fixed

- **PostHog Analytics**: Guarded `posthog.init()` in `src/lib/posthog.tsx` when `VITE_PUBLIC_POSTHOG_KEY` is missing, fixed `ui_host` to `https://eu.posthog.com`, passed `VITE_PUBLIC_POSTHOG_KEY` and `VITE_PUBLIC_POSTHOG_HOST` into the GitHub Actions production build (`.github/workflows/deploy.yml`), and added `.env.example`.

## [2.2.0] - 2026-11-20

### Added

- **Neighborhood Search (Overture Maps Divisions PMTiles)**: Added `POST /api/neighborhoods` (`worker/overture.ts`) reading official Overture Maps `divisions.pmtiles` (`division_area` layer) with area filtering (`0.05–25 km²`) and 30-day Cloudflare edge caching.
- **Magic Wand Upgrade**: Updated `fetchNeighborhoods` (`src/api/overpass.ts`) and `MapContainer.tsx` to use `/api/neighborhoods` (Overture Maps GeoJSON directly) as the primary source with automatic Overpass fallback.

## [2.1.0] - 2026-11-20

### Added

- **Road Network Engine (Overture Maps PMTiles)**: Added `POST /api/roads` (`worker/overture.ts`) to fetch and decode road networks directly from official Overture Maps `transportation.pmtiles` on Amazon S3 via HTTP Range requests, dynamically resolving the latest monthly release from Overture's STAC catalog and caching responses at the Cloudflare edge for 7 days.
- **Automatic Fallback**: Updated `src/api/overpass.ts` to use `/api/roads` (Overture Maps) as the primary road network source, with automatic fallback to `/api/overpass` if needed.
- **Tests**: Added unit tests for `worker/overture.ts` (`tests/overture.test.ts`).

## [2.0.0] - 2026-11-20

### Changed

- **Architecture (Local-First + Single Cloudflare Worker)**: Consolidated the frontend SPA and Overpass proxy into a single Vite + Cloudflare Workers with Static Assets project (`@cloudflare/vite-plugin` + `wrangler.jsonc`), replacing the previous multi-platform setup (Vercel + 2 separate Cloudflare Workers + Supabase), and added `rotas.icaromh.com` as a Cloudflare Workers Custom Domain mirror alongside `rotas.cc`.
- **Overpass Proxy**: Moved the Overpass proxy into `worker/overpass.ts` served at same-origin `/api/overpass`, adding per-endpoint 15s timeouts, automatic multi-instance fallback, and Cloudflare Cache API edge caching (24h for road networks, 7d for neighborhood boundaries).
- **CI/CD**: Replaced separate Supabase and API proxy workflows with a single `.github/workflows/deploy.yml` that runs tests, builds, and deploys to Cloudflare Workers.

### Added

- **Local Activity Overlay**: Replaced the paid Strava OAuth/Postgres sync with a 100% browser-local activity overlay (`ActivityOverlayMenu.tsx`, `activityParser.ts`, `activityStorage.ts`) supporting `.gpx`, `.tcx`, `.geojson`, and Strava bulk export `.zip` archives persisted in IndexedDB.
- **Tests**: Added unit tests for `activityParser.ts` and updated `tests/proxy.test.ts` to test `worker/overpass.ts` directly.

### Removed

- **Infrastructure**: Removed `supabase/` (Postgres, `pgmq`, Edge Functions, Docker requirement), `api-proxy/`, `proxy/`, dead `src/api/routes.ts`, `src/pages/AuthCallback.tsx`, and `StravaUserMenu.tsx`.

### Fixed

- **PWA Caching**: Excluded `/api/*` from Workbox `StaleWhileRevalidate` caching (`NetworkOnly` + `navigateFallbackDenylist`) to prevent stale API responses.

## [1.24.9] - 2026-09-08

### Fixed

- **Map**: Added CARTO Basemaps API key parameter to raster tile layer URL (`MapContainer.tsx`) to eliminate the "API key required" watermark. Supported custom `VITE_CARTO_API_KEY` environment variable with fallback to default project key.

## [1.24.8] - 2026-07-20

### Fixed

- **Deploy**: Added `packageManager` field (`pnpm@11.15.1`) to `package.json` to instruct Vercel (via Corepack) to use the correct `pnpm` version, preventing deployment build failures caused by version mismatches with the `engines` field.

## [1.24.7] - 2026-07-20

### Changed

- **Dependencies**: Configured the project to strictly use `pnpm` (version 11+) instead of `npm`. Added `.npmrc` with `engine-strict=true` and updated `engines` field in `package.json` to reject `npm install`.
- **Dependencies**: Created GitHub issue #41 to plan the normalization of PNPM in the monorepo and implement Max Age (5 days) security checks for dependencies.

## [1.24.6] - 2026-07-19

### Fixed

- **Authentication**: Fixed an issue where the Strava login flow would always redirect back to `localhost` even in production. The authentication API now dynamically parses the origin of the requesting frontend to accurately construct the redirect callback URL (e.g., `rotas.cc`).

## [1.24.4] - 2026-07-17

### Fixed

- **UI Conflict**: Resolved a visual and state conflict between the "Magic Wand" neighborhood selector and the Leaflet Draw Polygon tool (closes #19).
  - Changed the CSS class of the Magic Wand button to prevent it from inheriting the Draw Polygon background icon, resolving the visual overlap.
  - Added programmatic cancellation to ensure that activating the Magic Wand cancels any active Draw session, and vice-versa, preventing dual interaction modes.
- **Mobile Navigation**: Added an auto-fit bounds (`fitBounds`) adjustment with padding when the Magic Wand loads neighborhoods. This automatically frames the fetched neighborhoods perfectly on screen, making it much easier for mobile users to navigate and select an area without difficult touch panning.

## [1.24.3] - 2026-07-17

### Fixed

- **Map**: Fixed an issue where the generated route was partially obscured by the bottom popover/sidebar on both mobile and desktop views by dynamically adjusting Leaflet's `fitBounds` padding based on window width.

## [1.23.2] - 2026-07-17

### Added

- **Documentation**: Added instructions to `README.md` on how to bring your own Strava API key for local development.

## [1.23.1] - 2026-07-13

### Changed

- **Internal**: Translated `AGENTS.md` to English and added a strict English language requirement for AI agents.

## [1.19.3] - 2026-07-11

### Removed

- **Features**: Removed experimental `fogMode` state from `useAppStore.ts` as the test will not be moved forward.

## [1.19.2] - 2026-07-11

### Fixed

- **i18n**: Revised the frontend codebase to extract and localize previously hardcoded strings.
  - Added new translation namespaces (`strava`, `auth`, `common`, and extended `about`) to `en-US.json`, `pt-BR.json`, and `es-ES.json`.
  - Replaced hardcoded text in `StravaUserMenu.tsx`, `AuthCallback.tsx`, `AboutModal.tsx`, and `AlertModal.tsx` with `react-i18next`'s `useTranslation` hook.

## [1.19.1] - 2026-07-08

### Fixed

- **Supabase Queues Webhook**: Wired up the `pgmq` queue to automatically trigger the `strava-sync` Edge Function using a native Postgres database webhook (`pg_net`), replacing the need for an external cron/polling worker.
- **Queue Cleanup**: Updated the `strava-sync` Edge Function to explicitly delete messages from the `pgmq` queue upon successful execution, preventing infinite retries.
- **Local Permissions**: Added a database migration granting `SELECT`, `INSERT`, and `UPDATE` privileges on `users` and `activities` tables to the `anon`, `authenticated`, and `service_role` to prevent `42501` permission errors during local development.
- **Documentation**: Added instructions to `README.md` and `.agents/AGENTS.md` on using `npx supabase db reset` to resolve stuck local queues or stale database states.

## [1.19.0] - 2026-07-08

### Changed

- **Architecture**:
  - Migrated the entire Strava sync backend from Cloudflare Workers to **Supabase Edge Functions**.
  - Migrated the background task architecture from Cloudflare Queues to Supabase native durable queues via the **pgmq** PostgreSQL extension.
  - Replaced wrangler CLI with Supabase CLI for deployment and local development.
  - Configured Vite Proxy to resolve API routes directly to the local Edge Functions environment.

## [1.18.0] - 2026-07-08

### Changed

- **Serverless API Migration**:
  - Migrated the entire Node.js Express backend to a global, edge-optimized Cloudflare Worker (`/api`).
  - Rewrote API routing using the lightweight `Hono` web framework for maximum performance.
  - Replaced in-memory background polling with enterprise-grade **Cloudflare Queues**, completely decoupling the heavy Strava synchronization process from the HTTP request cycle.
  - Implemented intelligent Strava Rate Limiting: the Queue Consumer actively parses `X-RateLimit-Limit` and `X-RateLimit-Usage` headers, automatically backing off and re-queuing sync messages if the 15-minute or daily quota is nearing exhaustion.
  - Status polling now accurately queries the Supabase `users` table as the single source of truth across the entire distributed Cloudflare network.
  - Consolidated and organized all Supabase database migrations into a standard `supabase/migrations/` directory structure.

## [1.17.0] - 2026-07-08

- **Strava Sync Improvements**:
  - Moved Strava synchronization to a non-blocking background job, keeping the HTTP requests responsive.
  - Added real-time frontend UI polling to display live background sync status without blocking the UI.
  - Implemented an intelligent cache using the latest `start_date` to only fetch new activities from Strava.
- **Strava UI Refactoring**:
  - Moved Strava connection and sync buttons to a dedicated user menu popover in the top navigation header, organized into logical sections.
  - Added Strava profile picture fetching and display for authenticated users.
  - Added a "Disconnect" button to easily log out and clear the local Strava session.
  - Added dynamic Color Picker and Opacity Slider controls for the Strava path overlay.
  - Disabled PostHog analytics capture when running in the local development environment.

### Fixed

- Map now respects the user's current view and zoom level when toggling Strava paths instead of zooming out globally.
- Fixed an issue where the top navigation menu popovers were hidden behind the Leaflet map controls by adjusting the `z-index`.
- Fixed visual pollution and opacity stacking of overlapping Strava paths by implementing a unified Canvas renderer overlay.

## [1.16.0] - 2026-07-08

### Added

- **Strava Integration (POC)**:
  - Added a Node.js Express backend (`/server`) for Strava OAuth and API integration.
  - Setup PostGIS database schema in Supabase for storing Strava activities.
  - Implemented Strava Sync to fetch and store covered paths as GeoJSON.
  - Added UI in the planner to connect to Strava and toggle "Show My Paths".
  - Rendered covered paths on the Leaflet map using GeoJSON layer.

## [1.15.0] - 2026-07-08

### Added

- **PostHog analytics integration**:
  - Integrated PostHog analytics (`posthog-js` and `posthog-js/react`) for user behavior tracking and exception capture.
  - Configured `PostHogProvider` and `PageViewTracker` in `src/lib/posthog.tsx`.
  - Added tracking for 8 business-critical user events:
    - `route_generated` and `route_generation_failed` in `src/pages/Planner.tsx`.
    - `route_shared` and `route_preview_toggled` in `src/components/Sidebar.tsx`.
    - `gpx_exported` in `src/components/ExportGpxButton.tsx`.
    - `sport_mode_changed` in `src/components/Toolbar.tsx`.
    - `preferences_saved` in `src/components/PreferencesModal.tsx`.
    - `shared_route_viewed` in `src/pages/Preview.tsx`.

### Changed

- **PostHog ingestion endpoint**:
  - Configured `posthog` to send events directly to the official PostHog EU ingestion URL (`https://eu.i.posthog.com`) rather than proxying through the Vite development server.

## [1.13.2] - 2026-06-29

### Fixed

- **i18n: replace hardcoded `alert()` calls with localized custom modal (closes #13)**
  - Replaced 2 native `alert()` calls in `src/components/MapContainer.tsx` (polygon draw and edit over-area checks) with a custom `AlertModal` component.
  - `AlertModal` features glassmorphism design consistent with the project, smooth open/close animations (`open:animate-in fade-in zoom-in-95`), and full ARIA accessibility (`role="dialog"`, `aria-modal`, `aria-labelledby`, `aria-describedby`).
  - Added i18n keys under the `map` namespace in all 3 locale files (`en-US.json`, `pt-BR.json`, `es-ES.json`): `map.areaLimitTitle`, `map.polygonTooLarge` (with `{{areaKm2}}` and `{{maxArea}}` interpolation), `map.polygonEditedTooLarge`.
  - State for modal open/message is hoisted to component level (above Leaflet event scope) so it correctly triggers React re-renders.
  - No hardcoded strings remain in the polygon area validation code paths.

### Added

- **`src/components/AlertModal.tsx`** — reusable modal component with props `isOpen`, `message`, `onClose`, `title?`.
- **`src/components/AlertModal.test.tsx`** — 8 Vitest unit tests (jsdom environment) covering: render when open, hidden when closed, X-button close, OK-button close, Escape key (dialog `close` event), message content, accessibility attributes, optional title.
- `jsdom` and `@testing-library/jest-dom` added as dev dependencies.
- `vite.config.ts` extended with Vitest workspace projects: `unit` (Node, `tests/**/*.test.ts`) and `components` (jsdom, `src/**/*.test.tsx`) — all 67 tests pass.

## [1.13.0] - 2026-06-29

### Added

- **Vitest unit test suite** — comprehensive test coverage for all core algorithmic and utility modules:
  - `tests/optimizer.test.ts` (39 tests): Full assertion-driven coverage of the MCPP pipeline —
    `CustomMultiGraph` data structure, `extractLargestSCC` (Tarjan's algorithm), `isPointInPolygon`
    (ray-casting), `buildBaseData` (OSM parsing), `hierholzer` (Eulerian circuit extraction) and
    `solveMCPPAndBuildEulerianGraph` (LP/heuristic MCPP solver). Includes two fixture-driven
    integration tests that validate the closed-circuit invariant on real OSM data.
    Every complex algorithm suite includes explanatory comments describing what the algorithm does,
    why it is needed, and what invariant the test verifies.
  - `tests/gpxExport.test.ts` (10 tests): Validates `buildGpxContent` XML structure, coordinate
    embedding, default/custom route names, and edge cases (empty path, single point).
  - `tests/routeSharing.test.ts` (10 tests): Enhanced coverage for encode/decode round-trips —
    URL-safety, single-point paths, legacy uncompressed polyline URLs, 200-point large path
    round-trip, and compression ratio assertion.
- Vitest `test` block added to `vite.config.ts` (Node environment, `globals: true`, `include` pattern).

## [1.12.4] - 2026-06-29

### Fixed

- **Proxy hotfix**: regressão introduzida em v1.12.3 causava `406 Not Acceptable` ao chamar `overpass-api.de`.
  - Header `Accept` revertido de `application/json` para `*/*` — o firewall anti-bot da FOSSGIS rejeita valores específicos de `Accept`.
  - HTTP `406` adicionado ao `shouldFallback()`, garantindo que o proxy tente o próximo endpoint em vez de devolver o erro ao cliente.

## [1.12.3] - 2026-06-29

### Changed

- **Proxy (`proxy/src/index.ts`)**: Lista de endpoints atualizada com base nas instâncias públicas oficiais do Overpass API:
  - Adicionado `maps.mail.ru/osm/tools/overpass` (VK Maps — sem rate limit declarado).
  - `overpass.kumi.systems` substituído pelo novo endereço `overpass.private.coffee`.
  - Erros HTTP **429 (Too Many Requests)** agora acionam fallback para o próximo endpoint em vez de retornar imediatamente ao cliente.
  - Adicionado header `Referer` em conformidade com a política de uso da OSM/FOSSGIS.
- **API client (`src/api/overpass.ts`)**:
  - Unificados todos os caminhos de fetch em um único helper `queryOverpass()` com `AbortController`, timeout de 60 s e form-encoding `data=` consistente.
  - Mensagens de erro específicas para timeout e rate-limit (429).
  - Exportado tipo `OverpassResponse` para tipagem correta dos consumidores.
  - Separada a construção das queries em `buildRoadQuery()` para melhor legibilidade.

## [1.12.2] - 2026-06-29

### Refactored

- Extraídos todos os SVGs inline que não são ícones React para arquivos dedicados em `public/icons/`:
  - `gps-locate.svg` — ícone do botão GPS/Localização no mapa (Leaflet custom control)
  - `magic-wand.svg` — ícone do seletor de bairros (Leaflet custom control)
  - `draw-polygon.svg`, `edit-nodes.svg`, `delete-polygon.svg` — ícones personalizados da toolbar do Leaflet Draw
- `MapContainer.tsx`: strings `.innerHTML` com SVG substituídas por tags `<img src="/icons/...">`.
- `style.css`: data-URIs `background-image: url('data:image/svg+xml;...')` substituídas por `url('/icons/...')`, reduzindo o tamanho do CSS compilado.

## [1.12.1] - 2026-06-29

### Refactored

- Extração da lógica de exportação GPX do `Planner.tsx` e `Preview.tsx` para uma função utilitária pura (`src/utils/gpxExport.ts` — `buildGpxContent` / `downloadGpx`) e um componente React auto-contido (`ExportGpxButton`).
- A prop `onExportGpx` foi removida da interface pública do `Sidebar`, que agora renderiza o `ExportGpxButton` diretamente recebendo apenas os dados do percurso.

## [1.12.0] - 2026-06-28

### Added

- Refatoração das chamadas de rede (Fetch API) para a proxy do Overpass utilizando `@tanstack/react-query`.
- Criação de um módulo externo de API (`src/api/overpass.ts`) para centralizar lógicas de rede, removendo dependência de rede de dentro dos web workers para focar o processamento exclusivamente na CPU.

## [1.11.1] - 2026-06-28

### Fixed

- Correção de localização (i18n) pendente nos botões internos de desenho do mapa (Leaflet Draw) e nos textos do loader global (Busca de Bairros).
- Adição de testes de regressão visual para o estado de desenho (Drawing In Progress).

## [1.11.0] - 2026-06-28

### Added

- Localização completa do aplicativo para Português (`pt-BR`), Inglês (`en-US`) e Espanhol (`es-ES`) utilizando a biblioteca `react-i18next`.
- Componente seletor de idiomas (`LanguageSelector`) adicionado no cabeçalho (`TopNav`) para troca instantânea de idioma.
- Detecção automática de idioma baseada no navegador do usuário.

## [1.10.8] - 2026-06-28

### Added

- Introdução de testes E2E Mobile com suporte a Safari (WebKit) via Playwright.
- Implementação de testes de regressão visual (Visual Regression Tests) focados nos estados críticos da interface de usuário, com a área do mapa mascarada para evitar falsos positivos gerados pelo carregamento assíncrono dos tiles.
- Adição dos scripts `test:e2e:visual` e `test:e2e:visual:update` no `package.json`.

## [1.10.7] - 2026-06-28

### Fixed

- Correção de um espaçamento (gap) extra de 12px que aparecia no layout mobile entre as ferramentas de desenho e a "Magic Wand" quando o polígono ainda não havia sido desenhado, causado por elementos de UI invisíveis do Leaflet Draw.

## [1.10.6] - 2026-06-28

### Fixed

- Ajuste no layout mobile para alinhar o botão de configurações (`Settings`) verticalmente abaixo do ícone de esporte, acompanhando o fluxo do menu de desenho.

## [1.10.4] - 2026-06-28

### Changed

- O selector de esporte na visualização mobile agora exibe ícones SVG dedicados (pessoa caminhando / bicicleta) em vez de texto, melhorando a experiência de usuário e ocupando menos espaço na tela.

## [1.10.3] - 2026-06-28

### Fixed

- Selector de esporte (Ciclismo/Caminhada) e botão de configurações movidos da barra de navegação principal (`TopNav`) para flutuar diretamente sobre o mapa (`Toolbar`) na visualização mobile, garantindo uma interface mais limpa.

## [1.10.2] - 2026-06-28

### Fixed

- Correção no layout mobile onde o ícone da "Magic Wand" se sobrepunha ao menu de ferramentas de desenho do polígono (agora renderizam em coluna).

## [1.10.1] - 2026-06-28

### Added

- Criação de uma biblioteca de componentes de UI (`src/components/ui/Button.tsx`).
- Criação de uma biblioteca de ícones centralizada (`src/components/icons/index.tsx`).

### Changed

- Refatoração de todos os botões e SVGs inline da aplicação para utilizar os novos componentes padronizados, melhorando consistência visual e manutenibilidade.

## [1.8.0] - 2026-06-28

- Migração completa da arquitetura vanilla TypeScript para React (v19).
- Centralização do estado global utilizando `zustand`.
- Modularização da interface (anteriormente no `index.html`) em diversos componentes isolados (e.g., `MapContainer`, `Sidebar`, `Toolbar`), melhorando a manutenibilidade e escalabilidade do código.
- Testes end-to-end do Playwright ajustados para suportar o ciclo de vida dos componentes React.

## [1.7.0] - 2026-06-28

### Added

- Configuração de testes E2E utilizando o Playwright (`@playwright/test`).
- Testes end-to-end (E2E) para garantir a integridade dos fluxos de criação e compartilhamento de rotas (caminhada e ciclismo) de forma automatizada.

### Fixed

- A modalidade de esporte escolhida (`mode`) e a distância agora são corretamente persistidas nas URLs compartilhadas mesmo quando o usuário desenha o polígono manualmente.

## [1.5.0] - 2026-06-27

### Added

- Novas opções de personalização de rotas com botão "Settings" na interface:
  - **Polygon Expansion (Slider):** O usuário agora pode escolher uma distância (de 0m a 100m) para extrapolar o polígono ao buscar ruas.
  - **Cycling Preference:** Opção para ciclistas escolherem o tipo de vias ("Qualquer rua", "Mais segura", "Apenas ciclovias estritas").

### Changed

- Otimização das consultas de `Overpass API` no worker, permitindo refinar a busca baseada na preferência de ciclofaixas selecionada pelo usuário.

## [1.4.18] - 2026-06-27

### Fixed

- Corrigido problema onde o Global Loader não desaparecia após carregar os bairros salvos na memória cache.

## [1.4.17] - 2026-06-27

### Added

- Implementado um "Global Loader" em tela cheia que bloqueia interações do usuário enquanto rotas são calculadas ou bairros são buscados.
- Cache inteligente no lado do cliente (Cache API do navegador) para chamadas do mapa de bairros, acelerando radicalmente consultas repetidas à mesma área geográfica.

### Changed

- Estilo dos botões desabilitados foi aprimorado para exibir visualmente o estado de bloqueio (`cursor-not-allowed`).

## [1.4.16] - 2026-06-27

### Fixed

- Algoritmo aprimorado para não excluir ruas que ficam nas bordas ou limites do polígono desenhado. Foi adicionada uma "gordura" (buffer de ~22m) que garante que a via não seja ignorada se qualquer extremidade ou o centro dela estiver rente ou tangenciando o limite da marcação.

## [1.4.15] - 2026-06-27

### Changed

- Adicionada tag "Beta" e link para o repositório do GitHub no modal "About".

## [1.4.14] - 2026-06-27

### Fixed

- Corrigido algoritmo de geração de rotas (MCPP) no modo "Walking" para bairros onde as fronteiras cortam ruas e geram redes desconexas, garantindo que o trajeto resultante seja integralmente conectado e cubra todas as vias necessárias.

## v1.4.13

- **Proxy Resilience**: Added fallback logic to the Cloudflare Worker proxy (`rotas-overpass-proxy`) to automatically switch between multiple public Overpass API endpoints (`overpass-api.de`, `lz4.overpass-api.de`, `z.overpass-api.de`, `overpass.kumi.systems`) when encountering `504 Gateway Timeout` or other `5xx` errors.

## v1.4.12

- **About Modal**: Added an "About" button to the navbar (with a dedicated icon for mobile) that opens a centered modal dialog. The modal displays information about the project ("Rotas") and credits the author (Icaro MH).

## v1.4.11

- **Navbar Fix**: Updated the "Planner" link in the navigation bar to correctly redirect to the home page (`/`) instead of using a dead hash link (`#`).

## v1.4.10

- **Consistent Sport Tag Visibility**: Ensured that the sport tag ("Ride" or "Walk") is always displayed in the "Done" view and shared route view, even for custom drawn polygons that don't have a neighborhood name. In these cases, it defaults to displaying "Custom Route".

## v1.4.9

- **Title Update**: Updated the application `<title>` in `index.html` to "Rotas - Explore Every Inch" for better alignment with the internal branding.

## v1.4.8

- **UI Cleanup**: Fully removed the legacy speed input elements from the HTML interface, as the application now relies completely on fixed speed constants.

## v1.4.7

- **Build CSS Fix**: Corrected the CSS import order in `main.ts` — `style.css` is now imported after `leaflet.css` and `leaflet-draw.css`, ensuring custom overrides (like `.leaflet-draw-toolbar { margin-top: 0 }`) always win in the production bundle.

## v1.4.6

- **Shared View Layout Fix**: Fixed the Preview and GPX buttons alignment in shared view so that they sit side-by-side on the same row.
- **Shared View Estimated Time**: Render the estimated time dynamically in the shared view by calculating it from the shared distance and mode parameters using fixed constants.

## v1.4.5

- **Shared View UI Overhaul**: The sidebar in shared route view now shows the "Explore Every Inch" header at all times. Action buttons (Preview, GPX) are pinned to the bottom of the sidebar as a fixed footer alongside the "Viewing an external route" notice. In shared view, Preview and GPX appear side-by-side in a single row. The sidebar now has fully rounded corners on desktop via `overflow-hidden` clipping child elements. **New Plan** in shared view redirects to `/` to start fresh, instead of producing a broken in-place reset with stale UI.
- **Speed/Pace Input Removed**: The speed and pace inputs have been replaced with fixed constants (`SPEED_BIKE = 17 km/h`, `PACE_WALK = 10 min/km`), simplifying the UI.

## v1.10.1

- **TypeScript Configuration**: Enabled `"strict": true` (which includes `"strictNullChecks"`) in `tsconfig.json` to satisfy TanStack Router's requirement for correct route parameter and search type inference, resolving the compiler error in `src/router.tsx`.

## v1.10.0

- **Zustand State Refactor**: Heavily cleaned up the global `useAppStore` by stripping out volatile routing and session data (`isSharedView`, `isDoneMode`, `currentPathData`).
- **Strict Component Segregation**: Shifted the stripped state down to local component state within `Planner.tsx` and `Preview.tsx`, and passed them via standard React props to child components (`Sidebar.tsx`, `MapContainer.tsx`, `TopNav.tsx`, `Toolbar.tsx`). This resolves global state leakage across routes and enables automatic garbage-collection when navigating.

## v1.9.0

- **E2E Testing Stabilization**: Fixed flaky E2E tests caused by React component unmounts interrupting the Web Worker execution.
- **Robust Route Parsing**: Adjusted TanStack Router Zod schemas (`z.coerce.string()`) to properly handle numbers from query params like distance to fix validation errors preventing the shared view from rendering.
- **URL Encoding Fix**: Added a safety net to strictly `decodeURIComponent` on route decoding, preventing issues with browsers or clipboards accidentally double-encoding the URI string.

## v1.8.0

- **Router Migration**: Refactored the single-page monolithic application into a multi-route architecture powered by `@tanstack/react-router`.
- **View Split**: Decoupled the creation workflow (`/`) from the route preview mode (`/preview`) to drastically reduce component complexity and heavy rendering logic when loading shared links.
- **Enhanced Type Safety**: Added Zod schema validation directly into the router for strict URL query parameter parsing and safety.

## v1.22.0

- **Automated CI/CD Pipeline**: Added GitHub Actions workflow (`production.yml`) to automatically deploy Supabase migrations, Edge Functions, and the Cloudflare API Proxy whenever code is merged into the `main` branch. This eliminates manual infrastructure deployment steps and ensures production always reflects the codebase.

## v1.21.0

- **Robust Background Sync**: Re-architected the Strava historical backfill using a serverless recursive background queuing pattern (`pgmq`). The Edge Function now downloads activities in chunks (max 2 pages per run) and automatically enqueues itself to fetch the next batch. This guarantees successful processing for users with 10,000+ activities without hitting the Supabase 60-second or `pg_net` 30-second timeouts.
- **Edge API Proxy**: Deployed a dedicated Cloudflare Worker (`rotas.cc/api/*`) that intercepts and proxies all backend traffic to the Supabase Edge Functions. This ensures the frontend strictly uses the main domain for API calls, completely hiding the internal Supabase project configuration and bypassing any CORS or permission constraints.

## v1.4.4

- **Accurate Shared Route Distance**: Fixed a regression where shared URLs displayed approximately double the real distance. The root cause was recalculating distance from node-to-node straight lines (losing intermediate street geometry). The original distance computed by the worker is now embedded in the shared URL (`?distance=...`) and used directly, with a fallback to point-to-point calculation for legacy links.

## v1.4.3

- **Shared Route Fixes**: Fixed a bug where URL parameters losing their `+` encoding (converted to spaces) caused LZString decompression to fail, resulting in corrupted path generation. Additionally, ensured that the mobile navigation button accurately displays "New Plan" instead of "Plan Route" when viewing shared routes.

## v1.4.2

- **Robust Legacy Link Support**: Added a precise Regex fallback `(/[?@\\{}_^~`]/`) in the routing decoder to safely handle uncompressed URL formats generated before v1.4.1. This prevents the LZ-String algorithm from attempting to decompress incompatible URI strings which previously led to massively corrupted Eulerian paths mapping (e.g., 43km mutating into 98km).
- **Cleaner Shared View**: Refined the "Shared Route" notification box by removing the redundant neighborhood title, and correctly hiding the top navigation's sport-selector when previewing external links to keep the interface purely focused on the map.

## v1.4.1

- **Deep URL Compression**: Implemented `lz-string` algorithm on top of the polyline encoder to aggressively compress shared route URLs, definitively solving the `HTTP 431 Request Header Fields Too Large` crash when users try to generate and share links for massive city-scale neighborhoods like _Sant Pere_. Old uncompressed URLs continue to be gracefully supported.

## v1.4.0

- **Magic Wand: Neighborhood Picker 🪄**: Added a new custom map tool that dynamically fetches OpenStreetMap administrative boundaries (`admin_level=9|10` or `place=neighbourhood`) within the current viewport.
- **GeoJSON Processing**: Integrated `osmtogeojson` to accurately convert raw OSM JSON relations into interactive MultiPolygons directly on the map.
- **Dynamic Contextual UI**: Selected neighborhoods now automatically populate the bottom sheet/sidebar with their actual names (e.g., "Eixample").
- **Smart Share Links**: Natively shares the route with personalized contextual text (e.g., "Ride through Gràcia") and embeds the neighborhood name into the URL (`?name=...`) for a fully immersive "Guest View" experience.
- **UI/UX Refinements**: Shortened the "Preview Route" action button to "Preview" to prevent text overflow in shared split-layouts, and ensured creation settings (like speed config) are 100% hidden on desktop when viewing external shared links.
- **Hover Tooltips**: Implemented sleek, dark-themed pill tooltips (`sticky: true`) that follow the user's cursor when hovering over neighborhoods, displaying the area's name.
- **Rounded Edit Handles**: Overrode Leaflet Draw's default square vertex handles with fully rounded circular nodes to match the modern styling of the application.
- **Done Mode & UI Reset**: After successfully generating a route, the interface elegantly enters a "Done" state: all draw and setup controls disappear to maximize map visibility, and the action button transforms into a "New Plan" button. Clicking "New Plan" instantly resets all states, clears the map, and brings back the creative tools.
- **Mathematical Solver Robustness**: Refactored the core Tarjan's Strongly Connected Components algorithm inside the Web Worker from a recursive approach to an iterative call-stack. This definitively prevents the notorious "Maximum call stack size exceeded" crash on massive neighborhoods.
- **Heuristic MCPP Fallback (OOM Prevention)**: Introduced a custom Greedy Shortest-Path Heuristic solver (using Dijkstra's) that automatically activates when graphs exceed 1.000 edges. This bypasses the LP Solver's dense matrix builder, entirely preventing the "Array buffer allocation failed" (Out of Memory) crashes when analyzing gigantic areas.
- **Sport Type Tag & URL State**: The selected sport type (Ride or Walk) is now encoded into the shared URL (`?mode=...`) and beautifully displayed as an uppercase colored badge right next to the neighborhood's name in the results title.
- **Mobile UI Polish**: Fixed an issue where the mobile sport selector dropdown remained visibly duplicated in the top navigation during Done/Preview mode.

## v1.3

- **Komoot-Inspired Premium Redesign**: Complete visual overhaul of the UI/UX focusing on responsiveness, aesthetics, and clarity.
  - **Floating Map Controls**: Moved native Leaflet zoom, GPS, and draw controls to isolated top corners, maximizing map real estate.
  - **Custom Semantic SVG Icons**: Replaced default Leaflet Draw sprites with custom inline SVGs. Adopted 'Nodes and Outlines' standard for Drawing and an 'Arrow Cursor' for Editing nodes.
  - **Mobile Bottom Sheet**: Transformed the classic desktop sidebar into a swipeable, elegant iOS/Android style Bottom Sheet for mobile users.
  - **Ultra-Compact Mobile Results**: Rebuilt the results panel on mobile to use an ultra-compact, two-column layout (`Distance` and `Est. time`) with dynamic styled units, hiding unnecessary setup controls (e.g. speed inputs) after generation.
  - **Refined Selectors**: Replaced bulky sport dropdown icons with sleek right-aligned carets. Mirrored the sport selector to the mobile top Navbar for immediate access.
  - **Bug Fix**: Fixed a critical issue where the mobile "Plan Route" button would fail to restore its original HTML/loading state after the Web Worker response.

## v1.2

- **Route Sharing via URL (#1)**: Users can now share optimized routes natively.
  - Implemented `@mapbox/polyline` to aggressively compress GPS paths into URL-safe strings.
  - Added a "Compartilhar" (Share) button leveraging the native `Web Share API` (with fallback to clipboard).
  - Designed an isolated "Guest View": loading a route via the `?route=` parameter automatically hides creation tools and displays only essential playback and export options.
  - Added unit tests for decoding/encoding paths to ensure complete geographic fidelity.

## v1.1

- **API Resilience (CORS bypass)**: Solved CORS errors from the public Overpass API by implementing an edge Cloudflare Worker proxy (`rotas-overpass-proxy.icaro-mh.workers.dev`). This ensures the app can reliably fetch OpenStreetMap data even if the upstream API throws errors that normally strip CORS headers.
- **Proxy Security Rules**: Configured the Cloudflare proxy to strictly block external requests, only allowing traffic originating from the production domain (`rotas-dusky.vercel.app`) and local development environments.
- **OSM Compliance**: Implemented dynamic `User-Agent` and `Accept` header injection within the proxy to bypass `406 Not Acceptable` firewall rejections from OpenStreetMap's anti-bot protections.
- **Worker Fallbacks**: Migrated the PWA's web worker architecture to route all heavy map data requests exclusively through the new edge proxy, with aggressive `AbortController` timeouts to prevent hanging requests.

## v1

- **Performance Optimization**: Solved the massive latency (hanging for +5 min) in the LP Solver step by refactoring the Mixed Chinese Postman Problem to drop integer constraints, leveraging total unimodularity. Execution of polygons with 4000+ edges dropped from 5+ minutes to < 1 second.
- **Testing Infrastructure**: Added `vitest` for running local automated tests without the browser.
- **Test Fixtures**: Implemented a way to dump the scene geometry (`polygon`, `mode`, `overpassData`) to a `.json` fixture to reproduce bugs in unit tests.
- **UX Improvements**: Exposes `downloadFixture()` on the window object to cleanly download debug scenes without cluttering the UI.
- **Bug Fix**: Addressed a typo where the distance metric for calculating final kilometers returned NaN by explicitly passing the `distance` property down to the Eulerian Graph edge attributes.
