# Rotas — Expo (React Native) Native iOS Migration Plan

> **Purpose:** Self-contained, agent-executable technical specification for migrating **Rotas** into a **pnpm monorepo** (`packages/core` + `apps/mobile`) with a native iOS (and Android-ready) **Expo / React Native** application while keeping the existing Web PWA & Cloudflare Workers production deployment 100% intact.

---

## 1. Repository & Architecture Overview

### Current Stack (Web + Backend)

- **Web App (root):** React 19, Vite 8, Tailwind CSS v4, TanStack Router, Zustand, MapLibre GL JS (WebGL2 custom Fog of War shader in `src/map/MapLibreFogLayer.ts`), i18next (`en-US`, `pt-BR`, `es-ES`), IndexedDB (`src/utils/activityStorage.ts`), Vitest (`tests/`).
- **Backend (`worker/`):** Cloudflare Workers + D1 SQLite (`migrations/`), Overture Maps PMTiles (`/api/roads`, `/api/neighborhoods`), Overpass proxy (`/api/overpass`), Auth (`/api/auth/*`), Activities (`/api/activities`), Coverage (`/api/coverage`).

### Target Monorepo Layout

Keep the existing root Web + Worker build intact so `.github/workflows/deploy.yml` continues working with zero disruption:

```text
rotas/
├── pnpm-workspace.yaml          # Add packages: ['packages/*', 'apps/*']
├── packages/
│   └── core/                    # @rotas/core — pure TypeScript shared by Web & Mobile
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── coverageMatcher.ts
│           ├── blockCompletion.ts
│           ├── divisionCoverage.ts
│           ├── liveNavigation.ts
│           ├── gpxExport.ts
│           ├── routeTimeline.ts
│           ├── activityParser.ts
│           ├── mapStyle.ts      # Shared OpenFreeMap Classic vector style JSON
│           └── locales/         # en-US.json, pt-BR.json, es-ES.json
├── apps/
│   └── mobile/                  # Expo SDK 52/53+ (React Native, New Architecture)
│       ├── app.config.ts
│       ├── eas.json
│       ├── package.json
│       ├── app/                 # Expo Router file-based navigation
│       │   ├── (tabs)/
│       │   │   ├── _layout.tsx  # Native 4-tab bar (Planner, Live, Analytics, Settings)
│       │   │   ├── index.tsx    # Planner
│       │   │   ├── live.tsx     # Live GPS Recording & Turn-by-Turn
│       │   │   ├── analytics.tsx# Offline-first City Progress
│       │   │   └── settings.tsx # Auth, Preferences, GPX/ZIP Import, Language
│       │   └── _layout.tsx
│       └── src/
│           ├── api/             # Bearer-token API client pointing to Worker URL
│           ├── storage/         # expo-sqlite (activities, active_session, city_analytics)
│           ├── map/             # MapLibre RN + Skia Fog of War overlay
│           ├── location/        # expo-location + expo-task-manager background GPS
│           └── native/          # ActivityKit Live Activity bridge + AVSpeech audio
├── src/                         # Existing Web frontend (imports from @rotas/core)
├── worker/                      # Existing Cloudflare Worker (adds Bearer auth + CORS)
└── docs/
    └── EXPO_MOBILE_MIGRATION_PLAN.md
```

### Global Workspace Rules (All Agents Must Follow)

1. **Never break the existing Web app or CI/CD:** `pnpm run build` and `pnpm run test:run` at the repo root must pass after every phase.
2. **Localization (`i18n`):** Never hardcode user-visible strings; all copy must exist in `en-US`, `pt-BR`, and `es-ES` using **Sentence case** (only first letter capitalized, plus proper nouns/acronyms like `Rotas`, `Strava`, `GPX`, `GPS`).
3. **Offline-First:** Live GPS recording, saved activities, and Analytics city boundaries/streets must work 100% offline using local SQLite (`expo-sqlite`) and sync automatically when online.

---

