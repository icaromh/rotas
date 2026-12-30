# Rotas Gamification, Progression & Lore Design Bible

> **Status:** Audit & Design Blueprint  
> **Scope:** Complete audit of the existing mobile gamification system, Game Dev / RPG progression analysis, proposed unified XP economy, worldbuilding/lore, and interactive UX specification for achievement, quest, and companion explanations.  
> **Related Docs:** [AGENT_GUIDE_MASCOT.md](./AGENT_GUIDE_MASCOT.md) · [ROADMAP_SOCIAL_AND_RANKINGS.md](./ROADMAP_SOCIAL_AND_RANKINGS.md) · [ROADMAP_FUTURE_IDEAS.md](./ROADMAP_FUTURE_IDEAS.md)

---

## 1. Executive Summary

Rotas already has the core building blocks of an exploration RPG: **Fog of War**, **7 multi-tier Mastery Tracks**, **Daily & Weekly Quests**, and **Cat Companion Encounters** (_Cappuccino_ and _Limoncello_).

However, an audit of the current implementation reveals **two core gaps** that hold back clarity and long-term player engagement:

1. **Opaque & Unbalanced Progression Math:**
   - The Explorer Level is currently a confusing hybrid (`sum(masteryBadgeLevels) + floor(questXp / 100)`), while the progress bar _only_ reflects `questXp % 100`.
   - Quest XP uses a **flat linear curve (`100 XP` per level forever)** while paying up to **1,585 XP/week (~15.8 levels/week)**. Claiming quests for 9 days awards the same number of levels (+20) as walking **40,075 km around the Earth**.
   - Core exploration actions (clearing new Fog of War streets, finishing a walk/ride, or discovering a cat) award **0 direct XP** to the bar.
2. **Missing Explanations & Interactive Discoverability:**
   - Badges, quests, companion coins, and the Explorer Level banner display **only titles and raw numbers**—with no short explanatory subtitles underneath, no "how to earn" guidance, no tier roadmap when tapping a badge, and no tap interaction on companion coins or the XP banner.

This document establishes a **transparent, RPG-grade progression system** and a **clear, story-driven explanation layer** so every user immediately understands _what_ they are earning, _why_ it matters, and _what_ to explore next.

---

## 2. Current System Audit (As-Is)

All current gamification logic lives in `apps/mobile/` (the Web PWA in `src/` does not yet expose quests, badges, or encounters):

| Subsystem                                | Source File                                            | Persistence                                                                                        |
| :--------------------------------------- | :----------------------------------------------------- | :------------------------------------------------------------------------------------------------- |
| Mastery Tracks & Explorer Level          | `apps/mobile/src/utils/achievements.ts`                | Computed on the fly from `activities`, `cities`, `catEncounters`                                   |
| Daily & Weekly Quests + XP               | `apps/mobile/src/utils/quests.ts`                      | Local SQLite prefs only (`questXp`, `claimedQuests` in `useMobileStore.ts`) — **not cloud-synced** |
| Cat Encounters (Cappuccino & Limoncello) | `apps/mobile/src/utils/catEncounters.ts`               | Local SQLite `cat_encounters` table                                                                |
| Quests & Badges Sheet                    | `apps/mobile/src/components/QuestsAndBadgesModal.tsx`  | UI only                                                                                            |
| Badge Inspection & Celebration           | `apps/mobile/src/components/BadgeCelebrationModal.tsx` | UI only                                                                                            |
| Cat Encounter Reveal                     | `apps/mobile/src/components/CatEncounterModal.tsx`     | UI only                                                                                            |

### 2.1 Current Global Explorer Level Formula

In `QuestsAndBadgesModal.tsx` and `achievements.ts`:

```ts
explorerLevel     = sum(badge.level for all 7 mastery tracks) // 0..90
bonusLevels       = Math.floor(questXp / 100)                 // flat 100 XP/level forever
effectiveLevel    = explorerLevel + bonusLevels
effectiveMaxLevel = Math.max(90, effectiveLevel)              // breaks X/90 once > 90
xpBarProgress     = (questXp % 100) / 100                     // ONLY moves when claiming quests
```

### 2.2 Current XP Sources (What Gives XP vs. What Does Not)

