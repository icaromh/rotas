<div align="center">
  <img src="public/logo.svg" alt="Rotas logo" width="76" />

  <h1>Rotas</h1>
  <p><strong>Turn your city into a Fog of War map.</strong></p>
  <p>An iOS-first exploration app that clears the fog on every street you walk, run, or ride — with Strava auto-sync, novelty route planning, city completion tracking, and shareable Story cards.</p>

[![Live](https://img.shields.io/badge/web-www.rotas.cc-3F5E45?style=flat-square)](https://www.rotas.cc)
![iOS](https://img.shields.io/badge/iOS-Expo%20SDK%2058%20%2B%20Swift-1C1B18?style=flat-square&logo=apple&logoColor=white)
![Cloudflare](https://img.shields.io/badge/backend-Cloudflare%20Workers%20%2B%20D1-F38020?style=flat-square&logo=cloudflare&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?style=flat-square&logo=typescript&logoColor=white)
![License](https://img.shields.io/badge/license-MIT-66625A?style=flat-square)
</div>

---

## What is Rotas?

**Rotas** is a pocket cartographer and exploration tracker built for runners, cyclists, and urban walkers. Every GPS session — recorded live on your phone, synced automatically from **Strava** (including Apple Watch / Garmin rides), or shared via `.gpx` — clears the **Fog of War** on a 120 Hz map and measures how much of each city you have uncovered.

When you want to explore somewhere new, the built-in **Novelty Planner** routes you through streets you haven't visited yet.

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://www.rotas.cc/api/public/share/nIaJG8bIq_6H4Kqw4cgPF_woEaEbIl1QKZOmIWg7NDE/weekly.svg?theme=dark" />
  <img src="https://www.rotas.cc/api/public/share/nIaJG8bIq_6H4Kqw4cgPF_woEaEbIl1QKZOmIWg7NDE/weekly.svg?theme=paper" alt="Weekly recap card" loading="lazy" />
</picture>
</div>


## Core Features

- **120 Hz Native Fog of War & Live Recording** — Custom Swift tile server (`RotasFogTiles`) renders fog, 2,500+ historical tracks, and city streets smoothly over MapLibre, with a Lock Screen / Dynamic Island Live Activity, live GPS breadcrumb track, and voice turn-by-turn guidance.
- **Strava Auto-Sync & `.gpx` Sharing** — Connect Strava once for automatic background history import and real-time webhook syncing on every new workout, or share any `.gpx`/`.tcx` file directly into Rotas from iOS.
- **Novelty Route Planner** — Generate gap-fill loops, draw custom areas, or build multi-waypoint (`A → B → C`) routes that prioritize unvisited streets and pedestrian alleys.
- **City Progress & Instagram Story Cards** — Track unique street coverage grouped by country and city (powered by Overture Maps), and export clean 9:16 **Paper Atlas** or **Dark Field** city progress cards straight to Instagram Stories.
- **Quests, Mastery Badges & Mascot Encounters** — Daily & weekly quests, tiered mastery progression, and rare street encounters with **Cappuccino** and **Limoncello**.
- **Localized** — Full support for English (`en-US`), Portuguese (`pt-BR`), and Spanish (`es-ES`).

---

## Monorepo Architecture

| Package         | Stack                                                              | Responsibility                                                                            |
| :-------------- | :----------------------------------------------------------------- | :---------------------------------------------------------------------------------------- |
| `apps/mobile`   | Expo SDK 58, React Native, MapLibre, Skia, Swift (`RotasFogTiles`) | Primary iOS app — Live GPS recording, Fog of War, Planner, Progress, Quests & Story cards |
| `worker/`       | Cloudflare Workers, D1 (SQLite), Overture Maps PMTiles             | Auth, activities API, Strava OAuth & webhook, road/city geometry proxy, live tracking     |
| `packages/core` | TypeScript                                                         | Shared domain logic — GPX/TCX parser, novelty router, city coverage math, i18n locales    |
| `src/`          | React 19, Vite 8, Tailwind CSS 4                                   | Companion Web PWA (`www.rotas.cc`), live-track viewer, and shared route links             |

---

## Quick Start

### Prerequisites

- Node.js ≥ 20 and `pnpm` ≥ 11
- Xcode (for iOS mobile builds)

### Install & Run

```bash
git clone https://github.com/icaromh/rotas.git
cd rotas
pnpm install

# Web PWA + Cloudflare Worker locally
pnpm run dev

# Mobile Metro bundler (iOS)
pnpm --filter @rotas/mobile start
```

### Verification & Ops Commands

```bash
pnpm run lint              # oxlint (0 warnings policy)
pnpm run typecheck         # Web + Worker TypeScript check
pnpm --filter @rotas/mobile exec tsc --noEmit
pnpm run test:run          # Unit & component tests (Vitest)
pnpm run test:contract     # Live Cloudflare Worker contract tests
pnpm run deploy            # Build & deploy to Cloudflare Workers
pnpm run ops:dashboard     # Local backend health & quota dashboard
```

---

## Roadmap & Contributing

All planned features — including cross-source deduplication (Strava ↔ Apple Health), Gamification phases, TestFlight / Apple Health, Friends & Rankings, Web parity, and Android porting — are tracked in **[GitHub Issues](https://github.com/icaromh/rotas/issues)**.

1. Pick an open issue (or open one to discuss a new idea).
2. Create a branch (`git checkout -b feat/my-feature`) and keep changes focused.
3. Add user-visible copy to all three locale files (`en-US`, `pt-BR`, `es-ES`) in both `packages/core/src/locales/` and `src/i18n/locales/`.
4. Ensure `pnpm run lint`, `pnpm run typecheck`, and `pnpm run test:run` pass before opening a PR.

---

## Acknowledgements

- [Overture Maps Foundation](https://overturemaps.org/) & [OpenStreetMap](https://www.openstreetmap.org/) for open global road and city boundary data
- [MapLibre](https://maplibre.org/) & [React Native Skia](https://shopify.github.io/react-native-skia/) for native map and canvas rendering
- [Cloudflare Workers & D1](https://workers.cloudflare.com/) for edge hosting and persistence

<div align="center">
  Built by <a href="https://github.com/icaromh">Icaro MH</a>
</div>
