# Rotas Cross-Platform Feature, Bug-Fix & Implementation Ledger (iOS → Web → Android)

This ledger is the **single source of truth** for every feature, bug fix, and architectural guardrail built in **iOS Mobile** so that **Web PWA** and **Android** achieve **100% parity**—including every edge-case fix, not just happy-path UI.

> **Working rule:** Whenever a feature or bug fix lands on any platform, update this ledger. Before marking a parity task complete on Web or Android, verify **every bug fix and guardrail** in the relevant section—not only the visual UI.

Legend: `✅ Done` · `🟡 Partial` · `⬜ Pending` · `➖ N/A (platform-specific)`

---

## 1. Fog of War & Live Exploration

| Item | Details & Source Implementation | iOS | Web | Android |
|---|---|---|---|---|
| **120 Hz Fog of War + Historical Tracks** | Native raster tile server (`RotasFogTiles`, `/fog/{z}/{x}/{y}.png` & `/tracks/{z}/{x}/{y}.png`) on mobile; Canvas/WebGL fog layer (`src/components/FogOverlayLayer.ts`) on web. Never pass 2,000+ raw activities into a MapLibre `GeoJSONSource`. | ✅ | ✅ | ⬜ |
| **Road-Verified Completed City Block Clearing** | `@rotas/core` `extractCompletedBlocksFromRoadData` compares GPS tracks against Overture roads (`>= 95%` perimeter covered, 0 uncompleted interior streets) and stores compact 4–12 vertex polygons (`city_completed_blocks`). Clears rotated & tile-crossing blocks without fog leaks (`v2.62.1`, `v2.64.0`). | ✅ | ⬜ | ⬜ |
| **Live GPS Breadcrumb Track** | Renders live green breadcrumb polyline during active recording (`858542e`). | ✅ | ✅ | ⬜ |
| **Fog Hierarchy: Labels & City Boundary** | Hide built-in city/place labels underneath Fog of War; render dashed current-city boundary cleanly above fog (`46fbb94`). | ✅ | 🟡 | ⬜ |
| **Shared Map Camera Across Tabs** | Persist and share camera center/zoom across Live/Explore, Planner, and Progress while isolating Progress-only layers (`0f47373`). | ✅ | ⬜ | ⬜ |
| **Fantasy Map Theme** | RPG-style warm map theme matching Cartógrafo de Bolso (`f430d54`). | ✅ | ✅ | ⬜ |
| **Cappuccino & Limoncello Daily Cat Encounters** | Deterministic daily street encounters within 45 m + retroactive encounters on GPX/Strava import (`f2e9c60`, `be33a0d`). | ✅ | ⬜ | ⬜ |
| **Live Activity / Persistent Recording Notification** | iOS Dynamic Island / Lock Screen Live Activity (`ActivityKit`) for live recording & cat alerts; Android Foreground Service notification. | ✅ | ➖ | ⬜ |
| **Unguessable Live Tracking Share Links** | 256-bit CSPRNG token hashed with SHA-256 at rest, `no-store` / `no-referrer` / `noindex` headers. | ✅ | ✅ | ⬜ |

---

## 2. Progress & City Coverage