| Action / Quest                                   | Scope     | Requirement                   |      Current XP       |  Moves XP Bar?   |
| :----------------------------------------------- | :-------- | :---------------------------- | :-------------------: | :--------------: |
| Log 1 session (`daily_session`)                  | Daily     | 1 activity today              |      **+30 XP**       |  Only on Claim   |
| Keep your streak alive (`daily_streak`)          | Daily     | Active today with streak > 0  |      **+25 XP**       |  Only on Claim   |
| Cover 3 km today (`daily_distance`)              | Daily     | 3 km total today              |      **+40 XP**       |  Only on Claim   |
| Explore 500 m new streets (`daily_new_streets`)  | Daily     | 500 m uncovered streets today |      **+50 XP**       |  Only on Claim   |
| _Daily Subtotal_                                 | _Daily_   | _Resets 00:00 local_          |  _**145 XP / day**_   |                  |
| Spot a mascot companion (`weekly_cat`)           | Weekly    | Find 1 cat this week          |      **+100 XP**      |  Only on Claim   |
| Complete 5 active days (`weekly_active_days`)    | Weekly    | 5 distinct active days        |      **+120 XP**      |  Only on Claim   |
| Cover 25 km total (`weekly_distance`)            | Weekly    | 25 km total this week         |      **+150 XP**      |  Only on Claim   |
| Discover 2 km new streets (`weekly_new_streets`) | Weekly    | 2 km uncovered streets        |      **+200 XP**      |  Only on Claim   |
| _Weekly Subtotal_                                | _Weekly_  | _Resets Mon 00:00 local_      |  _**570 XP / week**_  |                  |
| Clearing new Fog of War streets (direct)         | Passive   | Any new street explored       |       **0 XP**        |        No        |
| Recording / importing an activity (direct)       | Passive   | Any distance                  |       **0 XP**        |        No        |
| Discovering Cappuccino / Limoncello (direct)     | Encounter | Walk within 45 m while live   |       **0 XP**        |        No        |
| Leveling up a Mastery Track                      | Milestone | Cross threshold               | **+1 Level directly** | No (jumps level) |

> **Inflation check:** Maximum weekly quest XP is `(7 × 145) + 570 = 1,585 XP/week`. At a flat `100 XP/level`, a consistent user gains **15.85 levels per week (~824 levels/year)**.

### 2.3 Current Mastery Tracks (7 Tracks, 90 Total Levels)

Tier colors are assigned by `ratio = level / maxLevel`: `0` = Locked, `≤ 0.25` = Bronze, `≤ 0.50` = Silver, `≤ 0.75` = Gold, `< 1.00` = Platinum, `= 1.00` = Legend.

| Track (`id`)                        | Levels | Metric                                   | Thresholds                                                                                             |
| :---------------------------------- | :----: | :--------------------------------------- | :----------------------------------------------------------------------------------------------------- |
| **Distance** (`distance`)           |   20   | Lifetime total km                        | `10, 25, 50, 100, 200, 350, 500, 750, 1k, 1.5k, 2.5k, 4k, 6k, 10k, 15k, 20k, 25k, 30k, 35k, 40,075 km` |
| **Daily streak** (`streak`)         |   12   | `max(current, longest)` consecutive days | `1, 3, 7, 14, 30, 60, 100, 150, 200, 275, 365, 500 days`                                               |
| **City conqueror** (`city_mastery`) |   12   | Highest single-city completion `%`       | `5, 10, 15, 25, 35, 50, 60, 70, 80, 90, 95, 100%`                                                      |
| **Cities explored** (`cities`)      |   12   | Valid cities visited                     | `1, 3, 5, 10, 15, 25, 40, 60, 100, 150, 250, 500`                                                      |
| **World traveler** (`countries`)    |   12   | Distinct ISO countries visited           | `1, 2, 5, 10, 15, 25, 40, 60, 100, 140, 175, 195`                                                      |
| **Sessions** (`activities`)         |   12   | Total logged/imported activities         | `1, 5, 15, 30, 50, 100, 250, 500, 1k, 2k, 3.5k, 5k`                                                    |
| **Cat spotter** (`encounters`)      |   10   | Total cat encounters collected           | `1, 3, 5, 10, 15, 25, 40, 60, 100, 150`                                                                |

### 2.4 Critical Game Design Flaws Diagnosed

