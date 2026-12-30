# Rotas — Native iOS Feature Parity & Polish Execution Plan

> **Audience:** Autonomous coding agents & developers working on `apps/mobile/` (`@rotas/mobile`), `packages/core/` (`@rotas/core`), and `worker/`.
> **Baseline:** `v2.29.0` (Expo SDK 58, React Native `0.88.2`, `@maplibre/maplibre-react-native@11.5.2`, `@shopify/react-native-skia@2.14.0`, `expo-widgets@58.0.35`, Worker `POST /api/plan`).
> **Goal:** Bring the native iOS app to **100% feature parity** with the Web PWA (`src/`), fix session persistence & async feedback gaps, and make every screen feel crisp, fast, and native.

---

## 1. Web vs. Native Feature Parity Audit

| Feature Area                     | Web PWA (`src/`)                                                                                                                                | Native iOS (`apps/mobile/`)                                                                                                                                                                                              | Gap / Priority |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------- |
| **Auth session persistence**     | Cookie session on `www.rotas.cc`                                                                                                                | Bearer token in Keychain, **but logs out on app restart** because `API_BASE` is `https://rotas.cc` which `308`-redirects to `https://www.rotas.cc` and iOS `NSURLSession` strips `Authorization` on cross-host redirects | **P0 Bug**     |
| **Register API call**            | `registerUser(name, email, password)`                                                                                                           | `settings.tsx` calls `registerWithEmail(email, password, name)` (wrong arg order)                                                                                                                                        | **P0 Bug**     |
| **Settings persistence**         | `localStorage` across reloads                                                                                                                   | Zustand memory only — resets on app restart                                                                                                                                                                              | **P0 Bug**     |
| **Async loading feedback**       | Spinners / disabled buttons / `Loader.tsx` overlay                                                                                              | Missing spinners/feedback on Locate, Logout, Analytics Refresh, GPX Export, Record Start/Stop, Discard                                                                                                                   | **P0 UX**      |
| **Route direction markers**      | Directional chevrons along route + green Start & checkered End pins (`MapContainer.tsx`)                                                        | Plain blue line only — no arrows, no start/end markers                                                                                                                                                                   | **P1 Feature** |
| **Route Preview & Scrubber**     | `RouteTimeline.tsx` (Play/Pause, `1x–10x` speed, timeline slider, animated marker, follow camera)                                               | **Missing**                                                                                                                                                                                                              | **P1 Feature** |
| **Planner Route Tuning**         | Inline "Tune route" accordion (`Sidebar.tsx`, `GapFillBar.tsx`, `NavigateBar.tsx`: avoid completed, close loop, buffer, safety, novelty slider) | Preferences buried in Settings only; no inline tuning or novelty slider on Planner                                                                                                                                       | **P1 Feature** |
| **Route Sharing & Deep Links**   | `encodeRouteShare` / `Preview.tsx` (`/preview?r=...`)                                                                                           | **Missing**                                                                                                                                                                                                              | **P1 Feature** |
| **Layers & Map Themes Menu**     | `ActivityOverlayMenu.tsx` + `mapThemes.ts` (Classic / Minimal / Dark, toggle raw GPS tracks, track color/opacity, Fog toggle)                   | Only Fog pill exists; raw GPS tracks overlay & map themes missing                                                                                                                                                        | **P1 Feature** |
| **Completed Block Fog Clearing** | `blockCompletion.ts` clears enclosed city blocks inside Fog of War                                                                              | `SkiaFogOverlay` accepts `completedBlocks` prop, but nothing computes/passes them                                                                                                                                        | **P2 Feature** |
| **Live Navigation Visuals**      | Rotated blue navigation arrow (`media_1798306381638`), completed vs. remaining route split                                                      | Static blue dot; whole route stays one color                                                                                                                                                                             | **P2 Feature** |
| **Analytics Interactive Map**    | Floating `%` city badges tappable on map, discover cities from activities, sport filter, sort order                                             | List-only selection; no map `%` badges, no local city discovery, no filter/sort                                                                                                                                          | **P2 Feature** |
| **About & Diagnostics**          | `AboutModal.tsx` (version, OSM attribution, links)                                                                                              | **Missing**                                                                                                                                                                                                              | **P3 Polish**  |

---

## 2. Execution Phases & Success Criteria

Execute phases **strictly in order** (`Phase 0` → `Phase 6`). Do not advance until every success criterion for the current phase is verified.

