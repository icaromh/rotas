# Roadmap: Future Ideas & Platform Expansion

> **Status:** Brainstorm & Feasibility Backlog (not yet scheduled).  
> **Goal:** Capture high-leverage product ideas—viral friend invites, deeper exploration gamification, iOS TestFlight distribution, Android feasibility, and Web PWA parity—in one actionable reference to revisit as Rotas grows.

---

## 1. Friends & Viral Invite Experience

Builds directly on the privacy-first social architecture in [ROADMAP_SOCIAL_AND_RANKINGS.md](./ROADMAP_SOCIAL_AND_RANKINGS.md) (opt-in visibility, `@handle` profiles, revocable capability links, and aggregated stats only—never raw GPS tracks).

- **Adding Friends:**
  - Accept friends via revocable 256-bit invite links (`https://www.rotas.cc/add/<token>`) or exact `@handle` lookup, feeding into the Friends Weekly League, per-city rankings, and head-to-head comparison cards detailed in [ROADMAP_SOCIAL_AND_RANKINGS.md](./ROADMAP_SOCIAL_AND_RANKINGS.md).
- **Dedicated QR Code Invite Screen:**
  - Full-screen, high-contrast native sheet accessible from Settings and the Progress → Rankings header so two runners or cyclists can scan each other in person right after a group session.
  - Uses the same revocable capability token under the hood (with one-tap "Reset link" if a user wants to invalidate old QR prints/screenshots).
- **Shareable Invite Card / Screenshot Page:**
  - A clean, branded 9:16 card (rendered offscreen via Skia or a lightweight web card route) designed for **Instagram Stories** and **WhatsApp** sharing.
  - Features the **Siamese cat mascot**, the user's `@handle`, headline exploration stats (e.g., top explored city `%`, total unique km, countries visited), and a scannable QR code / short invite link.
  - Exportable via the native iOS/Android Share Sheet with a single tap—zero manual cropping required.

---

## 2. Gamification & Retention

### Secret Treasures / Hidden Map Collectibles

- **Fog-gated discovery:** Curated or procedurally placed hidden POIs ("Treasures")—scenic viewpoints, quirky landmarks, bridges, or seasonal drops—stay completely invisible while covered by Fog of War.
- **Reveal & unlock:** Clearing the fog within a small radius (e.g., 30–50 m) during a recorded or imported activity reveals the treasure on the map with a discovery animation and awards a special badge or seasonal collectible (e.g., mascot accessories/frames).
- **Zero-server-load friendly:** Regional treasure catalogs can be bundled or fetched as tiny cached JSON/PMTiles per city and checked on-device alongside street matching.

### Weekly Streaks (Strava-Style)

- **"X weeks in a row" counter:** Complements the existing daily streak with a more sustainable weekly cadence (e.g., at least 1 recorded/imported activity or `X` unique km explored per ISO week, Mon–Sun).
- **Streak-freeze & grace mechanics:**
  - Earnable **Streak Freezes** (e.g., 1 freeze unlocked every 4 consecutive weeks, capped at 2 stored) or a short Monday morning grace window so travel, illness, or rest weeks don't demoralize casual explorers.
  - Pairs naturally with the **Friends Weekly League** reset to create a Sunday-evening exploration nudge.

---

## 3. App Store & Beta Distribution (iOS)

Moving from a free personal Apple ID signing certificate to a paid **Apple Developer Program** membership unlocks distribution and key native capabilities:

- **Apple Developer Program License ($99/year):**
  - Removes the 7-day sideloading expiration limit and personal-device provisioning cap.
- **TestFlight Beta Distribution:**
  - Distribute signed builds to friends and early testers via public or invite-only TestFlight links (up to 10,000 external testers, automatic crash logs, and screenshot feedback).
- **Newly Unlocked iOS Capabilities:**
  - **iCloud Sync (CloudKit / iCloud Drive):** Requires the `com.apple.developer.icloud-services` and `com.apple.developer.icloud-container-identifiers` entitlements (unavailable on free Personal Team provisioning profiles). Once unlocked, add an **iCloud Storage Sync** toggle in **Settings → Account & Cloud Sync** to mirror activities, saved planned routes, and city progress directly into the user's private iCloud container (optional alternative or backup alongside Cloudflare D1).
  - **HealthKit / Apple Health:** Bidirectional workout sync (import Apple Watch/Health workouts and export Rotas recorded sessions with route data).
  - **APNs Push Notifications:** Required for social notifications (friend requests, City Crown changes), weekly streak reminders, and TestFlight release alerts.
  - **App Store / Universal Links:** Seamless `https://www.rotas.cc/add/<token>` and live-tracking deep links directly into the app.

---

## 4. Android App Feasibility & Porting Assessment

### What Works Out of the Box (~75–80% of the App)

Most of the mobile codebase is already cross-platform:

- **Core runtime & navigation:** Expo SDK 58, React Native, Expo Router, Zustand stores, and `react-i18next` (`en-US`, `pt-BR`, `es-ES`).
- **Shared domain logic:** `@rotas/core` (city progress math, badges, GPX/TCX/FIT parsing, Overture routing client, formatting).
- **Map & persistence:** MapLibre React Native (vector basemaps, GeoJSON overlays, camera controls) and Expo SQLite local activity/progress cache.