1. **Flat Linear Curve Inflation:** `100 XP/level` forever violates core RPG pacing. Early levels feel fine, but by week 2, levels lose all prestige and meaning.
2. **Broken Dual-Currency Hybrid:** Adding `masteryLevels + floor(questXp / 100)` means two completely different currencies share one number, while the progress bar only tracks one of them, and the `X/90` denominator silently breaks into `91/91`, `120/120`, etc.
3. **Core Loop Disconnected from XP:** Rotas's magic is **clearing Fog of War** and **finding cats in the real world**. Neither action directly awards XP when it happens—only indirectly if a quest happens to be unclaimed.
4. **Quest Redundancy:** `daily_session` (+30 XP) and `daily_streak` (+25 XP) both trigger simultaneously on the first activity of the day, granting 55 XP for a single 100 m walk.
5. **Walk/Run vs. Cycling Imbalance:** A cyclist covers 25 km in ~1 hour; a walker needs ~5 hours. Without a sport effort multiplier, distance-based quests and XP heavily skew toward cyclists.
6. **Large-City First-Milestone Wall:** `city_mastery` starts at **5%**. In a large city like Barcelona, Lisbon, or São Paulo (1,500–3,000+ km of streets), reaching Lv.1 (5%) requires 75–150 km of _unique_ streets—months of walking before seeing even Bronze Lv.1!
7. **Daily Streak Burnout Risk:** Pure daily streaks without rest-day protection or Weekly Streaks create "Black Hat" guilt when a user rests, travels, or recovers from injury.
8. **Local-Only XP Storage:** `questXp` and `claimedQuests` live only in local SQLite prefs (`savePref`). Reinstalling or switching devices wipes Quest XP while Mastery levels recompute from synced activities.
9. **Orphaned Locale Keys:** `packages/core/src/locales/*.json` still contains 16 unused legacy keys under `progress.badges.*` (`first_steps`, `world_circumference`, `multisport`, etc.) that are no longer rendered.

---

## 3. Game Dev & Behavioral Psychology Foundation

To design a progression system that is **neither too easy nor too hard** and sustains multi-year retention, we ground Rotas in three established frameworks:

### 3.1 Self-Determination Theory (SDT) — Intrinsic Motivation

Fitness & exploration apps retain users long-term when they satisfy three psychological needs rather than relying solely on extrinsic points:

- **Autonomy:** Let users choose _how_ to explore (walk, run, bike, short daily loops vs. weekend adventures) without punishing rest days.
- **Competence:** Make mastery visible at multiple time scales—micro (clearing a single unvisited block), meso (leveling up a Mastery Track or Explorer Rank), and macro (conquering a city or reaching Lv.50).
- **Relatedness:** Connect personal exploration to friends and local communities (Weekly Friends League, City Crowns, and companion moments with Cappuccino & Limoncello).

### 3.2 Octalysis Framework — Balancing White Hat & Black Hat Drives

| Core Drive                          |  Hat  | How Rotas Should Use It                                                                  | Guardrail                                                                                            |
| :---------------------------------- | :---: | :--------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------- |
| **1. Epic Meaning**                 | White | _"Unveil the world, one street at a time"_ — personal cartography atlas.                 | Keep lore warm, grounded, and non-intrusive.                                                         |
| **2. Development & Accomplishment** | White | Unified polynomial XP bar, Explorer Ranks, 7 Mastery Tracks with visible tier roadmaps.  | Never inflate levels with flat linear XP.                                                            |
| **3. Empowerment & Feedback**       | White | Novelty Route Planner + immediate post-activity XP & new-street breakdown.               | Always explain _why_ XP was earned.                                                                  |
| **4. Ownership & Possession**       | White | Personal Fog of War map, Cat Companion codex, unlockable mascot frames/badges.           | Sync gamification state to cloud so progress is never lost.                                          |
| **5. Social Influence**             | White | Friends Weekly League (ranked by _new_ km so beginners can beat veterans) & City Crowns. | Privacy-first by default (aggregated stats only).                                                    |
| **7. Unpredictability & Curiosity** | Mixed | Daily Cappuccino + rare 40% Limoncello spawns + future Fog-gated Secret Treasures.       | Always show clear discovery rules (`45 m` radius).                                                   |
| **8. Loss & Avoidance**             | Black | Streaks (Daily + Weekly).                                                                | Pair with **Streak Freezes** (earned every 4 weeks, max 2 stored) so rest/injury never causes churn. |

### 3.3 RPG Progression Curve Math & The Pacing Equation

In RPG systems design, player pacing is governed by the **Pacing Equation**:

$$\text{Time-to-Level}(L) = \frac{\Delta\text{XP}(L)}{\text{XP Earned per Week}}$$