---

### Phase 0 (P0): Fix Persistent Auth Session, Register Bug & Settings Persistence

#### Root Causes Verified

1. `https://rotas.cc/*` returns `HTTP 308` → `https://www.rotas.cc/*`. iOS `NSURLSession` strips the `Authorization: Bearer` header when following a cross-host redirect, causing `GET /api/auth/me` to return `{ user: null }` on every cold start.
2. `RootLayout` does not cache `AuthUser` locally for offline-first boot.
3. `settings.tsx` invokes `registerWithEmail(email, password, name)` while `client.ts` expects `(name, email, password)`.
4. `useMobileStore.ts` stores preferences (`sportMode`, `fogMode`, `voiceGuidance`, `bufferMeters`, `safetyPreference`, `avoidCompleted`, `closeLoop`, `stravaColor`, `stravaOpacity`, `mapTheme`, `language`) only in memory.

#### Steps

1. **Canonical API Host**:
   - Create `apps/mobile/src/api/config.ts` exporting `API_BASE = (process.env.EXPO_PUBLIC_API_BASE_URL || 'https://www.rotas.cc').replace(/\/$/, '')`.
   - Replace hardcoded `API_BASE` in `apps/mobile/src/api/client.ts`, `apps/mobile/src/routing/mobilePlanner.ts`, and `apps/mobile/app/(tabs)/analytics.tsx` with this shared constant.
2. **Offline-First Auth Persistence (`apps/mobile/src/api/client.ts`, `apps/mobile/app/_layout.tsx`)**:
   - Store `rotas_cached_user` (JSON) alongside `rotas_bearer_token` in `expo-secure-store`.
   - On app startup in `_layout.tsx`:
     1. Immediately hydrate `user` from `getCachedUser()` so the UI shows the logged-in user on frame 1 (even offline).
     2. Call `fetchCurrentUser()`:
        - If `200` with `{ user }`, update cached user.
        - Only clear token + cached user if the server explicitly returns `401` or `{ user: null }` with HTTP `200` (never log the user out on network/offline errors!).
3. **Fix Registration Arg Order (`apps/mobile/app/(tabs)/settings.tsx`)**:
   - Call `registerWithEmail(name.trim(), email.trim(), password)`.
4. **SQLite Preferences Table (`apps/mobile/src/storage/db.ts`, `apps/mobile/src/store/useMobileStore.ts`)**:
   - Add a `kv_prefs (key TEXT PRIMARY KEY, value TEXT)` table in `db.ts` with `loadAllPrefs()` and `savePref(key, value)`.
   - Hydrate all preferences in `RootLayout` on boot and persist every setter in `useMobileStore.ts` (plus `i18n` language selection).

#### Phase 0 Success Criteria

- [ ] `curl -sSI https://www.rotas.cc/api/health` returns `HTTP/2 200` (no redirect).
- [ ] Sign in on iOS Simulator / physical iPhone → force-quit the app → reopen → user remains signed in with zero re-login prompt (both online and in Airplane Mode).
- [ ] Change Sport (`Bike`), Buffer (`40 m`), Language (`Português`), Fog (`Off`) → force-quit → reopen → all preferences persist.
- [ ] Creating a new account sends `{ name, email, password }` in the right fields.
- [ ] `pnpm --filter @rotas/mobile exec tsc --noEmit` exits `0`.

---

### Phase 1 (P0): Unified Async Action Feedback & Error Handling

#### Steps

1. **Create Reusable Feedback Components (`apps/mobile/src/components/`)**:
   - `AsyncButton.tsx`: Drop-in `Pressable` with `loading?: boolean`, `loadingLabel?: string`, automatic `disabled={loading}`, inline `<ActivityIndicator />`, subtle pressed opacity (`0.82`), and optional `Haptics.selectionAsync()`.
   - `ToastBanner.tsx`: Lightweight top/bottom floating toast driven by `useMobileStore` (`toast: { message: string; tone: 'info' | 'success' | 'error' } | null`, `showToast(msg, tone)`) with auto-dismiss after 3s.
   - `PlanningOverlay.tsx`: Frosted pill/modal shown during `/api/plan` calls with spinner, localized stage text (`Fetching streets & optimizing route...`), and a **Cancel** button wired to `AbortController`.
