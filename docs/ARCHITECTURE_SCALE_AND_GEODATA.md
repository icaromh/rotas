# Rotas Architecture: Geospatial Boundaries & Scalability Analysis

> **Scope:** Evaluates our current city-boundary filtering approach against a dedicated geospatial database, and provides a back-of-the-envelope capacity & cost model from **Free Tier → 100,000 MAU** across every layer of the stack.

---

## 1. City Boundaries: Overture Vector Tiles vs. Geospatial Database (PostGIS)

### Current Approach (Stateless Worker + Overture `divisions.pmtiles`)

Today, `worker/overture.ts` reads Overture Maps `divisions.pmtiles` on the fly at zoom 10 and applies:

- Country-specific subtype rules (e.g., `PT` uses `county` for municipalities while `ES`/`BR`/`AT` use `locality`/`localadmin`).
- Geometric containment filtering (dropping any polygon whose boundary encloses another smaller municipality, such as Catalonia's _comarcas_ `Barcelonès` or `Vallès Occidental`).

**Honest verdict:**

- **Strengths:** `$0/month`, zero infrastructure to maintain, global coverage out of the box, 1 ms edge-cached responses.
- **Weaknesses:** Fragile country edge cases accumulate over time (Portugal _freguesias_, Spain _comarcas_, France _arrondissements_, UK _civil parishes_, US _CDPs_). Every new country risks leaking sub-districts or regional wrappers.

### Recommended Evolution (When Reaching ~500+ Users): PostGIS City Catalog

Replace ad-hoc tile filtering with a **curated, read-only PostGIS `cities` table** (e.g., on Supabase Postgres or Neon, or a pre-built static SQLite/R-Tree index on Cloudflare R2):

- **Source data:** One-time import of global **canonical municipalities** from OpenStreetMap `admin_level` mapping per country (e.g., `ES=8`, `PT=7`, `BR=8`, `AT=8`, `HR=7`, `US=8`, `FR=8`) or **GADM / GeoNames + OSM** (~120,000 world cities, ~250 MB compressed).
- **Schema:**
  ```sql
  CREATE TABLE cities (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    country_code CHAR(2) NOT NULL,
    admin_level SMALLINT NOT NULL,
    area_km2 REAL NOT NULL,
    bbox_w REAL, bbox_s REAL, bbox_e REAL, bbox_n REAL,
    geom GEOMETRY(MultiPolygon, 4326) NOT NULL
  );
  CREATE INDEX cities_geom_gist ON cities USING GIST (geom);
  ```
- **Query:** Discovering every city touched by a user's 2,000 activities becomes **one 15 ms spatial query**:
  ```sql
  SELECT id, name, country_code, ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, 0.0002))
  FROM cities
  WHERE ST_Intersects(geom, ST_Collect(ARRAY[...sampled_points...]));
  ```
- **Result:** Zero country heuristics in code, zero _comarcas_, zero _freguesias_, instant country grouping, and deterministic global accuracy.

---

## 2. Back-of-the-Envelope Scalability & Cost Analysis

### Usage Assumptions per Monthly Active User (MAU)

- **Active sessions:** ~12 app opens/month, ~6 recorded or imported activities/month.
- **Storage:** Average user has ~60 activities (~1.5 MB raw coords); power users (like 2,000 routes) have ~40–60 MB raw coords.
- **API calls/user/month:** ~40 API calls (auth refresh, delta sync, 4–8 route plans, 10–20 cached road/city tile lookups).
- **Map tile loads/user/month:** ~1,500 vector basemap tiles (cached on-device by MapLibre).

### Layer-by-Layer Bottlenecks & Scaling Path

| Layer                                 | Today (Free Tier)                                          | First Bottleneck                                                                                                                         | Scaling Solution                                                                                                                                                                             | Est. Cost at 10k MAU | Est. Cost at 100k MAU           |
| :------------------------------------ | :--------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------- | :------------------------------ |
| **Fog of War & Activity Track Tiles** | 100% on-device Swift (`RotasFogTiles` 120 Hz + disk cache) | **None** (zero server load!)                                                                                                             | Already infinitely scalable — `$0/user` forever.                                                                                                                                             | **$0**               | **$0**                          |
| **Address Search**                    | 100% on-device Apple `MKLocalSearch` (iOS)                 | Android (when added)                                                                                                                     | Use Photon / Pelias self-hosted or Mapbox Geocoding for Android only.                                                                                                                        | **$0** (iOS)         | **$0** (iOS)                    |
| **Basemap Vector Tiles**              | OpenFreeMap (free public CDN)                              | Fair-use throttling around ~2–5k MAU                                                                                                     | Host **Protomaps PMTiles** (~120 GB planet) on **Cloudflare R2** (`$0.015/GB`, **$0 egress**!).                                                                                              | **~$2/mo** (R2)      | **~$2/mo** (R2)                 |
| **Cloudflare Workers**                | Free: 100k req/day, 10 ms CPU                              | Exceeded at ~1,500 MAU or heavy `/api/plan` LP solves                                                                                    | **Workers Paid ($5/mo)**: 10M req/mo + 30s CPU; `$0.30` per extra 1M req.                                                                                                                    | **~$5/mo**           | **~$20/mo**                     |
| **Activity Storage (D1 vs R2)**       | Cloudflare D1 Free: 5 GB storage, 100k writes/day          | **#1 storage bottleneck!** 5 GB fills up at ~100–300 heavy users (or ~2,500 avg users) because `coordinates_json` is stored in SQL rows. | **Move raw `coordinates_json` blobs to Cloudflare R2** (`$0.015/GB`, compressed polyline/gzip = 5× smaller!). Keep only tiny metadata rows (`id, name, sport, bbox, r2_key`) in D1/Postgres. | **~$5/mo** (D1 + R2) | **~$25/mo** (D1 + R2)           |
| **Route Planner (`/api/plan`)**       | Runs LP solver inside Cloudflare Worker                    | High CPU spikes if many concurrent 15–20 km solves hit at once (~5–10k MAU)                                                              | Keep edge caching for road graphs; above 10k MAU, move LP solver to a tiny **Rust/Node container** (Fly.io or Cloudflare Containers).                                                        | **$0** (in Worker)   | **~$15–30/mo**                  |
| **Overture Maps S3 PMTiles**          | Public S3 + 7–30 day Cloudflare Edge Cache                 | Edge cache hit rate is >95% in cities; S3 egress is free for us, only risk is upstream rate limits at huge scale.                        | Mirror regional PMTiles extracts to our own R2 bucket if ever needed.                                                                                                                        | **$0**               | **~$5/mo** (optional R2 mirror) |
| **City Coverage / Progress**          | Computed on-device via chunked cached `/api/roads`         | Works at `$0` server CPU; only city boundary discovery needs PostGIS for clean global accuracy.                                          | Add small **PostGIS `cities` catalog** (Supabase/Neon) for 15 ms city lookup; keep street-matching on-device (or async queue).                                                               | **~$0–25/mo**        | **~$25–50/mo**                  |

---

### Summary: Estimated Monthly Infrastructure Cost by Scale

| Scale                     | Realistic Monthly Infra Cost | Key Architectural Upgrade Needed                                                                                                            |
| :------------------------ | :--------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------ |
| **0 – 500 MAU** _(Today)_ | **$0 / mo**                  | Free tier handles everything comfortably once `recompute` runs on-device.                                                                   |
| **500 – 2,500 MAU**       | **~$5 – $10 / mo**           | Upgrade to **Cloudflare Workers Paid ($5/mo)** + move activity coordinate blobs from D1 to **R2** (gzipped polylines).                      |
| **2,500 – 10,000 MAU**    | **~$15 – $40 / mo**          | Self-host **Protomaps planet PMTiles** on R2 (~$2/mo, zero egress) + add **PostGIS `cities` catalog** for clean global city boundaries.     |
| **10,000 – 100,000 MAU**  | **~$90 – $150 / mo**         | Dedicated container for `/api/plan` LP solver + Cloudflare Queue for async social/leaderboard aggregation + R2 mirror of Overture extracts. |

**Key takeaway:** Because Rotas renders **Fog of War**, **Activity Tracks**, **Address Search**, and **City Street Matching** natively on-device, your per-user server cost is **~10–20× cheaper** than traditional map/fitness apps (like Strava or Fog of World cloud renderers). Even at **100,000 MAU**, total infrastructure stays around **~$100–150/month (~$0.0015 per user/month)**.