## 2. Phased Execution Plan & Acceptance Criteria

---

### Phase 0 — Backend Native Auth, CORS & Shared `@rotas/core` Package

**Owner:** Backend & Core Agent  
**Dependencies:** None (must complete before Phase 2+)

#### Steps

1. **Add Bearer Token Authentication in `worker/auth.ts`:**
   - Update `getAuthenticatedUser(request, db)` to check `Authorization: Bearer <token>` first, falling back to the `rotas_session` cookie (existing web behavior unchanged).
   - Update `/api/auth/login` and `/api/auth/register` responses to also return `{ user, token }` in the JSON body (in addition to `Set-Cookie`) when `X-Rotas-Client: mobile` header is present (or always return `token` over HTTPS).
   - Update `/api/auth/logout` to revoke the session token whether passed via cookie or `Authorization: Bearer`.
2. **Add Mobile CORS Support in `worker/index.ts`:**
   - Handle `OPTIONS` preflight requests for `/api/*` returning `204` with `Access-Control-Allow-Origin`, `Access-Control-Allow-Methods: GET, POST, DELETE, OPTIONS`, and `Access-Control-Allow-Headers: Content-Type, Authorization, X-Rotas-Client`.
   - Attach CORS headers to all `/api/*` responses.
3. **Create `@rotas/core` Workspace Package (`packages/core/`):**
   - Update `pnpm-workspace.yaml` to include `packages: ['packages/*', 'apps/*']`.
   - Extract zero-DOM pure TypeScript modules into `packages/core/src/`:
     - `coverageMatcher.ts`
     - `blockCompletion.ts`
     - `divisionCoverage.ts`
     - `liveNavigation.ts` (keep pure math functions; keep browser `speechSynthesis` in web wrapper)
     - `gpxExport.ts` (pure XML builders `extractTurnWaypoints`, `buildGpxContent`, `buildRecordedGpxContent`)
     - `routeTimeline.ts`
     - `activityParser.ts`
     - `locales/` (`en-US.json`, `pt-BR.json`, `es-ES.json`)
   - Update root web `src/utils/*` files to re-export from `@rotas/core` so zero web imports break.

#### Success Criteria (Phase 0)

- [ ] `curl -H "Authorization: Bearer <token>" https://<worker>/api/activities` returns `200` with user activities (unit-tested in `tests/auth.test.ts`).
- [ ] `OPTIONS /api/activities` returns `204` with valid CORS headers.
- [ ] `packages/core` has zero browser DOM dependencies (`window`, `document`, `localStorage`, `indexedDB`).
- [ ] Root `pnpm run build` and `pnpm run test:run` pass with 0 errors (all existing 139+ tests green).

---

### Phase 1 — Expo App Bootstrap, Navigation & Offline SQLite Layer

**Owner:** Mobile Foundation Agent  
**Dependencies:** Phase 0

#### Steps

1. **Initialize Expo App (`apps/mobile`):**
   - Scaffold Expo (TypeScript) with `expo-router`, `react-native-reanimated`, `react-native-gesture-handler`, `react-native-safe-area-context`, `zustand`, `i18next`, `react-i18next`, `expo-localization`, `expo-secure-store`, `expo-sqlite`, `expo-haptics`, `nativewind` (or StyleSheet matching Rotas design tokens: `#4a6b46` forest green, `#f4f1ea` cream, `#f8f7f5` surface, `rounded-xl`/`rounded-3xl`).
   - Add `"@rotas/core": "workspace:*"` to `apps/mobile/package.json`.
2. **Configure `app.config.ts` & `eas.json`:**
   - Bundle ID: `com.rotas.app`, App Name: `Rotas`.
   - App icon (`1024×1024` generated from `public/logo.svg` on `#f4f1ea`) and Splash Screen (`#f4f1ea`).
   - iOS `infoPlist`:
     - `NSLocationWhenInUseUsageDescription`
     - `NSLocationAlwaysAndWhenInUseUsageDescription`
     - `UIBackgroundModes: ["location", "audio"]`
   - Create `eas.json` with `development` (dev-client), `preview` (internal TestFlight), and `production` profiles.