### Key Platform-Specific Gaps to Port

| Area                                  | Current iOS Implementation                                                                                                                                   | Android Equivalent Needed                                                                                                                                               | Effort               |
| :------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------- |
| **On-Device Fog & Track Tile Server** | Native Swift `RotasFogTiles` (`NWListener` loopback HTTP server + pure-Swift capsule rasterizer + PNG encoder serving `/fog/`, `/tracks/`, `/city-streets/`) | Native **Kotlin Expo Module** with a loopback `ServerSocket` (or embedded Ktor CIO) + Android `Canvas` / `ByteBuffer` capsule rasterizer & PNG encoder                  | **High** (core lift) |
| **Liquid Glass & Tab Navigation**     | `expo-glass-effect` (`GlassView`) & `NativeTabs` Liquid Glass floating bar                                                                                   | **Material 3** surfaces (`NavigationBar`, tonal elevation, subtle translucent scrims) with Android edge-to-edge / gesture-bar insets                                    | **Medium**           |
| **Live Activity / Background GPS UI** | `expo-widgets` Dynamic Island & Lock Screen Live Activity                                                                                                    | Android **Foreground Service** persistent notification (distance, elapsed time, pause/stop actions) + background location permissions                                   | **Medium**           |
| **On-Device Address Search**          | Apple `MKLocalSearch` (`$0`, on-device)                                                                                                                      | Geocoding fallback (e.g., self-hosted Photon/Pelias or Mapbox/Nominatim proxy via Worker; see [ARCHITECTURE_SCALE_AND_GEODATA.md](./ARCHITECTURE_SCALE_AND_GEODATA.md)) | **Low**              |
| **Health Sync & Sharing**             | HealthKit (planned) & iOS Share Sheet                                                                                                                        | **Health Connect** integration & Android Intent Share Sheet                                                                                                             | **Low–Medium**       |

**Takeaway:** Android is very feasible without rewriting business logic. The single substantial engineering milestone is porting `RotasFogTiles` to Kotlin; everything else is standard Material 3 UI adaptation and Android foreground-service lifecycle wiring.

---

## 5. Web PWA Feature Parity

The iOS app has pulled ahead of the Web PWA (`src/`). Bringing mobile-first features back to the web keeps desktop planning, big-screen exploration review, and non-iOS users first-class:

- **Multi-Waypoint Route Planner:** Port the mobile multi-waypoint loop/point-to-point planner (drag/reorder stops, distance/novelty balance, and one-tap GPX export) into `src/`.
- **Country-Grouped Progress & Badges Tab:** Mirror the mobile Progress experience—cities grouped cleanly by country with completion bars, street-coverage detail view, and the full **Badges** showcase.
- **Saved Planned Routes & Recorded Activity Library:** Unified library view in the PWA to browse, filter, inspect, rename, export, or delete both saved planned routes and synced/imported activities.
- **Unified Overture City & Pedestrian Routing:** Align the Web PWA completely with the same Cloudflare Worker + Overture Maps city/pedestrian routing endpoints used on mobile, removing any legacy web-only routing divergence.

---

## 6. Cross-Source Activity Deduplication (Strava ↔ Apple Health ↔ GPX ↔ Live)

Prevents double-counting distance, sessions, streaks, and D1 storage when the same workout arrives from multiple sources (e.g., Apple Watch → Apple Health → Strava → Rotas, or manual GPX import + Strava webhook):

- **Fuzzy Time + Spatial Match (`worker/strava.ts`, `worker/activities.ts`):**
  - Before inserting a new activity for a `user_id`, query existing activities whose `started_at` is within **±3 minutes** (handles Apple Watch vs Strava start/trim offsets) **and** whose GPS bounding box overlaps within **~500 m** (`±0.005°`).
- **Resolution Rule (Keep Higher-Resolution Track):**
  - If the incoming activity has **more GPS coordinate points** than the existing match (e.g., full-resolution Strava stream or Apple Health workout route replacing a `summary_polyline`), update the existing row's coordinates & metadata in place rather than inserting a second row.
  - Otherwise, skip the duplicate cleanly and return a `deduplicated` status.
- **Unit & Regression Tests:** Cover Strava ↔ Apple Health overlap, Strava ↔ manual GPX, Strava ↔ live recording, and distinct back-to-back workouts on the same day.

---

## Suggested Sequencing

1. **Apple Developer Program + TestFlight** — Unlocks real-world beta testing with friends immediately (low engineering effort, high feedback value).
2. **Friends + QR Invite Screen + Shareable Invite Card** — Turns TestFlight testers into an organic referral loop alongside Phase 1 of [ROADMAP_SOCIAL_AND_RANKINGS.md](./ROADMAP_SOCIAL_AND_RANKINGS.md).
3. **Weekly Streaks & Secret Treasures** — Deepens week-over-week retention once a cohort of friends is active.
4. **Web PWA Parity** — Gives desktop planners and Android friends a full-featured web companion right away.
5. **Android Native App (`RotasFogTiles` Kotlin port)** — Tackle once iOS social + gamification loops are validated in TestFlight/App Store.
