# Web PWA Feature Parity Plan (Catching Up to iPhone)

> **Status:** Active Execution Plan
> **Tracking Epic:** GitHub Issue #56 (`Web PWA feature parity`)
> **Goal:** Bring the Web PWA (`src/`) up to visual, architectural, and functional parity with the iPhone app (`apps/mobile/`) so desktop planners, big-screen exploration reviewers, and non-iOS users experience the exact same Cartógrafo de Bolso product.

---

## Why Web & iPhone Diverged

During `v2.45`–`v2.58`, rapid iOS iteration introduced the **Cartógrafo de Bolso** design system, unified RPG progression (`packages/core/src/progression.ts`), Strava auto-sync + backfill, country-grouped city progress, automatic background city discovery, and 9:16 Story share cards. Meanwhile, the Web PWA (`src/`) stayed on its earlier cool-gray UI (`bg-gray-50`) and kept older duplicated copies of utilities in `src/utils/` instead of consuming `@rotas/core`.

The upside: **most of the domain logic is already shared in `packages/core/src/`** (`progression.ts`, `cityProgress.ts`, `coverageMatcher.ts`, `divisionCoverage.ts`, `noveltyRouter.ts`, `gpxExport.ts`, `activityParser.ts`, `routeSharing.ts`, `routeTimeline.ts`, `liveNavigation.ts`) and all backend Worker endpoints (`/api/gamification`, `/api/strava/*`, `/api/coverage`, `/api/activities`, `/api/routes`, `/api/neighborhoods`, `/api/roads`) are live in production.

---

## Phased Execution Plan

### Phase 1 — Cartógrafo de Bolso Design System & `@rotas/core` Foundation

**Objective:** Unify the visual identity and shared core package so every subsequent web feature builds on the exact same tokens and domain logic as iOS.

- [ ] **Shared Design Tokens (`packages/core/src/tokens.ts` + `src/style.css`):**
  - Promote `COLORS`, `RADIUS`, and `SPACING` into `@rotas/core` (matching `apps/mobile/src/theme/tokens.ts`: `#F7F4EE` paper canvas, `#FFFFFF` surface, `#EFEAE0` muted, `#1C1B18` ink, `#66625A` secondary, `#E6E0D6` subtle border, `#3F5E45` brand moss green, `#D99B26` reward gold, `#E05A47` map route, `#B84A39` danger).
  - Register Cartógrafo de Bolso tokens in Tailwind v4 `@theme` inside `src/style.css` and update `vite.config.ts` PWA `theme_color` / `background_color` to `#F7F4EE`.
- [ ] **Workspace Dependency (`@rotas/core` in root `package.json`):**
  - Wire `"@rotas/core": "workspace:*"` in root `package.json` so `src/` imports directly from `@rotas/core` with zero drift.
  - Replace duplicated pure utility files in `src/utils/` (`coverageMatcher.ts`, `divisionCoverage.ts`, `blockCompletion.ts`, `routeTimeline.ts`, `routeSharing.ts`, `liveNavigation.ts`, `gpxExport.ts`) with clean re-exports from `@rotas/core` (preserving all existing imports and unit tests).
- [ ] **Web Shell & Core Chrome Refresh (`src/router.tsx`, `TopNav.tsx`, `MobileBottomNav.tsx`, `Button.tsx`):**
  - Apply Cartógrafo de Bolso warm paper/ink surfaces, moss-green (`#3F5E45`) active states, warm borders (`#E6E0D6`), and subtle elevation across desktop `TopNav`, mobile `MobileBottomNav`, and `Button` variants.

---

### Phase 2 — Country-Grouped Progress & Unified Gamification (XP, Ranks, Quests & Badges)

**Objective:** Give web users the same motivating exploration progression hub they have on iPhone.

- [ ] **Gamification API Client (`src/api/gamification.ts`):**
  - Connect Web to `GET /api/gamification` and `POST /api/gamification` (cloud-synced quest XP, claimed periods, streak freezes).
- [ ] **Explorer Level Banner & Quests/Badges Modal (`src/components/QuestsAndBadgesModal.tsx`):**
  - Port the mobile `QuestsAndBadgesModal` to responsive web:
    - Fixed dark ink (`#1C1B18`) Explorer Level & Rank header card with polynomial XP bar (`@rotas/core` `progression.ts`) and tap-to-open **Explorer Ranks & XP Guide** view (all 8 Cartographer Guild ranks).
    - **Daily | Weekly | Badges** segmented tabs with claimable count badges, live reset countdowns, and **Claim all**.
    - 2-column **Collector's Medal Grid** with tier-styled SVG Field Atlas medallions (`Locked → Bronze → Silver → Gold → Platinum → Legend`) and badge inspect modal with 5-tier stepper.
    - **Companion Codex** for `Cappuccino` & `Limoncello` encounters and **Weekly Streak + Streak Freezes** indicator.
- [ ] **Country-Grouped Progress & Current City Spotlight (`src/pages/Analytics.tsx`):**
  - Group discovered cities by country using `@rotas/core` (`cityProgress.ts`), add the Current City spotlight card, and match the warm paper/ink Cartógrafo de Bolso palette.

---

### Phase 3 — Multi-Waypoint Overture Route Planner & Unified Library

**Objective:** Align route planning and activity/route management across desktop and iPhone.

- [ ] **Multi-Waypoint Planner (`src/pages/Planner.tsx`):**
  - Add A → B → C multi-waypoint stop management (add, reorder, remove, loop/point-to-point toggle) using the shared Cloudflare Worker Overture pedestrian/cycling routing endpoints.
  - Ensure 1-tap GPX export uses `@rotas/core` `buildGpxContent` with turn waypoints.
- [ ] **Unified Activity & Saved Route Library (`src/components/LibraryDrawer.tsx`):**
  - Single searchable, filterable drawer/panel for both **Saved Planned Routes** and **Synced/Imported Activities** (inspect on map, rename, export GPX, share link, or delete).

---

### Phase 4 — Strava Auto-Sync UX, Sync Summary & 9:16 Share Cards

**Objective:** Complete parity for Strava onboarding, post-sync delight, and social sharing on web.

- [ ] **Strava Auto-Sync & Automatic Backfill (`src/pages/Settings.tsx`):**
  - Add Strava Connect/Disconnect controls (`GET /api/strava/connect?format=json`) and automatic first-time historical backfill (`POST /api/strava/backfill`) with live batch progress and Pause/Cancel controls.
- [ ] **Sync Summary Modal (`src/components/SyncSummaryModal.tsx`):**
  - Show newly discovered streets, city `%` delta, newly unlocked badge medallions, and mascot encounters when new activities sync on web.
- [ ] **9:16 Share Cards on Web (`src/components/CityShareModal.tsx`):**
  - Render crisp 1080×1920 Paper Atlas & Dark Field PNG posters using HTML5 Canvas (city boundary, unvisited street grid, explored streets, `%` bar, Explorer Level, `rotas.cc` watermark) with 1-click PNG download and `navigator.share` support.

---

## Guardrails & Verification Checklist (Every Phase)

- **Localization:** Every new user-visible string uses `react-i18next` in **Sentence Case** and is added to all 3 locales (`en-US`, `pt-BR`, `es-ES`) in both `src/i18n/locales/` and `packages/core/src/locales/`.
- **Tests & Quality:** `pnpm run lint`, `pnpm run fmt:check`, `pnpm run typecheck`, `pnpm run test:run`, and `pnpm run build` must all pass cleanly.
- **No Unnecessary Duplication:** Any non-UI logic needed by both web and mobile belongs in `packages/core/src/`.