3. **Build Native 4-Tab Navigation (`app/(tabs)/_layout.tsx`):**
   - Tabs: **Planner** (`index`), **Live** (`live`), **Analytics** (`analytics`), **Settings** (`settings`).
   - Hide bottom tab bar automatically on `live` while actively recording.
4. **Build Offline SQLite Layer (`apps/mobile/src/storage/db.ts`):**
   - Create 3 tables mirroring the web IndexedDB schema:
     - `activities (id TEXT PRIMARY KEY, name TEXT, sport TEXT, started_at TEXT, coordinates_json TEXT, sync_status TEXT)`
     - `active_session (id TEXT PRIMARY KEY, started_at TEXT, sport TEXT, route_name TEXT, points_json TEXT, updated_at TEXT)`
     - `city_analytics (key TEXT PRIMARY KEY, division_id TEXT, division_name TEXT, sport TEXT, total_meters REAL, covered_meters REAL, payload_json TEXT, updated_at TEXT)`
   - Implement `syncPendingActivitiesToCloud()` triggered on app start, sign-in, and `NetInfo` online reconnection.
5. **Build Mobile API Client (`apps/mobile/src/api/client.ts`):**
   - Reads `EXPO_PUBLIC_API_BASE_URL` and attaches `Authorization: Bearer <token>` from `expo-secure-store`.

#### Success Criteria (Phase 1)

- [ ] `apps/mobile` typechecks cleanly (`tsc --noEmit`) and starts via `npx expo start`.
- [ ] 4 native tabs render with localized Sentence-case labels (`en-US`, `pt-BR`, `es-ES`).
- [ ] Sign-in persists Bearer token in iOS Keychain (`expo-secure-store`) and survives app restart.
- [ ] SQLite CRUD + offline `pending` sync queue unit tests pass.

---

### Phase 2 — Native MapLibre, Skia Fog of War & Planner Screen

**Owner:** Mobile Map & Planner Agent  
**Dependencies:** Phase 1

#### Steps

1. **Native Vector Map (`apps/mobile/src/map/RotasMap.tsx`):**
   - Integrate `@maplibre/maplibre-react-native` using the shared OpenFreeMap Classic vector style (`@rotas/core`):
     - Zero house numbers (`housenumber` omitted).
     - Automatically hide `cycleway`, `landuse`, `landcover`, `park-lowzoom`, `building-flat`, `rail` when Fog of War is active.
     - Keep `road-name`, `place-name`, and `water-name` labels readable.
2. **Hardware-Accelerated Fog of War (`apps/mobile/src/map/SkiaFogOverlay.tsx`):**
   - Render a `@shopify/react-native-skia` `<Canvas>` synced with MapLibre camera viewport/zoom/pitch.
   - Draw the twilight-slate mist veil (`#354259`–`#536582`, `~80%` opacity), then punch out cleared areas using `BlendMode.DstOut`:
     - Spatially deduplicated GPS tracks (~6 m grid)
     - Matched Overture street segments (`@rotas/core` `coverageMatcher`)
     - Completed enclosed city-block polygons (`@rotas/core` `blockCompletion`)
3. **Route Optimization Off-Main-Thread:**
   - Either expose `/api/optimize` on the Cloudflare Worker (recommended for zero UI jank and instant mobile parity) or run the MCPP solver on a background JS thread (`react-native-worklets`).
4. **Planner Screen (`app/(tabs)/index.tsx`):**
   - Full-bleed map with floating top-right `44×44` **Layers/Fog** and **Account** buttons + always-visible **GPS Locate** button.
   - Bottom-anchored Planning Dock with labeled `44 px` controls: **Draw**, **Gap fill**, **Navigate (A → B)**, persisted **Walk / Ride** switcher, and **Plan** CTA.
   - Native `@gorhom/bottom-sheet` for Draw controls, Gap-Fill (with high-contrast emerald/white rings), A → B Navigate, and unified Route Preview sheet (forest-green **Navigate live** CTA + uniform neutral **Preview**, **GPX**, **Share** buttons).