2. **Wire Every Async Action Across All 4 Tabs**:
   - **Planner (`index.tsx`)**: Locate Me (spinner inside the locate button while acquiring GPS), Plan Route (`PlanningOverlay` with Cancel), Export GPX (spinner + toast), Share Route (spinner).
   - **Live (`live.tsx`)**: Locate Me (spinner), Start Record (spinner while requesting GPS permissions & starting task), Save Activity (spinner + `"Saving & syncing..."` + toast), Export GPX (spinner), Discard (confirmation Alert + spinner).
   - **Analytics (`analytics.tsx`)**: Refresh (spinner + toast on completion/error), City tap (floating loading pill with spinner + error toast if network fails).
   - **Settings (`settings.tsx`)**: Sign In / Register (already has spinner, ensure toast on success), Sync Cloud (spinner + `"Synced X activities"` toast), Sign Out (spinner + confirmation), Import Activities (spinner + progress count + toast), Clear All (spinner + toast).

#### Phase 1 Success Criteria

- [ ] Zero silent async buttons remain: tapping any network, GPS, SQLite, or file action shows immediate visual feedback within 100 ms.
- [ ] Every async error surfaces a clear human-readable message (toast or alert) and resets loading state in `finally`.
- [ ] Tapping **Cancel** during route planning aborts the in-flight `fetch` cleanly without showing an error alert.
- [ ] `pnpm --filter @rotas/mobile exec tsc --noEmit` exits `0`.

---

### Phase 2 (P1): Route Direction Markers, Start/End Flags & Animated Route Preview

#### Steps

1. **Route Direction Chevrons + Start/End Markers (`apps/mobile/src/map/RotasMap.tsx`)**:
   - Add a `routeArrows` GeoJSON `FeatureCollection` of `Point` features sampled every ~65–90 meters along `activeRoute` with a `bearing` property (using `computeBearing` from `@rotas/core`), OR use MapLibre's `<Images>` + `<Layer type="symbol" layout={{ 'symbol-placement': 'line', 'symbol-spacing': 75, 'icon-image': 'route-arrow', 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true }} />`.
   - Render distinct **Start** (`#16a34a` green circle with white border + play/S label) and **Finish** (`#111827` / `#ef4444` checkered or flag pin) markers at `activeRoute[0]` and `activeRoute[activeRoute.length - 1]`.
   - Ensure arrows and Start/End markers remain clearly visible even when Fog of War is enabled (either render above clouds in `SkiaFogOverlay` or punch a subtle clear corridor along `activeRoute`).
2. **Animated Route Preview & Timeline Scrubber (`apps/mobile/src/components/RoutePreviewPlayer.tsx`)**:
   - Reuse `buildRouteTimeline`, `sampleTimelineAtDistance`, and `formatTimelineDuration` from `@rotas/core` (`packages/core/src/routeTimeline.ts`).
   - Build a sleek bottom dock player for Preview Mode:
     - **Play / Pause** button (animates via `requestAnimationFrame` along the route timeline).
     - **Speed cycle button**: `1x` → `2x` → `5x` → `10x`.
     - **Interactive Scrubber** (drag/tap progress bar showing `currentKm / totalKm` and `elapsed / estTotal`).
     - **Follow Camera** toggle (smoothly tracks the animated preview marker as it moves).
     - **Close Preview** button returning to the Planner result card.
   - Render the animated **Preview Cursor** (glowing green/blue dot + heading chevron) on `RotasMap`.
   - Add a **Preview** button to the Planner route result card in `apps/mobile/app/(tabs)/index.tsx` (matching Web `Sidebar.tsx`).

#### Phase 2 Success Criteria

- [ ] Any generated route on Planner or Live displays directional arrows along the path plus distinct Start and End markers.
- [ ] Tapping **Preview** on a planned route opens the timeline scrubber; tapping **Play** smoothly animates the marker along the route at `1x / 2x / 5x / 10x` speed.
- [ ] Dragging the scrubber immediately moves the preview marker and updates distance/time readouts.
- [ ] `pnpm --filter @rotas/mobile exec tsc --noEmit` exits `0`.

---

### Phase 3 (P1): Inline Route Tuning, Route Sharing, Map Themes & Activity Overlay

#### Steps