| Curve Type                             | Formula                                                   | Behavior                                                                                                                             | Verdict for Rotas                                                                                   |
| :------------------------------------- | :-------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------- |
| **Linear** _(current)_                 | $\Delta\text{XP}(L) = c$                                  | Every level takes the same effort forever.                                                                                           | **Avoid.** Causes severe level inflation and removes late-game prestige.                            |
| **Exponential**                        | $\Delta\text{XP}(L) = a \cdot b^L$                        | Requirements explode into millions; endgame hits an impossible "grind wall".                                                         | **Avoid.** Casual players churn when the next level is 6 months away.                               |
| **Logarithmic**                        | $\Delta\text{XP}(L) = a \cdot \ln(L) + b$                 | Slow early, flat later.                                                                                                              | **Avoid.** Kills the Day-1 hook.                                                                    |
| **Polynomial / Power** _(recommended)_ | $\Delta\text{XP}(L) = a \cdot L^b$ ($1.25 \le b \le 1.5$) | Fast early "dopamine drip" (Levels 1–5 in Week 1), steady mid-game rhythm, prestigious multi-year late game without runaway numbers. | **Gold Standard.** Keeps numbers human-readable while rewarding both beginners and 5-year veterans. |

---

## 4. Proposed Unified Progression & XP Economy (To-Be)

### 4.1 Core Rule: One Unified XP Pool, One Transparent Bar

Replace the hybrid `masteryLevels + floor(questXp / 100)` formula with a **Single Unified XP System**:

- **Every meaningful action grants XP** into one lifetime `totalXp` counter (persisted locally **and** synced to the cloud).
- **Mastery Tracks** remain your 7 specialized skill trees (Bronze → Legend), and **leveling up a Mastery Track awards a celebratory lump-sum XP bonus** into your global Explorer Level instead of silently mutating the level number!
- **No artificial `/90` cap:** Explorer Level scales cleanly from `Lv.1` through `Lv.100+` (with named **Explorer Ranks** every 5–10 levels).

### 4.2 The Polynomial XP Curve

Recommended formula for XP needed to advance from Level $L$ to $L + 1$:

$$\Delta\text{XP}(L) = \operatorname{round}_{50}\!\left(150 \times L^{1.35}\right)$$

_(Rounded to the nearest 50 XP so targets always look crisp in the UI: `150`, `400`, `650`, `950`, `1,300`...)_

#### Complete XP Source Matrix (What Gives Most XP vs. Least XP)

To align incentives with Rotas's core identity (**exploring _new_ streets**, not grinding the same treadmill), **Novelty is King**:

|     Priority      | Source                                |                                  XP Reward                                  | Effort Multiplier / Guardrail                                                  |
| :---------------: | :------------------------------------ | :-------------------------------------------------------------------------: | :----------------------------------------------------------------------------- |
|   **1 (Hero)**    | **New Fog-of-War streets discovered** |                            **+120 XP / new km**                             | Walk/Run `1.0×` · Bike `0.5×` _(encourages exploring unvisited blocks)_        |
| **2 (Milestone)** | **Mastery Track level-up bonus**      | **Bronze +150 · Silver +300 · Gold +600 · Platinum +1,200 · Legend +2,500** | One-time per track level (retroactively credited on migration!)                |
| **3 (Discovery)** | **Cat Companion encounter**           |              **Cappuccino +75 XP · Limoncello (Rare) +150 XP**              | Max 1 Cappuccino + 1 Limoncello per day                                        |
|   **4 (Habit)**   | **Weekly Quests (4 quests)**          |                    **+100 to +200 XP** _(max 570 XP/wk)_                    | Claimable Mon–Sun                                                              |
|   **5 (Habit)**   | **Daily Quests (3–4 quests)**         |                    **+25 to +60 XP** _(max 145 XP/day)_                     | Merge redundant `daily_streak` into a streak multiplier or distinct micro-goal |
| **6 (Baseline)**  | **Repeat / total distance covered**   |                               **+15 XP / km**                               | Walk/Run `1.0×` · Bike `0.4×` _(rewards consistency without beating novelty)_  |

> **Why this hierarchy works:** A 3 km walk down **brand-new streets** earns `3 × 120 + 3 × 15 = 405 XP` (plus quests!). Repeating the exact same 3 km commute earns `3 × 15 = 45 XP` (plus daily session quest). Exploring new ground is **~8× more rewarding** than repeating old routes.

### 4.3 Pacing Simulation (3 Player Archetypes)

