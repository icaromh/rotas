# Agent Guide: Mobile iOS (`apps/mobile`)

Practical engineering guide distilled from building, debugging, and optimizing the Rotas native iOS app (`@rotas/mobile`). Read this before touching `apps/mobile/`, `packages/core/`, or native iOS build configuration.

---

## 1. Stack & Toolchain Versions

- **Monorepo:** `pnpm` workspace (`@rotas/core` shared by Web PWA and `@rotas/mobile`).
- **Framework:** Expo SDK 58 (`expo@~58.1.5`), React Native `0.88.2`, React `19.3.0`.
- **Map & Graphics:** `@maplibre/maplibre-react-native@11.5.2`, `@shopify/react-native-skia@2.14.0`, `react-native-reanimated@~4.7.1`.
- **iOS Native Features:** `expo-widgets@~58.0.35` + `@expo/ui` (Live Activities / Dynamic Island), `expo-location`, `expo-task-manager`, `expo-sqlite`, `expo-secure-store`, `expo-audio`, `expo-speech`.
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

## 3. MapLibre + Skia Fog of War Performance Rules

Files: `apps/mobile/src/map/RotasMap.tsx`, `apps/mobile/src/map/SkiaFogOverlay.tsx`, `apps/mobile/src/map/SkiaPreviewDot.tsx`, `apps/mobile/src/components/RoutePreviewPlayer.tsx`.

1. **iOS Metal Offscreen Textures MUST Call `makeNonTextureImage()`:**
   - `Skia.Surface.MakeOffscreen(w, h).makeImageSnapshot()` returns a GPU texture bound to the offscreen context. Drawing it inside `<Canvas>` via `<SkiaImage>` renders **completely transparent** on iOS Metal unless converted:
     ```ts
     surface.flush();
     const snapshot = surface.makeImageSnapshot();
     const portable = snapshot.makeNonTextureImage();
     if (portable && portable !== snapshot) snapshot.dispose();
     surface.dispose();
     return portable ?? snapshot;
     ```
2. **Never Run Procedural Shaders on Every Pan/Zoom Frame:**
   - Bake static `FractalNoise` + `ColorMatrix` cloud textures **once** per `(width, height)` at `0.5×` resolution into a cached `SkImage` (4× less VRAM, 4× faster bake, visually identical for low-frequency clouds). Dispose the previous `SkImage` in `useEffect` cleanup.
3. **Never Double-Render Layers in Both MapLibre and Skia:**
   - When `fogEnabled === true`, `SkiaFogOverlay` draws all interactive overlays **above** the clouds (`gapFill`, `drawnPolygon`, `completedRoute`, `activeRoute`, directional arrowheads, A/B pins, destination pin, and the rotated blue navigation chevron).
   - Gate all matching MapLibre `<GeoJSONSource>` layers on `!fogEnabled` so only one renderer draws them.
4. **Pre-Project Coordinates & Avoid Per-Frame Trig:**
   - Pre-project `activities`, `activeRoute`, `completedRoute`, `drawnPolygon`, and `completedBlocks` into normalized Mercator `Float64Array`s when their props change.
   - Build `activeRoutePath` and directional `arrowHeadPath` in a single pass.
5. **Isolate 60 fps Animations from Map & Fog:**
   - Never store 60 fps preview coordinates in `RotasMap` React state (causes full map + fog re-renders and ghost trails).
   - Drive `SkiaPreviewDot` imperatively via ref (`Animated.Value` `translateX`/`translateY` on a lightweight `24×24` `Animated.View` — no second full-screen Metal `<Canvas>`, zero React re-renders).
   - In `RoutePreviewPlayer`, use zero-allocation `interpolatePositionAtDistance` from `@rotas/core` inside `requestAnimationFrame` (not `slicePathAtDistance`, which clones two arrays every frame), and throttle React text/scrubber `setState` to ~15 fps (`66ms`).

---

## 4. Networking, Auth Persistence & Server-Side Planning

- **Canonical API Base URL:** Always use `https://www.rotas.cc` (with `www.`). **Never** use `https://rotas.cc` — it returns a `308` redirect to `www.`, and iOS `NSURLSession` strips the `Authorization` header across redirects, causing users to be logged out on every app restart.
- **Offline Persistence:**
  - Cache the authenticated `AuthUser` in `SecureStore` for instant startup without blocking on network.
  - Persist user preferences (default sport `walk`/`bike`, map/fog toggles) in SQLite `kv_prefs`.
- **Route Planning (`POST /api/plan`):**
  - Route planning runs server-side on the Cloudflare Worker (`https://www.rotas.cc/api/plan`) with a **20 km max path guard** to prevent Worker timeouts and avoid heavy on-device graph computation.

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