#### Success Criteria (Phase 2)

- [ ] Map pans/zooms smoothly at 60 fps on physical iPhone with Fog of War enabled and zero visual gaps on walked streets.
- [ ] Completed city blocks (_quadras_) clear cleanly inside the Skia Fog layer.
- [ ] User can generate a **Gap-Fill loop**, **Draw Area**, and **A → B Navigate** route on iOS and transition directly into **Navigate live**.
- [ ] Selected sport (`walk` / `bike`) persists across app restarts.

---

### Phase 3 — Native Live Mode: Background GPS, Voice, Live Activities & Strava GPX

**Owner:** Mobile Native & Live Navigation Agent  
**Dependencies:** Phase 2

#### Steps

1. **True Locked-Screen Background GPS (`apps/mobile/src/location/backgroundGps.ts`):**
   - Register a background task via `expo-task-manager` + `expo-location` (`Location.startLocationUpdatesAsync`) with:
     - `accuracy: Location.Accuracy.BestForNavigation`
     - `distanceInterval: 4` (meters)
     - `pausesUpdatesAutomatically: false`
     - `showsBackgroundLocationIndicator: true` (blue pill in iOS status bar)
     - `activityType: Location.ActivityType.Fitness`
   - Persist every batch of GPS points (`lat`, `lng`, `ts`, `heading`) directly to SQLite `active_session` so crashes or background kills lose zero points.
2. **Sat-Nav Camera & Monotonic Turn-by-Turn (`app/(tabs)/live.tsx`):**
   - Use `@rotas/core` `computeLiveNavStatus` with monotonic forward-window snapping.
   - On **Record**: hide bottom tab bar, tilt camera to `45°`, enable course-up heading rotation, offset focal center to lower third of screen (above Pause/Stop HUD), render the heading-aligned **blue navigation arrow** when following a route, and split the route into muted completed segments + bright emerald remaining segments.
3. **Locked-Screen Voice & Haptics:**
   - Trigger `expo-speech` (with `expo-av` configured for `staysActiveInBackground: true` and `InterruptionModeIOS.DuckOthers`) at `65 m` and `20 m` before each turn, plus `expo-haptics` impact feedback.
4. **iOS Live Activities (Dynamic Island + Lock Screen):**
   - Add an Expo `ActivityKit` config plugin + Swift WidgetKit extension (`RotasLiveActivity`) displaying:
     - Live distance (`km`), elapsed time (`MM:SS`), and next turn cue + distance.
   - Call `startLiveActivity()`, `updateLiveActivity(...)`, and `endLiveActivity()` from the Live recording controller.
5. **Stop Confirmation Modal, Offline Save & Strava GPX Export:**
   - Tapping **Stop** pauses recording and opens a confirmation modal showing Distance, Duration, Avg Pace/Speed, editable title, and Walk/Ride toggle.
   - **Save activity:** writes to SQLite (`sync_status = 'pending'`), permanently clears Fog of War, and uploads to `/api/activities` immediately if online (or automatically on reconnect).
   - **Export GPX (Strava):** calls `@rotas/core` `buildRecordedGpxContent`, writes `.gpx` via `expo-file-system`, and opens native iOS Share Sheet via `expo-sharing` for 1-tap send to Strava.

#### Success Criteria (Phase 3)

- [ ] **15-minute locked-screen field test on physical iPhone:** lock screen, walk 1+ km, unlock — continuous GPS track is recorded with zero gaps and Fog of War is cleared along the entire walk.
- [ ] Voice turn-by-turn cues speak clearly while the iPhone is locked and playing Spotify/podcasts (ducking audio without stopping playback).
- [ ] Dynamic Island & Lock Screen Live Activity updates live distance, timer, and next turn cue during recording and terminates cleanly on Stop.
- [ ] Exported `.gpx` imports cleanly into **Strava** with accurate duration, distance, pace, and Walk/Ride type.
- [ ] Recording saved while in Airplane Mode persists locally, clears Fog of War immediately, and auto-syncs to D1 once Airplane Mode is disabled.