Estimated weekly XP income (excluding one-time Mastery Track bonuses, which provide exciting extra surges):

- **Casual Explorer (~925 XP/week):** 3 walks/wk, 10 km total (2.5 km new), 1 Cappuccino, ~50% daily quests, 1 weekly quest.
- **Active Explorer (~2,490 XP/week):** 5 sessions/wk, 30 km eq. (6 km new), 3 cats, ~75% daily quests, 3 weekly quests.
- **Hardcore Explorer (~4,600 XP/week):** 7 sessions/wk, 60 km eq. (12 km new), 7 cats, 100% quests.

| Explorer Level  | XP for Next Level ($\Delta\text{XP}$) | Cumulative XP to Reach |   Casual Time   | Active Time | Hardcore Time |
| :-------------: | :-----------------------------------: | :--------------------: | :-------------: | :---------: | :-----------: |
|  **Lv. 1 → 2**  |                150 XP                 |          0 XP          | Day 1 (1 walk!) |    Day 1    |     Day 1     |
|  **Lv. 2 → 3**  |                400 XP                 |         150 XP         |      Day 2      |   Day 1–2   |     Day 1     |
|  **Lv. 3 → 4**  |                650 XP                 |         550 XP         |     ~4 days     |   ~2 days   |    ~1 day     |
|  **Lv. 4 → 5**  |                950 XP                 |        1,200 XP        |   ~1.3 weeks    |   ~4 days   |    ~2 days    |
|  **Lv. 5 → 6**  |               1,300 XP                |        2,150 XP        |   ~2.3 weeks    |   ~1 week   |   ~3.5 days   |
| **Lv. 10 → 11** |               3,350 XP                |       12,600 XP        |   ~3.1 months   | ~5.1 weeks  |  ~2.7 weeks   |
| **Lv. 15 → 16** |               5,800 XP                |       34,150 XP        |   ~8.5 months   | ~3.2 months |  ~7.4 weeks   |
| **Lv. 20 → 21** |               8,550 XP                |       68,600 XP        |   ~1.4 years    | ~6.4 months |  ~3.4 months  |
| **Lv. 25 → 26** |               11,550 XP               |       117,350 XP       |   ~2.4 years    | ~11 months  |  ~5.9 months  |
| **Lv. 30 → 31** |               14,800 XP               |       181,600 XP       |   ~3.8 years    | ~1.4 years  |  ~9.1 months  |
| **Lv. 40 → 41** |               21,800 XP               |       360,600 XP       |   ~7.5 years    | ~2.8 years  |  ~1.5 years   |
| **Lv. 50 → 51** |               29,500 XP               |       612,800 XP       |    Lifetime     | ~4.7 years  |  ~2.5 years   |

**Pacing Verdict:**

- **First-session hook:** Users level up on their **very first walk**, triggering immediate celebration and teaching the XP bar.
- **Month 1 sweet spot:** Active users reach Lv. 8–10 in their first month—steady weekly "dings" without level inflation.
- **Long-term prestige:** Reaching Lv. 20 takes ~6 months of consistent exploration; Lv. 50 is a true multi-year badge of honor (and Mastery Track bonuses shave ~15–20% off these times for well-rounded explorers).

### 4.4 Explorer Ranks & Narrative Titles (Horizontal Prestige)

Instead of a bare `Explorer Lv.24`, pair level bands with **Cartographer Guild Ranks** that unlock subtle cosmetic rewards (profile crest tint, Siamese cat mascot frames/accessories for social profiles):

|  Level Band   | Rank Title (EN)    | Rank Title (PT-BR)    | Rank Title (ES)       | Cosmetic / Unlock Idea            |
| :-----------: | :----------------- | :-------------------- | :-------------------- | :-------------------------------- |
|  **Lv. 1–4**  | Street Wanderer    | Andarilho de ruas     | Caminante urbano      | Default Cappuccino avatar         |
|  **Lv. 5–9**  | Fog Seeker         | Caçador da névoa      | Buscador de niebla    | Bronze compass crest              |
| **Lv. 10–14** | Trail Scout        | Batedor de trilhas    | Explorador de sendas  | Cappuccino cycling cap avatar     |
| **Lv. 15–19** | Quarter Mapper     | Cartógrafo de bairro  | Cartógrafo de barrio  | Silver compass crest              |
| **Lv. 20–29** | City Pathfinder    | Desbravador urbano    | Guía de la ciudad     | Gold compass crest + map frame    |
| **Lv. 30–39** | Horizon Voyager    | Viajante do horizonte | Viajero del horizonte | Platinum crest + Limoncello frame |
| **Lv. 40–49** | Grand Cartographer | Grande cartógrafo     | Gran cartógrafo       | Obsidian-gold crest               |
|  **Lv. 50+**  | World Chronicler   | Cronista do mundo     | Cronista del mundo    | Animated Legend emblem            |

