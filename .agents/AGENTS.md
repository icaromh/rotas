# Rotas Workspace Rules

- **English Language Requirement**: Regardless of the language used by the user, you (the agent) MUST ALWAYS respond in English.

- **No Unsolicited Mobile Builds**: Do NOT run `xcodebuild`, install, or launch the iOS/mobile app (on Simulator or physical device) unless the user explicitly asks you to build or run it.

- **Changelog Requirement**: For each newly finished feature, you (the agent) must always update the `CHANGELOG.md` file, documenting the functionality before completing the task.

- **Regression Test Requirement**: Whenever a bug or unexpected error is discovered and fixed, ALWAYS add a targeted automated regression test (unit test in `tests/*.test.ts` and/or live contract test in `tests/backend.contract.test.ts`) that reproduces the failure condition and verifies the fix so the bug can never regress in future changes.

- **Versioning Requirement**: Whenever you update `CHANGELOG.md` with a new feature or fix and commit directly to `main`, you must also release a new version via the command `pnpm version <major|minor|patch> -m "..."` respecting Semantic Versioning (SemVer), and then push with tags (`git push origin main --tags`). If the work is bundled in a PR (Pull Request), this changelog update and version bump process must also be part of the PR flow before integrating it.

- **Mandatory PR Performance Review Gate**: Whenever a Pull Request is opened (`gh pr create`) — and always before merging any PR into `main` — you MUST activate the `pr-performance-reviewer` skill (`.agents/skills/pr-performance-reviewer/SKILL.md`) to invoke an independent read-only `pr-performance-reviewer` subagent on the PR diff. Do NOT merge any PR until the reviewer returns `APPROVED_FOR_MERGE` with its Proof of Safety checklist, and post that review summary as a comment on the PR (`gh pr comment`).

- **Localization Requirement**: When creating or modifying features with user-visible text, you must always extract and use localized strings (i18n) through the `react-i18next` library. All keys must be registered in the dictionary files in `src/i18n/locales/` (`en-US.json`, `pt-BR.json`, and `es-ES.json`). NEVER use hardcoded strings directly in the components. ALWAYS translate the texts; we cannot send a product to production with broken or half-finished languages.

- **Database Migrations Requirement**: Any and all changes to the database (new tables, columns, functions, etc.) MUST ALWAYS follow the Supabase migrations standard. You must always create a new `.sql` file with a timestamp (format `YYYYMMDDHHMMSS_migration_name.sql`) in the `supabase/migrations/` folder documenting the change, and NEVER alter schemas directly via loose commands or overwriting old files. To apply migrations in production or linked environments, use the `pnpm run db:push` or `pnpm run db:migrate` scripts.

- **Local Troubleshooting Requirement**: When helping to debug stuck queues (pgmq) or permission issues (such as 42501 errors in local tables) during local development with Supabase, recommend and use the command `npx supabase db reset`. This clears defective database states and ensures the clean re-application of permissions and migrations, which usually resolves background execution failures.

## Engineering Guides & Critical Guardrails

Before working on mobile iOS, maps/Skia, React hooks, mascot assets, or UI copy, read the detailed guides:

- `docs/AGENT_GUIDE_MOBILE_IOS.md` — Expo SDK 58 / iOS Release builds under pnpm, native 120 Hz Fog of War tiles (`RotasFogTiles`), MapLibre Fabric layering, Overture Maps + contract tests, deploying to `IcoPhone`, and iOS Simulator Debug builds + screenshot capture.
- `docs/AGENT_GUIDE_NATIVE_UI_AND_STYLE.md` — Native-first iOS UI rules (no fake drag handles/JS mimics), Liquid Glass `NativeTabs` & `GlassSurface` safe insets, contrast over Fog of War, and brand design tokens.
- `docs/AGENT_GUIDE_CODE_QUALITY_AND_UX.md` — `oxlint`/`oxfmt` pre-commit checks, `useEffect` safety rules, Sentence Case copy, async button feedback, Fog of War hierarchy, Live/Record, and Analytics standards.
- `docs/AGENT_GUIDE_MASCOT.md` — Visual Bible, prompt templates, React Native/Expo animation specs, and QA checklist for the official rotas.cc Siamese cat mascot.

