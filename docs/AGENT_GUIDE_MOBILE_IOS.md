# Agent Guide: Mobile iOS (`apps/mobile`)

Practical engineering guide distilled from building, debugging, and optimizing the Rotas native iOS app (`@rotas/mobile`). Read this before touching `apps/mobile/`, `packages/core/`, or native iOS build configuration.

---

## 1. Stack & Toolchain Versions

- **Monorepo:** `pnpm` workspace (`@rotas/core` shared by Web PWA and `@rotas/mobile`).
- **Framework:** Expo SDK 58 (`expo@~58.1.5`), React Native `0.88.2`, React `19.3.0`.
- **Map & Graphics:** `@maplibre/maplibre-react-native@11.5.2`, `@shopify/react-native-skia@2.14.0`, `react-native-reanimated@~4.7.1`.
- **iOS Native Features:** `expo-widgets@~58.0.35` + `@expo/ui` (Live Activities / Dynamic Island), `expo-glass-effect` (`GlassView` / `GlassContainer`), `expo-router/native-tabs` (`NativeTabs`), `expo-location`, `expo-task-manager`, `expo-sqlite`, `expo-secure-store`, `expo-audio`, `expo-speech`.
- **Xcode:** Xcode 27.1+ (iOS 27 SDK). **Do not downgrade** to Expo SDK 53 on Xcode 27+ — older React Native / `fmt` headers break under C++20 `consteval` without manual Pod patches.

---

## 2. pnpm Strict-Mode Rules for iOS Release Builds

Xcode's `Bundle React Native code and images` and `EXConstants` script phases run Node outside `apps/mobile`'s hoisted resolution. Under `pnpm` strict `node_modules`:

1. **Expo Config Plugins (`apps/mobile/plugins/*.js`):**
   - Always import via `require('expo/config-plugins')`, **never** `require('@expo/config-plugins')` (which is a transitive dep hidden in `.pnpm/`).
2. **Babel Config (`apps/mobile/babel.config.js`):**
   - Always resolve presets/plugins explicitly to absolute paths:
     ```js
     const path = require('path');
     const expoDir = path.dirname(require.resolve('expo/package.json'));

     module.exports = function (api) {
       api.cache(true);
       return {
         presets: [require.resolve('babel-preset-expo', { paths: [expoDir] })],
         plugins: [require.resolve('react-native-reanimated/plugin')],
       };
     };
     ```

---

## 3. Native 120 Hz Fog of War Tile Engine (`RotasFogTiles`) & MapLibre Rules

Files: `apps/mobile/modules/rotas-fog-tiles/ios/RotasFogTilesModule.swift`, `apps/mobile/src/map/RotasMap.tsx`, `apps/mobile/src/map/SkiaPreviewDot.tsx`, `apps/mobile/src/components/RoutePreviewPlayer.tsx`.

1. **Native Local Tile Server (`RotasFogTiles`) > Separate Skia Overlay:**
   - On iOS, Fog of War renders **inside MapLibre's own 120 Hz Metal render pass** via `<RasterSource id="fog-tiles" maxzoom={16}>` + `<Layer id="fog-tiles-layer" type="raster" beforeId="water-name" />`, served from a local Swift `NWListener` on `127.0.0.1`. `SkiaFogOverlay` is kept only as a non-iOS fallback.
   - **NEVER use `CGContext.strokePath()` on combined overlapping tracks:** CoreGraphics computes $O(N^2)$ analytical self-intersections (took 8,442 ms on a single Barcelona tile). Instead, deduplicate segments into 2 px bins and use the pure-Swift $O(\text{pixels})$ soft-feathered capsule rasterizer into a `256×256` mask + stored-block PNG encoder (~2.4 ms avg, 5.5 ms max!).
   - **NEVER call `connection.cancel()` after `NWConnection.send()`:** That sends a TCP RST before `NSURLSession` drains the loopback buffer and drops tiles (causing blank squares). Always send with `contentContext: .finalMessage, isComplete: true` for a graceful TCP FIN.
   - **Persistent on-disk tile cache:** Tiles are cached in `Caches/rotas-fog-tiles-v3/<fingerprint>/` keyed by an FNV-1a fingerprint of activities; identical reloads return the same URL template with zero flash.
   - **Singleton engine guard (CRITICAL):** `RotasFogTilesModule` is a single shared native engine across all tabs. **Never** call `setFogActivities` or `setFogLiveState` from a `<RotasMap>` instance where `!fogEnabled || isAnalyticsMode` — otherwise mounting the Analytics tab (which passes `activities = []`) wipes all historical activities from the native engine and makes Live recording replace instead of merge cleared fog!
   - **Unique Fabric `RasterSource` IDs:** When `fogTileUrl` updates (e.g., during live recording), increment a monotonic `fogGen` counter and use `key={\`fog-tiles-${fogGen}\`} id={\`fog-tiles-${fogGen}\`}`and`Layer id={\`fog-tiles-layer-${fogGen}\`}` so MapLibre Fabric never collides on reusing the same source ID during unmount/remount.