1. **Inline Route Tuning Accordion on Planner (`apps/mobile/app/(tabs)/index.tsx`)**:
   - Add a collapsible **"Tune route"** section inside the Planner route preview card (and mode dock):
     - `Avoid completed streets` (`Switch`)
     - `Return to start (Loop)` (`Switch`)
     - `Route buffer` (`0–100 m` stepper)
     - `Cycling safety` (`Any / Balanced / Strict` when `sportMode === 'bike'`)
     - `Novelty detour strength` (`Low / Medium / High` → `penaltyMultiplier: 2 | 5 | 10` when `mode === 'navigate'`)
   - Changing tuning options marks the route dirty or offers a 1-tap **"Re-plan with changes"** button.
2. **Route Sharing & Deep Link Preview (`apps/mobile/app/preview.tsx`, `apps/mobile/app/(tabs)/index.tsx`)**:
   - Add a **Share** button next to **GPX** on the Planner result card: encodes the route with `encodeRouteShare` from `@rotas/core`, builds `https://www.rotas.cc/preview?r=<encoded>` (and `rotas://preview?r=<encoded>`), and opens React Native's `Share.share()`.
   - Add `apps/mobile/app/preview.tsx` route so opening `rotas://preview?r=...` decodes the shared route, renders it on `RotasMap` with direction arrows & Preview playback, and offers **Navigate Live** and **Export GPX**.
3. **Layers & Map Themes Menu (`packages/core/src/mapStyle.ts`, `apps/mobile/src/components/LayersSheet.tsx`)**:
   - Port `MAP_THEMES` (`classic`, `minimal`, `dark`) from `src/utils/mapThemes.ts` into `@rotas/core`.
   - Add a floating **Layers** button next to the **Fog of War** pill on Planner & Live opening a clean modal/sheet with:
     - **Map Theme**: Classic / Minimal / Dark
     - **Fog of War** toggle
     - **Activity Tracks Overlay** toggle (renders all saved `activities` as polylines on `RotasMap` using `stravaColor` and `stravaOpacity` when Fog of War is off or when toggled on)
     - **Clear Completed City Blocks** toggle (wires `computeCompletedBlocks` from `@rotas/core` into `SkiaFogOverlay` `completedBlocks`).

#### Phase 3 Success Criteria

- [ ] Users can tune route options directly on the Planner screen without leaving to Settings, and re-plan immediately.
- [ ] Tapping **Share** opens the iOS Share Sheet with a valid `rotas.cc/preview?r=...` URL; opening `rotas://preview?r=...` renders the shared route in-app.
- [ ] Switching map themes (`Classic` / `Minimal` / `Dark`) and toggling raw Activity Tracks updates `RotasMap` immediately and persists across app restarts.
- [ ] `pnpm --filter @rotas/core exec tsc --noEmit && pnpm --filter @rotas/mobile exec tsc --noEmit` exits `0`.

---

### Phase 4 (P2): Live Mode Navigation Polish

#### Steps

1. **Heading-Rotated Blue Navigation Arrow (`apps/mobile/src/map/RotasMap.tsx`, `apps/mobile/src/map/SkiaFogOverlay.tsx`)**:
   - When `isLiveRecording && activeRoute.length >= 2`, render a crisp **white-bordered blue directional chevron arrow** rotated by `livePosition.heading` (matching the native GPS navigation cursor) instead of a plain circle.
2. **Completed vs. Remaining Route Split (`apps/mobile/app/(tabs)/live.tsx`, `apps/mobile/src/map/RotasMap.tsx`)**:
   - Pass `completedRouteSlice` (`activeRoute.slice(0, snappedIdx + 1)`) and `remainingRouteSlice` (`activeRoute.slice(snappedIdx)`) to `RotasMap`.
   - Render completed portion in subtle muted green/slate (`#86efac`, opacity `0.65`) and remaining portion in vivid emerald/blue (`#16a34a`) with direction arrows so progress is unmistakable at a glance.
3. **Localized Turn-by-Turn Voice & Live Activity Polish**:
   - Ensure `speakTurnCueNative` uses the active `i18n.language` (`en-US`, `pt-BR`, `es-ES`) and localizes turn phrases cleanly.
   - Ensure `LiveActivity` updates pause/resume state immediately (bypassing the 1.8s throttle on state transitions).

#### Phase 4 Success Criteria

- [ ] During Live Navigation on a planned route, the user cursor renders as a heading-rotated blue chevron arrow positioned in the lower third of the pitched 45° map.
- [ ] As the user progresses along the route, the passed segment visually fades while the upcoming route remains bright with direction arrows.
- [ ] Voice cues speak in the selected app language (`en-US` / `pt-BR` / `es-ES`).