### 4.5 Recommended Mastery Track & Quest Rebalancing

| Item                          | Current Issue                                                       | Recommended Adjustment                                                                                                                                                                           |
| :---------------------------- | :------------------------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`city_mastery` thresholds** | Starts at `5%` (too steep for big cities like Barcelona/São Paulo). | Shift early thresholds to `[1, 2, 5, 10, 15, 25, 35, 50, 65, 80, 90, 100]%` so metropolis explorers unlock Bronze Lv.1 within their first few walks!                                             |
| **`daily_streak` quest**      | Duplicates `daily_session` (both auto-complete on first walk).      | Replace with **`daily_cat_or_loop`** (e.g., _"Record a 15-minute live session"_ or _"Explore 1 new block"_) OR make streak a passive **+10% Quest XP bonus** at 3+ days and **+20%** at 7+ days! |
| **Weekly Streak + Freezes**   | Daily streak alone risks rest-day burnout.                          | Add a **Weekly Streak** (≥ 1 activity/week) and award **1 Streak Freeze every 4 consecutive weeks** (max 2 stored), aligned with [ROADMAP_FUTURE_IDEAS.md](./ROADMAP_FUTURE_IDEAS.md).           |
| **Orphaned i18n keys**        | 16 unused `progress.badges.*` keys clutter locale files.            | Audit and prune unused legacy keys once new descriptions are added.                                                                                                                              |
| **Cloud persistence**         | `questXp` / `claimedQuests` local-only.                             | Sync `total_xp`, `claimed_quests_json`, and `streak_freezes` to Cloudflare D1 / Supabase `user_gamification_state` on activity sync.                                                             |

---

## 5. Worldbuilding, Lore & Mascot Story ("The Cartographer's Fog")

Gamification feels _alive_ when numbers belong to a charming, coherent world—without turning a clean utility app into a noisy cartoon.

### 5.1 Core Narrative Premise

> **The world begins wrapped in quiet morning fog.** Every street you walk, run, or ride lifts the mist and inks a permanent line into your personal atlas. You are not alone out there: **Cappuccino**—a slightly deadpan, bespectacled Siamese cartographer—wanders nearby unvisited corners every day, while his rarer companion **Limoncello** occasionally appears deeper in the mist with a golden explorer pack.

### 5.2 Companion Codex (Current & Future Cast)

| Companion           | Rarity               | Personality & Story                                                                                                                                                                                                   | Spawn Mechanic (Shown to User)                                                                                                                    |
| :------------------ | :------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Cappuccino**      | Daily (100%)         | The official Rotas cartographer. Seal point Siamese with round glasses and a well-worn brown backpack. Loves quiet side streets, coffee-scented alleys, and meticulously checking corners you haven't stepped on yet. | Appears once per day on an unvisited spot **300 m – 1,050 m** away. Walk or ride within **45 m** while recording live to collect him.             |
| **Limoncello**      | Rare (40% daily)     | A sunlit, elusive wanderer carrying a golden explorer pack. Only ventures out on lucky days and prefers farther, uncharted pockets of the city.                                                                       | Has a **40% daily chance** to spawn **550 m – 1,450 m** away on unvisited streets. Walk or ride within **45 m** while recording live to spot him. |
| **Slot 3 (Future)** | Seasonal / Milestone | _e.g., Espresso (Night Owl — appears after sunset) or Matcha (Park & Trail specialist — spawns in green spaces)._                                                                                                     | Unlocks in future seasons or via Explorer Rank milestones.                                                                                        |

---

## 6. Achievement, Quest & Encounter UX — Explanations & Tap-to-Inspect Spec

This directly addresses the second core gap: **titles alone are not enough**. Users should understand every achievement at a glance _and_ be able to tap any element to see full details, mechanics, and lore.

### 6.1 Surface-by-Surface UX Improvements

#### A. Mastery Badge Rows (`QuestsAndBadgesModal.tsx` → Badges Tab)