2. **Deterministic MapLibre Layer Z-Order & Fabric Safety:**
   - Place both `activity-tracks-line` and `fog-tiles-layer` with `beforeId="water-name"`.
   - Keep all interactive `<GeoJSONSource>` layers (`gapfill-rings`, `drawn-area`, `completed-route`, `active-route*`, `nav-dest`, `user-pos`) permanently mounted (using empty FeatureCollections when idle) in fixed bottom-to-top order with `user-pos` strictly last, so async data loads never push the user dot underneath activity tracks or fog.
   - **Never dynamically unmount/remount `<Layer>` children** inside an existing `<GeoJSONSource>` on Fabric (e.g., swapping circle vs. heading arrow when starting Live navigation causes MapLibre to freeze). Keep both layers mounted and toggle `layout={{ visibility: ... }}` instead.
   - **Symmetric `fitBounds` padding:** Always pass symmetric camera padding (`{ top: 44, right: 44, bottom: 44, left: 44 }`) and extend the southern latitude bound to leave room for the bottom dock — asymmetric camera padding shifts MapLibre's reported center away from screen center and misaligns `SkiaPreviewDot`.
3. **Skia Metal Offscreen Textures (if using Skia fallback):**
   - `Skia.Surface.MakeOffscreen(w, h).makeImageSnapshot()` returns a GPU texture bound to the offscreen context; always call `snapshot.makeNonTextureImage()` before disposing the surface or `<SkiaImage>` renders transparent on iOS Metal.
4. **Isolate 60 fps Preview Animations:**
   - Drive `SkiaPreviewDot` imperatively via ref (`Animated.Value` `translateX`/`translateY` on a lightweight `24×24` `Animated.View` — no second full-screen Metal `<Canvas>`, zero React re-renders).
   - In `RoutePreviewPlayer`, use zero-allocation `interpolatePositionAtDistance` from `@rotas/core` inside `requestAnimationFrame` and throttle React text/scrubber `setState` to ~15 fps (`66ms`).
5. **Persist Last GPS Center:**
   - Persist `lastLat`/`lastLng` in SQLite `kv_prefs` (`useMobileStore.lastKnownCenter`) and initialize `RotasMap` directly there so the map doesn't jump and double-fetch tiles on startup.

---

## 4. Networking, Auth Persistence & Server-Side Planning

- **Canonical API Base URL:** Always use `https://www.rotas.cc` (with `www.`). **Never** use `https://rotas.cc` — it returns a `308` redirect to `www.`, and iOS `NSURLSession` strips the `Authorization` header across redirects, causing users to be logged out on every app restart.
- **Offline Persistence:**
  - Cache the authenticated `AuthUser` in `SecureStore` for instant startup without blocking on network.
  - Persist user preferences (default sport `walk`/`bike`, map/fog toggles) in SQLite `kv_prefs`.
- **Route Planning (`POST /api/plan`) & Overture Maps:**
  - Route planning runs server-side on the Cloudflare Worker (`https://www.rotas.cc/api/plan`) with a **20 km max path guard**, using **Overture Maps PMTiles** (`worker/overture.ts`) as the primary street-graph provider (~200 ms, clean street centerlines without sidewalk duplication) and Overpass as fallback only.
  - After deploying Worker changes, always run `pnpm run test:contract` (`tests/backend.contract.test.ts`) to verify live `/api/health`, `/api/roads`, `/api/neighborhoods`, `/api/plan`, and `/api/live-track` contracts.