---

### Phase 5 (P2): Analytics Full Parity (Map Badges, Local Discovery, Filter & Sort)

#### Steps

1. **Interactive `%` City Badges on the Map (`apps/mobile/src/map/RotasMap.tsx`, `apps/mobile/app/(tabs)/analytics.tsx`)**:
   - Render tappable MapLibre `<Marker>` / `<ViewAnnotation>` pill badges at each city's centroid showing `Barcelona · 10.2%` colored by completion tier.
   - Tapping a badge or city polygon directly on the map triggers `handleSelectCity(city)` to focus and load remaining streets on demand.
2. **Discover Cities from Local Activities (`apps/mobile/app/(tabs)/analytics.tsx`)**:
   - Port the city-discovery flow from `src/pages/Analytics.tsx`: when the user taps **Refresh** (or has local activities without cloud coverage rows), cluster activity bounding boxes, query `${API_BASE}/api/neighborhoods` (filtering to true `admin_level=8` cities — excluding parent counties like _Barcelonès_), compute coverage via `@rotas/core`'s `divisionCoverage.ts`, cache in SQLite, and sync summary rows to `/api/coverage` if signed in.
3. **Sport Filter & Sort Controls**:
   - Add compact filter chips (`All` / `Walk` / `Bike`) and sort toggle (`% Complete` / `Distance` / `A–Z`) inside the Analytics bottom sheet header.

#### Phase 5 Success Criteria

- [ ] Analytics map shows city boundary overlays, emerald completed streets, and tappable `%` pill badges directly on the map.
- [ ] Tapping a city badge on the map OR a card in the sheet focuses that city and displays its remaining streets with a loading indicator.
- [ ] Users with local/imported activities can discover cities and compute `%` coverage even before visiting the web app.
- [ ] Parent county/comarca polygons (e.g., _Barcelonès_) are never shown alongside municipalities.

---

### Phase 6 (P3): About Section, Localization Audit & Final Verification

#### Steps

1. **About Section in Settings (`apps/mobile/app/(tabs)/settings.tsx`)**:
   - Add an **About Rotas** card showing app version (`expo-constants`), OpenStreetMap & OpenFreeMap attribution, and a link to `https://www.rotas.cc`.
2. **Full i18n Audit**:
   - Replace every remaining English-only string in `apps/mobile/` (e.g. `"Tap anywhere on the map..."`, `"Signing in..."`, `"Sync cloud"`, `"Loading..."`, `"Map & Navigation"`) with `t(...)` keys registered across all 3 dictionaries in both `src/i18n/locales/` and `packages/core/src/locales/` (`en-US.json`, `pt-BR.json`, `es-ES.json`) in **Sentence case**.
3. **Update `CHANGELOG.md`** under `## [Unreleased]` with all new parity features and bug fixes.
4. **End-to-End Verification Gate**:
   - `pnpm --filter @rotas/core exec tsc --noEmit` → exit `0`
   - `pnpm --filter @rotas/mobile exec tsc --noEmit` → exit `0`
   - `pnpm run build` → exit `0`
   - `pnpm run test:run` → all unit & component tests pass (`0` failures)
   - Build & visually verify all 4 tabs + Preview + Live Activity in the iOS Simulator and install a standalone Release build on a physical iPhone.

---

## 3. Rules & Guardrails for Executing Agents

1. **Zero hardcoded user-facing strings**: Every new label, toast, or alert must be localized in `en-US.json`, `pt-BR.json`, and `es-ES.json` using **Sentence case**.
2. **Never break the Web PWA or Worker**: Always run `pnpm run build && pnpm run test:run` after touching `packages/core/`, `src/`, or `worker/`.
3. **Never patch `ios/Pods/` manually**: Keep all native config declarative in `app.config.ts` and Expo config plugins so `npx expo prebuild --platform ios --clean` always succeeds with 0 errors.
4. **Keep `SkiaFogOverlay` fast**: Never introduce per-frame React state updates in `RotasMap` or string allocations inside per-point render loops; keep viewport updates routed through `fogRef.current.updateViewState(...)`.
5. **Respect the 20 km max path guard**: Keep `MAX_PLAN_DISTANCE_KM = 20` enforced in both `worker/planner.ts` and `apps/mobile/src/routing/mobilePlanner.ts`.