| Item | Details & Source Implementation | iOS | Web | Android |
|---|---|---|---|---|
| **Country-Grouped City List & Valid City Filter** | `@rotas/core` `filterValidCities` & `groupCitiesByCountry`: strict ISO-2 countries, hides uncategorized `Other` rows (`4ff6d38`), filters Portugal `county` instead of `freguesia` (`ec795e3`), fixes Croatia `HR` Split detection (`0c08840`). | ✅ | ✅ | ⬜ |
| **24-Municipality Discovery & Road Chunk Retries** | Cluster activity regions (~25 km bboxes), discover up to 24 municipalities per metro cluster via Overture `/api/neighborhoods` (`mode: 'cities'`), retry failed `/api/roads` chunks with backoff (`e8fe745`). | ✅ | 🟡 (uses Overpass discovery; chunk retry ✅) | ⬜ |
| **100% Uncapped City Street Rendering** | Render 100% of covered (emerald) and uncovered (gray) streets across large cities (e.g., northern Barcelona / Horta / Nou Barris) without hitting the 24,000-segment cutoff: native raster tiles on iOS (`d16602c`), uncapped `collectPolylines = true` GeoJSON polylines on Web (`v2.64.1`). | ✅ | ✅ | ⬜ |
| **Even Chunk Budget Distribution** | Pass `remainingChunks` to `accumulator.addRoadData(data, remainingChunks)` so segment-capped consumers (Share Cards) cover northern & southern districts equally (`fb03e17`). | ✅ | ✅ | ⬜ |
| **24 m GPS Matching Tolerance** | Consistent `24 m` tolerance in `createDivisionCoverageAccumulator` so wide avenues don't render dashed green gaps and `%` matches across devices. | ✅ | ✅ | ⬜ |
| **Cross-Device Cloud Merge & Focus Stability** | Match cloud `/api/coverage` rows by exact key, `divisionId`, OR accent-normalized city name (`normalizeCityKey`) so mobile (`sport: 'all'`, Overture IDs) and web (`sport: 'bike'`, Overpass IDs) never wipe cached geometry/streets. Focus once on current/top city—never `fitBounds` across worldwide activities (`v2.63.0`). | ✅ | ✅ | ⬜ |
| **Decluttered Progress UI (No Aggregate KPI Numbers)** | Removed misleading "Cities completed" and "Combined coverage" KPI cards. Added **Cities (N) \| Recent** switcher, **Current city** spotlight card (with **Share** & **Plan nearby**), horizontal **country filter chips** (filtering + panning map), and **`%` / `km` / `A–Z`** sort pill (`bdd0d7e`, `9efe6fd`, `v2.63.0`). | ✅ | ✅ | ⬜ |
| **9:16 City Progress Share Cards** | 1080×1920 share card (Paper atlas & Dark field themes) with full gray unvisited street network, polygon-clipped covered tracks, Explorer Level badge, and native Share / PNG download (`da22a98`, `9e2dcdb`, `c21052a`, `v2.62.0`). | ✅ | ✅ | ⬜ |
| **Auto-Run Background City Discovery After Sync** | Automatically stream newly discovered cities into Progress & D1 right after Strava/GPX sync (`248ed52`). | ✅ | 🟡 (auto-scans when cache empty) | ⬜ |
| **Recent Activity Impacts (New km & City % Delta)** | Track per-activity `+X.XX km new` and city `+X.XX%` delta in Recent tab (`9efe6fd`). | ✅ | 🟡 (shows recent activities + km; delta tracking pending) | ⬜ |

---

## 3. Explore / Route Planner & Navigation

| Item | Details & Source Implementation | iOS | Web | Android |
|---|---|---|---|---|
| **Multi-Waypoint Overture Planner (`A → B → C`)** | Up to 10 waypoints, loop-back toggle, stop removal, unified Worker `POST /api/plan` pedestrian/cycling routing with alley & footway fallback (`b250aa7`, `b4b4f8b`, `v2.61.0`). | ✅ | ✅ | ⬜ |
| **Local On-Device Road Graph Cache + Commute Deduplication** | Cache Overture road graph locally for instant multi-waypoint routing and deduplicate repeated commute tracks in the novelty graph (`99067b4`, `a5dfd3f`, `56a0d85`). | ✅ | ⬜ | ⬜ |
| **Choose on Map in Place Search** | Tap-on-map waypoint picker option inside destination search (`e1c66c3`). | ✅ | ✅ | ⬜ |
| **Route Preview Player & Dynamic Locate Me** | Animated route preview (`RoutePreviewPlayer`) with Locate Me button dynamically positioned above docks/sheets (`36bdd1c`, `1149502`). | ✅ | 🟡 | ⬜ |
| **Deep Links (`rotas.cc` / `rotas://`)** | Open shared `rotas.cc` route links directly in the native app (`bca92c2`). | ✅ | ✅ (web URL) | ⬜ |
| **Route Debug JSON Export** | Export novelty graph / route diagnostics JSON for debugging (`56a0d85`). | ✅ | ⬜ | ⬜ |

---

## 4. Gamification, Quests & Badges

| Item | Details & Source Implementation | iOS | Web | Android |
|---|---|---|---|---|
| **Cartógrafo de Bolso Design System** | Warm paper canvas (`#f6f4ee`), ink (`#1c1917`), brand forest green, reward gold tokens shared via `@rotas/core` (`31690cb`, `d9d744b`). | ✅ | ✅ | ⬜ |
| **Unified RPG Progression, Ranks & Weekly Streaks** | Shared `@rotas/core` `progression.ts`: polynomial XP curve, 8 Explorer Ranks with interactive Ranks & XP guide, Weekly Streaks & streak freezes (`74f587b`, `269c1d7`, `v2.60.0`). | ✅ | ✅ | ⬜ |
| **Daily & Weekly Quests + Cloud Sync** | Shared `@rotas/core` `quests.ts` synced via `GET/POST /api/gamification` with Claim & Claim all (`1d5eb2f`, `v2.60.0`). | ✅ | ✅ | ⬜ |
| **Field Atlas Tiered Mastery Medallions** | Shared `@rotas/core` `achievements.ts` & `medalGeometry.ts`: 6 evolving silhouettes (Locked → Bronze → Silver → Gold → Platinum → Legend), 2-column Collector's Grid, and 5-tier inspection roadmap (`1987ae7`, `2014d68`, `v2.60.0`). | ✅ | ✅ | ⬜ |
| **Full-Screen Badge Celebration Carousel** | Zepp-style full-screen celebration modal on new badge unlock (`1987ae7`). | ✅ | ⬜ | ⬜ |