- **Public Shareable Links Security (`worker/liveTrack.ts`):**
  - Live tracking links must use **256-bit CSPRNG capability tokens** (`crypto.getRandomValues(new Uint8Array(32))` → 43-char base64url), store only `SHA-256(token)` at rest in D1, enforce a hard TTL (12 hours), wipe coordinates immediately on Stop/Discard, and return `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, and `X-Robots-Tag: noindex, nofollow, noarchive`.

---

## 5. Building & Installing on Physical iPhone

- **Device:** `IcoPhone` (`00008120-001E31A811E0201E`)
- **Bundle ID:** `com.icaromh.rotas`
- **Apple Development Team:** `HZ65DRWJ53`
- **Release Build + Install + Launch:**
  ```bash
  cd apps/mobile/ios && \
  xcodebuild -workspace Rotas.xcworkspace -scheme Rotas -configuration Release \
    -destination 'id=00008120-001E31A811E0201E' \
    -derivedDataPath /Users/icaromh/dev/rotas/apps/mobile/ios/build-device \
    DEVELOPMENT_TEAM=HZ65DRWJ53 -allowProvisioningUpdates build && \
  xcrun devicectl device install app --device 00008120-001E31A811E0201E \
    /Users/icaromh/dev/rotas/apps/mobile/ios/build-device/Build/Products/Release-iphoneos/Rotas.app && \
  xcrun devicectl device process launch --device 00008120-001E31A811E0201E com.icaromh.rotas
  ```
- If `devicectl` fails because the device is locked, ask the user to unlock the iPhone and re-run only the `install` + `launch` commands.
- **Fast JS-Only Release Push from Any Worktree (~15 s, no `prebuild`/`pod install`/`xcodebuild`):**
  When only JS/TS/TSX/assets changed (no edits to `app.config.ts`, `apps/mobile/package.json`, `apps/mobile/modules/`, or `apps/mobile/plugins/`), run:
  ```bash
  pnpm run mobile:ios:push-js
  ```
  `scripts/ios-push-js.sh` APFS-clones `main`'s prebuilt `Release-iphoneos/Rotas.app`, re-bundles JS/assets + Hermes bytecode (`hermesc`), re-signs the top-level `.app` (preserving `ExpoWidgetsTarget.appex` and `Frameworks/` signatures), and installs/launches on `IcoPhone`. It aborts if native-defining files differ from `main` (pass `--force` to override, or `--no-install` to dry-run).
- **Cross-Worktree Native Build Cache (`ccache`):**
  `apps/mobile/plugins/withCcache.js` (registered in `apps/mobile/app.config.ts`) automatically sets `"apple.ccacheEnabled": "true"` in `Podfile.properties.json` during `expo prebuild`, paired with `~/Library/Preferences/ccache/ccache.conf` (`base_dir = /Users/icaromh`, `hash_dir = false`). After a single `pod install` + Release build warms the cache on `main`, new worktrees get near-100% cache hits on C/C++/ObjC++ pods (`@shopify/react-native-skia`, `react-native-reanimated`, etc.).

---

## 6. iOS Simulator Debug Builds & Capturing Screenshots

Only run Simulator builds/screenshots when the user explicitly requests it (see the **No Unsolicited Mobile Builds** rule in `.agents/AGENTS.md`).

1. **Check the booted simulator UDID & start Metro:**
   ```bash
   xcrun simctl list devices booted
   cd apps/mobile && npx expo start --dev-client --port 8081
   ```
2. **Build & install the Debug Simulator app via `xcodebuild` (do NOT use `npx expo run:ios`):**
   - `npx expo run:ios` fails on machines with Zepp OS Simulator installed (`com.zeppos.simulator`). Build directly with `xcodebuild` using the booted simulator UDID and a dedicated `-derivedDataPath` (`build-sim`, which caches subsequent builds):
   ```bash
   cd apps/mobile/ios && \
   xcodebuild -workspace Rotas.xcworkspace -scheme Rotas -configuration Debug \
     -destination 'id=<BOOTED_SIM_UDID>' \
     -derivedDataPath /Users/icaromh/dev/rotas/apps/mobile/ios/build-sim build && \
   xcrun simctl install booted /Users/icaromh/dev/rotas/apps/mobile/ios/build-sim/Build/Products/Debug-iphonesimulator/Rotas.app
   ```
   _(Skip `xcodebuild` if the Debug build is already installed and only JS/TSX changed — Metro Fast Refresh picks up JS edits automatically.)_
3. **Avoid `xcrun simctl openurl` for navigation:**
   - `simctl openurl` triggers an interactive iOS `"Open in Rotas?"` system alert that blocks the screen.
   - To jump directly to a specific tab or modal for a screenshot without GUI clicking:
     - Temporarily add a `useEffect` in `apps/mobile/app/(tabs)/live.tsx` calling `router.navigate('/analytics')` (since `NativeTabs` always starts on the first trigger).
     - For nested iOS `pageSheet` modals (e.g. `QuestsAndBadgesModal` → `xpGuideOpen`), wait **~600 ms** after the parent modal mounts before setting the child modal state to `true` (opening both simultaneously drops the second sheet on iOS).
     - For scrolled sections, call `scrollViewRef.current?.scrollTo({ y: ..., animated: false })` after ~1200 ms.
4. **Launch, capture, and immediately revert temporary navigation edits:**
   ```bash
   xcrun simctl terminate booted com.icaromh.rotas 2>/dev/null || true
   xcrun simctl launch booted com.icaromh.rotas
   sleep 8
   xcrun simctl io booted screenshot /tmp/sim_screenshot.png
   git checkout -- apps/mobile/app/\(tabs\)/live.tsx apps/mobile/app/\(tabs\)/analytics.tsx apps/mobile/src/components/QuestsAndBadgesModal.tsx
   ```
   - Stop the Metro background process when finished.