Top non-negotiable gotchas:

- **Native-first UI (no fake affordances):** Always prefer real native iOS components (`NativeTabs`, `GlassView`, native `Modal` sheets with `KeyboardAvoidingView`, `Share`, `Alert`, `Haptics`) over custom JS mimics — never render a non-draggable grabber handle on a fixed bottom container.
- **Liquid Glass tab bar & keyboard insets:** Set `paddingBottom: 120` on scrollable tab screens (`Settings`, `Analytics`) so content clears the floating `NativeTabs` bar, position map docks at `bottom: 98`, and wrap every modal with a `TextInput` in `KeyboardAvoidingView` + `ScrollView`.
- **Singleton `RotasFogTiles` guard:** Never call `setFogActivities` / `setFogLiveState` from a `<RotasMap>` where `!fogEnabled || isAnalyticsMode` (or Analytics's `activities=[]` wipes historical fog during Live recording), and use a unique `fogGen` source/layer ID on `RasterSource` updates.
- **MapLibre Fabric layer safety:** Never dynamically unmount/remount `<Layer>` children inside an existing `<GeoJSONSource>` (toggle `layout.visibility` instead), and always use symmetric `fitBounds` padding so preview dots stay aligned.
- **Canonical API URL:** Always use `https://www.rotas.cc` (never `https://rotas.cc`, whose 308 redirect causes iOS to strip `Authorization` headers).
- **Skia Metal offscreen images:** Always call `snapshot.makeNonTextureImage()` after `Skia.Surface.MakeOffscreen().makeImageSnapshot()` or `<SkiaImage>` renders transparent on iOS.
- **Sentence case, i18n & async feedback:** Use sentence case for all UI text (no Title Case), add keys to all 3 locales (`en-US`, `pt-BR`, `es-ES`) in both `src/i18n/locales/` and `packages/core/src/locales/`, and show immediate loading/disabled states on all async buttons.
- **Unguessable share links & contract tests:** Public capability links (e.g., Live Tracking) must use 256-bit CSPRNG tokens hashed with SHA-256 at rest + `no-store`/`no-referrer`/`noindex` headers; run `pnpm run test:contract` after Worker deploys.
- **Scale & OOM guardrails (2,000+ routes / large cities):** Never pass all user activities into a MapLibre `GeoJSONSource` on iOS (use native 120 Hz `/tracks/{z}/{x}/{y}.png` tiles in `RotasFogTiles`), never retain or persist `coveredSegments`/`uncoveredSegments` in SQLite or multi-city React state (`collectSegments = false` during discovery, cap `uncoveredSegments` when viewing a single city), always convert GeoJSON `[lng, lat]` → `[lat, lng]` before `buildActivitySegmentGrid`, and never run unbounded multi-city PBF loops inside a single Cloudflare Worker request. Keep `tests/oomGuardrails.test.ts` green.
- **Cloudflare Worker CPU & D1 guardrails:** Never call unbounded `GET /api/activities` from Web or Mobile — always use `GET /api/activities?ids_only=1` + batched `POST /api/activities/batch` (40 IDs/batch) or the Worker hits `exceededCpu` (HTTP 503) at 2,000+ routes. Always read/write `activities.coordinates_json` via `worker/polyline.ts` (`poly5:` prefix, legacy-JSON compatible), guard `ON CONFLICT DO UPDATE` with `WHERE` (or `DO NOTHING` for historical backfill) to avoid D1 write amplification, keep `worker/overture.ts` PMTiles loops allocation-free (direct `loadGeometry()` pixel projection + numeric node keys, no `toGeoJSON()`), and store the read-only ops telemetry token as `ROTAS_CF_OPS_TOKEN` in `.env.local` (never `CLOUDFLARE_API_TOKEN`, which hijacks Wrangler 4 OAuth). See `docs/AGENT_GUIDE_CODE_QUALITY_AND_UX.md` §4.