---

## 5. Activities, Library, Strava & Settings

| Item | Details & Source Implementation | iOS | Web | Android |
|---|---|---|---|---|
| **Strava OAuth, Webhook & Gradual Historical Backfill** | Connect/Disconnect Strava, live webhook ingestion, rate-limit-safe `POST /api/strava/backfill` with progress UI, cancel, and achievement suppression (`2793bf8`, `4d39176`, `ccab758`, `v2.62.0`). | ✅ | ✅ | ⬜ |
| **Sync Summary Modal** | Post-import / post-Strava-sync modal summarizing imported activities, new km, cats, and CTA to Progress (`2793bf8`, `11e6eb6`, `v2.62.0`). | ✅ | ✅ | ⬜ |
| **GPX / TCX / GeoJSON Sport Auto-Detection** | Parse `<type>` in GPX and `Sport` attribute in TCX to classify `walk` / `run` / `bike` (`4020ec8`). | ✅ | ✅ (`@rotas/core`) | ⬜ |
| **Native OS File Share Intent (GPX Import)** | Intercept shared `.gpx` files from OS share sheet via `+native-intent` (`be33a0d`, `11e6eb6`). | ✅ | ➖ (file picker) | ⬜ |
| **Unified Library (Saved / Recorded / Imported)** | Tabbed route/activity library with source stats, GPX export, replay/view, and single-item deletion (`18e542f`, `f506a78`, `v2.61.0`). | ✅ | ✅ | ⬜ |
| **Delta & Batched Cloud Activity Sync** | Upload activities in batches of 50 with delta sync to avoid timeouts on 2,000+ routes (`5bd1447`). | ✅ | ✅ | ⬜ |
| **Cloud Sync Status Check & Clear Device Cache** | Diagnostics in Settings to verify cloud sync health and safely reset local cache (`1fae19c`). | ✅ | 🟡 | ⬜ |
| **Grouped Settings UI** | Clean grouped Settings sections with subpages (`d511e9e`). | ✅ | ✅ | ⬜ |

---

## 6. Critical Bug Fixes & Non-Negotiable Guardrails (Must Carry to Web & Android)

Every entry below was a real production bug—never regress these on any platform:

1. **Coordinate order `[lng, lat]` → `[lat, lng]` (`65ef5d6`)**: GeoJSON uses `[lng, lat]`, while `buildActivitySegmentGrid` expects `[lat, lng]`. Always convert before building the grid.
2. **Northern city cutoff / 24k segment cap (`fb03e17`, `d16602c`, `v2.64.1`)**: Always enable `collectPolylines = true` for map rendering and pass `remainingChunks` to `addRoadData` so northern districts (e.g., Horta in Barcelona) are never starved.
3. **Cloud coverage merge wiping geometry & world zoom-out (`v2.63.0`)**: Never key local/cloud merge strictly by `${divisionId}:${sport}` (use normalized city name fallback) and never call `fitBounds` across all worldwide activities.
4. **OOM guardrails on 2,000+ routes (`79cb0e0`, `tests/oomGuardrails.test.ts`)**: Never pass all activities into a single MapLibre `GeoJSONSource` on mobile; set `collectSegments = false` during background multi-city discovery; never persist raw `coveredSegments`/`uncoveredSegments` in SQLite.
5. **Cloudflare Worker CPU limits (`cc244a3`, `32ee1d2`)**: Bound D1 activity reads and clip to planning bbox; stream chunked city coverage on-device rather than running multi-city PBF loops inside a single Worker request.
6. **Canonical API URL (`https://www.rotas.cc`)**: Never call `https://rotas.cc` from native HTTP clients—its `308` redirect strips `Authorization` headers.
7. **Native tile server reliability (`da155a3`, `faaae2f`)**: Serialize map sync, wait for peer EOF before canceling `NWConnection` (avoids TCP RST), and guard singleton `RotasFogTiles` so Analytics never wipes Live fog state. (On Android, mirror this in the local OkHttp/NanoHTTPD or custom tile source implementation.)
8. **Hermes-safe UUID (`ae41e42`)**: Do not assume `crypto.randomUUID()` exists in mobile JS runtimes; use the shared fallback in `activityParser.ts`.
9. **MapLibre Fabric layer safety**: Toggle `layout.visibility` instead of dynamically unmounting/remounting `<Layer>` inside an existing `<GeoJSONSource>`.
10. **i18n completeness (`tests/i18n.test.ts`)**: Every user-visible string must use sentence case and exist in `en-US.json`, `pt-BR.json`, and `es-ES.json` in both `src/i18n/locales/` and `packages/core/src/locales/`.