- **Current:** Title + Tier/Lv + Progress bar + `current / target`.
- **Upgrade:** Add a crisp **1-line informative subtitle** directly beneath the title (muted `COLORS.textSecondary`, 12 px, `numberOfLines={2}`) explaining _what_ is measured (e.g., _"Highest percentage of streets explored in a single city."_), plus a subtle trailing chevron (`chevron-forward`) signaling that the row is tappable!

#### B. Badge Detail & Inspection View (Upgrade `BadgeCelebrationModal.tsx` when inspecting)

When a user taps any badge row (non-celebration mode), show a rich **Badge Detail Card** (or upgraded swipeable inspection screen) containing:

1. **Emblem + Title + Tier + Level** (existing).
2. **Short Description ("What it tracks"):** Clear, plain-language explanation of the rule.
3. **Flavor / Lore Line:** One warm, evocative sentence tying the badge to the explorer journey.
4. **"How to advance" Tip:** Concrete action pill (e.g., _"Tip: Use the Planner tab with 'Avoid completed' enabled to clear new streets faster."_).
5. **Next Level Progress Bar + XP Reward Preview:** e.g., _"14% / 15% to reach Lv.3 (+150 XP)"_.
6. **Tier Roadmap Strip:** Compact horizontal or vertical milestone list showing all 5 tiers (**Bronze → Silver → Gold → Platinum → Legend**) with exact thresholds and checkmarks on unlocked tiers so users can see the full mountain ahead!

#### C. Daily & Weekly Quest Rows (`QuestsAndBadgesModal.tsx`)

- **Current:** Title + Progress bar + `current / target` + `+XP` pill.
- **Upgrade:** Add a **1-line helper subtitle** underneath each quest title explaining _how_ to complete it (e.g., under _"Explore 500 m new streets"_ → _"Walk or ride streets still covered by Fog of War."_).

#### D. Companion Coins (`EncounterCoin` in `QuestsAndBadgesModal.tsx`)

- **Current:** Static non-interactive coins.
- **Upgrade:** Wrap each `EncounterCoin` in a `Pressable` that opens a **Companion Codex Sheet** (`pageSheet` or modal):
  - Companion artwork, rarity pill (`Daily` / `Rare`), and encounter count (`×4 collected`).
  - **Character Bio** (story/personality).
  - **How to Find** box (spawn distance, `45 m` live discovery radius, daily reset time).
  - Tapping the 3rd locked _"Discover more"_ slot shows a teaser (_"More companions are wandering beyond the fog. Stay tuned for seasonal and night-time encounters!"_).

#### E. Explorer Level Banner (`QuestsAndBadgesModal.tsx`)

- **Current:** Non-interactive dark banner showing `Explorer Lv.X` and `Y / 100 XP`.
- **Upgrade:** Add a subtle info icon (`information-circle-outline`) and make the banner tappable to open an **"Explorer Rank & XP Guide"** sheet showing:
  - Current **Rank Title** & crest (e.g., _Fog Seeker · Lv.7_).
  - Exact **XP Breakdown** (what grants XP and how much: New Streets `+120 XP/km`, Quests, Cat Encounters, Mastery Bonuses, Distance).
  - Next **Rank Unlock** preview (e.g., _Reach Lv.10 to become Trail Scout_).

---

## 7. Localization-Ready Copy Spec (Sentence Case)

All user-visible strings follow Rotas's **Sentence Case** rule and must be registered across `en-US.json`, `pt-BR.json`, and `es-ES.json` in both `src/i18n/locales/` and `packages/core/src/locales/`.

### 7.1 Mastery Track Descriptions & Tips

| Track ID       | Short Subtitle (Shown on Badge Row)                                   | Detailed Explanation & Tip (Shown on Tap)                                                              | Lore Line                                               |
| :------------- | :-------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------- | :------------------------------------------------------ |
| `distance`     | Total kilometers covered across all recorded and imported activities. | Counts every kilometer from your walks, runs, and rides. Reach 40,075 km to circle the entire Earth.   | _Every great atlas begins with a single kilometer._     |
| `streak`       | Longest run of consecutive days with at least one activity.           | Based on your all-time longest daily streak, so your badge level is never lost if you take a rest day. | _Consistency turns neighborhoods into second nature._   |
| `city_mastery` | Highest street completion percentage achieved in any single city.     | Tracks your best-explored city. Focus on unvisited side streets in one city to climb faster.           | _To know a city truly is to walk its quietest corners._ |
| `cities`       | Number of distinct cities where you have explored streets.            | Automatically counts every recognized municipality where your activities clear streets.                | _Every skyline holds a new puzzle of streets._          |
| `countries`    | Number of distinct countries visited across your map.                 | Unlocks as you record or import activities across international borders—up to all 195 countries.       | _Borders fade when your map spans continents._          |
| `activities`   | Total number of walks, runs, and rides logged in Rotas.               | Includes both live recorded sessions and activities synced from Strava or GPX imports.                 | _Showing up is the quiet engine of exploration._        |
| `encounters`   | Total sightings of Cappuccino and Limoncello in the fog.              | Open the Live tab while moving and pass within 45 m of a cat pin to collect an encounter.              | _The cats know shortcuts no map has ever printed._      |

