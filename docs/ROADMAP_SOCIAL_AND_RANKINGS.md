# Roadmap: Social, Friends & Friendly Rankings

> **Status:** Planning / Architecture Blueprint (not yet implemented).  
> **Goal:** Add lightweight, privacy-first social motivation—friends, city leaderboards, weekly exploration leagues, and friendly milestones—without turning Rotas into a noisy social network or leaking users' home locations.

---

## 1. Core Design Principles (Privacy-First by Default)

Because Rotas tracks every street a user walks or rides (including right outside their home), **location privacy is non-negotiable**:

1. **Never expose raw GPS tracks or home coordinates to friends by default.**
   - Social profiles and leaderboards only share **aggregated stats**: City completion %, unique km explored, weekly km, active streak, and unlocked badges.
2. **Opt-in visibility tiers** (configurable in Settings → Privacy):
   - `private` _(default)_: Invisible in search; no friend stats shared.
   - `friends_only`: Only mutually accepted friends see your city %, weekly km, streak, and badges.
   - `city_leaderboard`: Also appears on public city rankings (e.g., _"Top Explorers in Barcelona"_) using display name / `@handle` only.
3. **No unrequested public feeds:** Focus on **asynchronous friendly competition** (rankings + milestones), not endless scrolling feeds.

---

## 2. Core Features & User Experience

### A. Friends & Profiles

- **Unique `@handle` + Display Name + Mascot Avatar** (users can unlock custom Siamese cat mascot accessories/frames via badges!).
- **Frictionless Friend Invites:**
  - **Invite Link / QR Code:** Single-use or revocable capability link (`https://www.rotas.cc/add/<token>`) that opens the app directly to accept.
  - **Handle Search:** Exact `@handle` lookup (no scraping email lists).
- **Friend Profile Sheet (native `pageSheet`):**
  - Head-to-head comparison card: _"You vs. Ana in Barcelona: 10.3% vs. 14.8%"_.
  - Shared cities list, current streak, total unique km, and unlocked badges.

### B. Leaderboards & Rankings (Inside the **Progress** Tab)

Add a 3rd pill inside the **Progress** sheet (`Cities` | `Badges` | **`Rankings`**):

1. **Friends Weekly League (Mon–Sun):**
   - Ranks you and your friends by **new unique km explored this week** (so a beginner walking 10 km of brand-new streets can beat a veteran repeating the same 50 km commute!).
   - Resets every Monday at `00:00 UTC` with a weekly podium summary.
2. **City Rankings (Friends + Optional City-Wide):**
   - Tap any city (e.g., **Barcelona**, **Lisboa**, **Porto Alegre**) to see who among your friends has explored the highest `%` of that city.
   - **"City Crown / Mayor" badge:** Awarded to the #1 friend in each city (friendly motivation to reclaim the crown!).
3. **Streak Leaderboard:**
   - Ranks active daily streaks among friends to encourage consistency.

### C. Optional Future Delight (Phase 3)

- **Side-by-Side Fog Compare (Privacy-Safe):** View a blurred/low-zoom neighborhood-level coverage comparison (_"Districts you've explored that your friend hasn't"_) without revealing exact street-level start/end points.
- **Group Route Sharing:** One-tap _"Send planned route to friend"_ directly in-app (instead of only external share links).

---

## 3. Data Model (D1 / Postgres)

```sql
-- 1. Public handle & privacy settings on users
ALTER TABLE users ADD COLUMN handle TEXT UNIQUE;
ALTER TABLE users ADD COLUMN avatar_id TEXT DEFAULT 'cat-default';
ALTER TABLE users ADD COLUMN privacy_mode TEXT NOT NULL DEFAULT 'friends_only';

-- 2. Mutual friendships
CREATE TABLE friendships (
  user_id TEXT NOT NULL,
  friend_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'blocked')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, friend_id)
);
CREATE INDEX idx_friendships_friend ON friendships (friend_id, status);

-- 3. Unguessable friend invite links (256-bit token hashed with SHA-256)
CREATE TABLE friend_invites (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 5,
  uses_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 4. Lightweight denormalized leaderboard stats (updated on activity sync)
CREATE TABLE user_social_stats (
  user_id TEXT PRIMARY KEY,
  week_key TEXT NOT NULL,          -- e.g. '2026-W52'
  weekly_km REAL NOT NULL DEFAULT 0,
  total_km REAL NOT NULL DEFAULT 0,
  current_streak INTEGER NOT NULL DEFAULT 0,
  cities_count INTEGER NOT NULL DEFAULT 0,
  badges_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

> **Why denormalize `user_social_stats`?**  
> Reading a friends leaderboard for 50 friends becomes a single `< 5 ms` indexed `JOIN` (`friendships` + `user_social_stats` + `user_division_progress`) — never touching raw `activities` or `coordinates_json`!

---

## 4. API Endpoints (All Authenticated, Strict Isolation)

| Endpoint                                | Method                  | Purpose                                                                             |
| :-------------------------------------- | :---------------------- | :---------------------------------------------------------------------------------- |
| `/api/social/profile`                   | `GET`, `PATCH`          | Set `@handle`, `avatar_id`, and `privacy_mode`.                                     |
| `/api/social/invite`                    | `POST`                  | Create a revocable 256-bit friend invite link (`https://www.rotas.cc/add/<token>`). |
| `/api/social/friends`                   | `GET`, `POST`, `DELETE` | List accepted/pending friends, accept/decline requests, unfriend/block.             |
| `/api/social/rankings/weekly`           | `GET`                   | Friends weekly km & streak leaderboard (current `week_key`).                        |
| `/api/social/rankings/city/:divisionId` | `GET`                   | Friends (and optional city-wide) completion `%` ranking for a specific city.        |

---

## 5. Phased Implementation Plan

- **Phase 1 — Profiles & Friend Graph (~2–3 days):**
  - DB migration (`handle`, `privacy_mode`, `friendships`, `friend_invites`, `user_social_stats`).
  - Handle setup in Settings + shareable QR/invite link + pending friend request accept/decline UI.
- **Phase 2 — Rankings Tab in Progress (~2 days):**
  - Add `Rankings` pill inside `Progress` (`Cities` | `Badges` | `Rankings`).
  - Weekly Friends League + Per-City Friend Rankings + Head-to-Head Friend Profile sheet.
- **Phase 3 — City Crowns & Push Notifications (~2 days, requires paid Apple Developer account for APNs):**
  - Notify when a friend passes you in a city or accepts your invite.
  - Unlockable Siamese cat mascot avatars tied to milestone badges.
