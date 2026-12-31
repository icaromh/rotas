# Agent Guide: Code Quality, React Hooks & UX Standards

Shared conventions and hard-won lessons across the Rotas monorepo (`src/` Web PWA, `worker/` Cloudflare Worker, `packages/core/`, and `apps/mobile/`).

---

## 1. Linting, Formatting & Pre-Commit Checks

- **Tools:** `oxlint` + `oxfmt` (replaced ESLint/Prettier for speed), enforced automatically via `.husky/pre-commit` + `lint-staged`.
- **Before every commit**, verify:
  ```bash
  pnpm --filter @rotas/core exec tsc --noEmit && \
  pnpm --filter @rotas/mobile exec tsc --noEmit && \
  pnpm run lint
  ```
- Do not bypass pre-commit hooks (`--no-verify`).

---

## 2. React `useEffect` & State Management Guardrails

Lessons from auditing and fixing real crashes/loops in Rotas:

1. **Never put unstable inline callbacks in `useEffect` dependencies:**
   - Passing `onPositionChange={(pos) => ...}` directly into a child `useEffect([..., onPositionChange])` causes infinite render loops and crashes (e.g., `RoutePreviewPlayer`). Store callbacks in a ref (`onPositionChangeRef.current = onPositionChange`) and read the ref inside effects.
2. **Always clean up async effects & animation frames:**
   - Use a `let cancelled = false` guard for async fetches and cancel `requestAnimationFrame`, `setInterval`, and native listeners in the cleanup function.
3. **Avoid high-frequency `setState` in heavy subtrees:**
   - Keep 60 fps updates (GPS camera pan, route preview dot) in imperative refs or `Animated.Value`s. Throttle React UI text/scrubber state updates to ~15 fps (`66ms`).
4. **Never leave duplicate `GeoJSONSource` IDs:**
   - MapLibre silently drops or glitches when two `<GeoJSONSource>` components share an `id` (e.g., `completed-route`).

---

## 3. Product & UX Standards

1. **Sentence case everywhere:**
   - Capitalize only the first letter of labels, buttons, and headings (e.g., `"Navigate live"`, `"Fog of war"`, `"Gap fill"`), never Title Case (`"Navigate Live"`).
2. **Immediate async feedback:**
   - Every button that triggers an async operation (login, route planning, syncing, saving, refreshing) must immediately display a loading indicator and prevent double-taps.
3. **Localization (`react-i18next`):**
   - Never hardcode user-visible strings in web or mobile components. Always add keys to all three locales (`en-US.json`, `pt-BR.json`, `es-ES.json`) and keep web + mobile dictionaries in sync.
4. **Fog of War visual hierarchy:**
   - When Fog of War is enabled, keep the basemap minimal (hide house numbers and cluttering bike-lane lines; keep street names legible).
   - Use high-contrast dark slate clouds over warm cream cleared streets.
   - Routes, directional arrows, A/B pins, drawn areas, Gap Fill rings, and the live GPS marker/chevron must always render **above** the clouds.
5. **Planner & Live (Record) ergonomics:**
   - Persist the user's selected sport (`walk` / `bike`) as their default across sessions.
   - Provide a GPS recenter button on both Planner and Live (even when not actively recording).
   - In Live mode: label the action **"Record"** (not "Start Live"), keep the bottom tab bar visible until recording starts, tilt ~45° with the user cursor in the lower third above the Stop bar, render a rotated blue navigation chevron when following a planned route, show a confirmation summary sheet on Stop before saving, and support GPX export (for Strava).
6. **Analytics:**
   - Show **cities only** (exclude comarca/county-level divisions like Barcelonès).
   - Hide noisy basemap city labels, app logo, and raw paths on the Analytics map.
   - Cache city polygons/coverage locally for instant load; fetch individual street geometries on click.

---

## 4. Cloudflare Worker CPU, D1 & Observability Guardrails

Lessons from live Cloudflare Workers Observability telemetry (`pnpm run ops:report` / `pnpm run ops:dashboard`) that caught `exceededCpu` (HTTP 503) failures and D1 quota burn:

1. **Never call unbounded `GET /api/activities` (Web or Mobile):**
   - Fetching all 2,500+ user activities (11+ MB) in a single Worker request takes **124–132 ms of Worker CPU**, triggering HTTP 503 (`exceededCpu`) on Cloudflare Free Tier (10 ms cap) and risking OOM/timeouts at scale.
   - Both Web (`src/api/auth.ts`) and Mobile (`apps/mobile/src/api/client.ts`) MUST fetch the lightweight manifest via `GET /api/activities?ids_only=1` (index-only scan via `idx_activities_user_started` / `idx_activities_user_created`, optional `&since=<ISO>`) and download payloads in bounded batches of 40 via `POST /api/activities/batch`.
2. **Compact D1 storage & no-op write prevention:**
   - Store new activity tracks via `worker/polyline.ts` (`poly5:` prefix, 5–8× smaller than raw JSON) and always read through `decodeStoredCoordinates()` for backward compatibility with legacy JSON rows.
   - Guard `ON CONFLICT DO UPDATE` statements with a `WHERE` diff check (e.g., `/api/activities`, `/api/coverage`) or use `ON CONFLICT DO NOTHING` for historical imports (`/api/strava/backfill`) so unchanged rows never rewrite table pages + indexes.
   - Keep the short-TTL (30s) in-isolate session cache in `worker/auth.ts` (invalidated on `/api/auth/logout`) to eliminate redundant `sessions JOIN users` D1 reads during bursty batch syncs.
3. **Keep `POST /api/roads` PMTiles decoding lean:**
   - On cold edge-cache misses, decoding up to 36 z14 Overture PMTiles tiles can spike Worker CPU (`50+ ms`).
   - In `worker/overture.ts`, always filter by MVT feature type (`feature.type === 2`) and `matchesRoadFilter()` **before** loading geometry, project coordinates directly from `feature.loadGeometry()` (never `feature.toGeoJSON()` in the road hot path), skip geometries outside the requested `bbox`, and use numeric node-deduplication keys instead of per-vertex `.toFixed()` string interpolation.
4. **Local observability token naming (`ROTAS_CF_OPS_TOKEN`):**
   - Wrangler 4 automatically loads `.env.local`. Never name the read-only Cloudflare Analytics/Observability token `CLOUDFLARE_API_TOKEN` in `.env.local`, or it will override Wrangler's OAuth session and break `wrangler d1` and `wrangler deploy`. Always store it as `ROTAS_CF_OPS_TOKEN` in `.env.local`.