### 7.2 Quest Helper Subtitles

| Quest ID             | Title                     | Helper Subtitle (Below Title)                                       |
| :------------------- | :------------------------ | :------------------------------------------------------------------ |
| `daily_session`      | Log 1 session             | Record a live walk, run, or ride—or sync one from Strava.           |
| `daily_new_streets`  | Explore 500 m new streets | Cover streets still hidden under Fog of War today.                  |
| `daily_distance`     | Cover 3 km today          | Any combination of walking, running, or cycling counts.             |
| `daily_streak`       | Keep your streak alive    | Log at least one activity today to extend your daily streak.        |
| `weekly_distance`    | Cover 25 km total         | Cumulative distance across all activities this week (Mon–Sun).      |
| `weekly_active_days` | Complete 5 active days    | Stay moving on at least 5 different days this week.                 |
| `weekly_new_streets` | Discover 2 km new streets | Lift the fog on 2 km of previously unvisited streets this week.     |
| `weekly_cat`         | Spot a mascot companion   | Walk within 45 m of Cappuccino or Limoncello during a live session. |

---

## 8. Phased Implementation Plan

### Phase 1 — Explanations, Micro-Copy & Tap-to-Inspect UI _(Fastest UX Win, Zero Schema Risk)_

- Add short descriptions to all 7 `BadgeRow` cards and 8 `QuestRow` cards in `QuestsAndBadgesModal.tsx`.
- Upgrade `BadgeCelebrationModal.tsx` (inspection mode) to show:
  - Track description, lore line, "How to advance" tip, and a 5-tier **Milestone Roadmap** (`Bronze` → `Legend`).
- Make `EncounterCoin` tappable to open a **Companion Codex Sheet** for Cappuccino, Limoncello, and the locked mystery slot.
- Make the **Explorer Level Banner** tappable to open an **"How Explorer Level & XP Work"** info sheet.
- Register all new keys in `en-US.json`, `pt-BR.json`, and `es-ES.json` (both `src/i18n/locales/` and `packages/core/src/locales/`) and clean up unused legacy `progress.badges.*` keys.

### Phase 2 — Unified Polynomial XP Curve & Cloud Sync

- Introduce `@rotas/core` pure gamification module (`packages/core/src/progression.ts`) so **both Mobile and Web PWA** share identical XP curve, Rank titles, and Mastery math.
- Implement $\Delta\text{XP}(L) = \operatorname{round}_{50}(150 \times L^{1.35})$ with direct XP awards for:
  - New streets discovered (`+120 XP/km`, sport-adjusted)
  - Total distance (`+15 XP/km`, sport-adjusted)
  - Cat encounters (`+75` / `+150 XP`)
  - Mastery Track level-up bonuses (`+150` to `+2,500 XP`)
  - Daily & Weekly Quests
- Rebalance `city_mastery` early thresholds (`1%, 2%, 5%...`) and replace redundant `daily_streak` quest.
- Add database migration (`user_gamification_state`) so XP, claimed quests, and streak freezes sync safely across devices.
- Add comprehensive unit tests (`tests/progression.test.ts`, `tests/achievements.test.ts`, `tests/quests.test.ts`).

### Phase 3 — Explorer Ranks, Weekly Streaks & Social Integration

- Display **Explorer Rank Titles** & unlockable Siamese cat mascot frames on the Explorer Banner and Share Cards.
- Add **Weekly Streaks** + earnable **Streak Freezes** (1 freeze per 4 consecutive weeks, max 2 stored).
- Connect Explorer Ranks and Weekly New-Street XP to the **Friends Weekly League** in [ROADMAP_SOCIAL_AND_RANKINGS.md](./ROADMAP_SOCIAL_AND_RANKINGS.md).