---

### Phase 4 — Offline-First Analytics & Settings Screens

**Owner:** Mobile UI Agent  
**Dependencies:** Phase 1, Phase 2

#### Steps

1. **Analytics Screen (`app/(tabs)/analytics.tsx`):**
   - Full-bleed MapLibre map with `place-name` labels hidden and no raw orange GPS paths.
   - Always-visible city boundary polygons + emerald completed streets hydrated instantaneously from SQLite `city_analytics` (works 100% offline).
   - Tapping any city polygon, `%` badge, or list row loads/displays its remaining gray streets and zooms smoothly.
   - 3-state `@gorhom/bottom-sheet` (`Peek` / `Half` / `Expanded`) with compact KPI strip and Refresh button (using `@rotas/core` city discovery excluding parent comarcas like _Barcelonès_).
2. **Settings Screen (`app/(tabs)/settings.tsx`):**
   - Account sign-in / sign-out + sync status indicator (shows pending offline uploads count).
   - Routing defaults (Walk/Ride, buffer, safety, avoid completed, loop).
   - Import GPX / TCX / Strava ZIP via `expo-document-picker` + `expo-file-system`.
   - Language selector (`English`, `Português`, `Español`).

#### Success Criteria (Phase 4)

- [ ] Opening Analytics in Airplane Mode renders cached city boundaries and completed/remaining streets in `< 200 ms`.
- [ ] Importing a Strava `.zip` or `.gpx` from iOS Files app parses activities, updates Fog of War, and syncs to cloud.

---

### Phase 5 — EAS Build, TestFlight & App Store Release

**Owner:** Release & QA Agent  
**Dependencies:** Phases 0–4

#### Steps

1. Configure Apple Developer signing (`eas credentials`) and run `eas build --profile preview --platform ios`.
2. Distribute via **TestFlight** (`eas submit --platform ios`) and run full outdoor QA checklist on physical iPhone.
3. Prepare App Store Connect metadata:
   - Privacy Policy URL & App Privacy declarations (Location used for route recording & map exploration; Account email for cloud sync).
   - App Review notes + short screen recording demonstrating that background location is strictly user-initiated via **Record** and stops immediately on **Stop**.
4. Build production release (`eas build --profile production --platform ios`) and submit for App Store Review.

#### Success Criteria (Phase 5)

- [ ] Clean iOS `.ipa` builds on EAS with zero native compilation warnings/errors.
- [ ] TestFlight build installs and passes full outdoor QA checklist (Planner, Live locked-screen recording, Live Activity, Strava GPX export, offline Analytics).
- [ ] Approved and published on the iOS App Store.

---

## 3. Recommended Agent Team Split

| Agent Role                     | Assigned Phases                                                                | Parallelizable With                       |
| :----------------------------- | :----------------------------------------------------------------------------- | :---------------------------------------- |
| **Backend & Core Agent**       | Phase 0 (`worker/` Bearer auth + CORS, `packages/core`)                        | Starts first                              |
| **Mobile Foundation Agent**    | Phase 1 (`apps/mobile` scaffold, Expo Router, SQLite, Auth)                    | Starts right after Phase 0                |
| **Mobile Map & Planner Agent** | Phase 2 (MapLibre RN, Skia Fog, Planner sheets)                                | Runs in parallel with Phase 4 (Settings)  |
| **Native Live & iOS Agent**    | Phase 3 (Background GPS, Audio/Voice, `ActivityKit` Live Activity, Strava GPX) | Runs in parallel with Phase 4 (Analytics) |
| **Release & QA Agent**         | Phase 5 (EAS Build, TestFlight, App Store checklist)                           | Final verification                        |
