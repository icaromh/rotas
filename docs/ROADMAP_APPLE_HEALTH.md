# Roadmap: Apple Health (HealthKit) Export Integration

**Status:** Deferred until the project is enrolled in a paid **Apple Developer Program** account (Apple restricts the `com.apple.developer.healthkit` entitlement on free Personal Teams).

---

## Goal

Export workouts recorded in **Rotas** (`Walk`, `Run`, `Ride`) directly into **Apple Health** (and the iOS Fitness app), including the full GPS route (`HKWorkoutRoute`).

## Implementation Plan (When Paid Apple Developer Account Is Ready)

1. **Entitlements & `Info.plist` (`apps/mobile/app.config.ts` / Xcode):**
   - Enable the **HealthKit** capability (`com.apple.developer.healthkit: true`).
   - Add `NSHealthUpdateUsageDescription` (e.g., _"Rotas saves your recorded walks, runs, and rides with GPS routes to Apple Health."_).
2. **Native Swift HealthKit Bridge (`apps/mobile/modules/rotas-fog-tiles/ios/` or dedicated Expo module):**
   - `requestHealthKitAuth()` → requests write permission for `HKObjectType.workoutType()`, `HKSeriesType.workoutRoute()`, and `HKQuantityType(.distanceWalkingRunning)` / `HKQuantityType(.distanceCycling)`.
   - `saveWorkoutToAppleHealth(sport, startedAt, endedAt, distanceMeters, points)` → uses `HKWorkoutBuilder` + `HKWorkoutRouteBuilder` to save the workout (`.walking` / `.running` / `.cycling`) along with the full timestamped `CLLocation` polyline.
3. **Settings UI (`apps/mobile/app/(tabs)/settings.tsx`):**
   - Add an **Apple Health** section with:
     - **Connect Apple Health** button (triggers native iOS permission sheet).
     - Toggle: **Auto-save recordings to Apple Health** (persisted in SQLite `kv_prefs`).
4. **Live Recording Save Flow (`apps/mobile/app/(tabs)/live.tsx`):**
   - When `autoSaveToAppleHealth` is enabled and the user taps **Save activity**, call `saveWorkoutToAppleHealth(...)` alongside local SQLite & cloud sync.
