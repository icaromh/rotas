# Agent Guide: Native-First UI & Style Consistency (`apps/mobile`)

Design system, native iOS platform rules, and visual consistency standards for **Rotas**. Read this before creating or modifying any screen, sheet, modal, button, or map overlay in `apps/mobile/`.

---

## 1. Native-First Principle (Never Mimic Native Controls in JS)

When building iOS UI in React Native / Expo, **always use real native platform components and real gestures first** rather than custom JavaScript approximations:

| UI Pattern                            | Use This (Native-First)                                                                                                                                | Avoid This (Custom JS Mimic)                                                                                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Bottom Tab Bar**                    | `NativeTabs` from `expo-router/native-tabs` with native **SF Symbols** (`sf={{ default, selected }}`) and native `.Badge`                              | Custom absolute-positioned JS tab bars                                                                                                                                 |
| **Floating Map Controls & Popovers**  | `GlassSurface` / `GlassStack` (`expo-glass-effect` `GlassView` + `GlassContainer`) with `isInteractive`                                                | Plain opaque `View` buttons or hand-rolled blur hacks                                                                                                                  |
| **Draggable Bottom Sheets**           | Real native sheets (`Modal presentationStyle="pageSheet"` / `formSheet`, native detent sheets, or `react-native-gesture-handler` pan-driven sheets)    | **Never** render a decorative grabber pill (`handle`) on a fixed `position: 'absolute'` `View` that cannot actually be dragged (e.g., an immovable sheet in Analytics) |
| **Modals with Text Inputs**           | Native `Modal` + `KeyboardAvoidingView` (`behavior={Platform.OS === 'ios' ? 'padding' : 'height'}`) + `ScrollView keyboardShouldPersistTaps="handled"` | Bare `Modal` + `View` where the iOS keyboard covers inputs and action buttons                                                                                          |
| **Toggles, Alerts, Sharing, Haptics** | Native `Switch`, `Alert.alert`, `Share.share`, `expo-haptics`                                                                                          | Custom JS toggle switches or fake share dialogs                                                                                                                        |
| **Live Recording Status**             | Native iOS Live Activities & Dynamic Island (`expo-widgets` + `@expo/ui/swift-ui`)                                                                     | Polling-only in-app banners                                                                                                                                            |

> **Rule of thumb:** If a visual affordance implies an interaction (like a sheet grabber handle, a chevron, or a pill button), it **must** perform that real interaction with native physics — otherwise remove the affordance or replace the container with a real native component.

---

## 2. Floating Liquid Glass Tab Bar Insets & Safe Areas

On iOS 26+, `NativeTabs` renders a floating translucent Liquid Glass pill over the bottom `~96–102 pt` of the screen.

1. **Scrollable Tab Screens (`Settings`, `Analytics` list, etc.):**
   - Always set `paddingBottom: 120` on the inner `ScrollView` / `FlatList` `contentContainerStyle` (never `16` or `40`) so the bottom-most card or row scrolls cleanly above the floating tab bar.
2. **Map Tab Floating Cards (`Live`, `Planner`):**
   - Position floating bottom cards at `bottom: 98` (with `left: 14, right: 14`) so they sit cleanly above the floating tab bar with balanced breathing room.
   - Position right-side vertical `GlassStack` map controls dynamically above the bottom card so they never collide with the card or tab bar.
3. **Top Overlays & Banners:**
   - Always wrap top controls and status banners (e.g., `"Recording paused"`, Sport button, turn-by-turn nav banner) in `<SafeAreaView edges={['top']}>` so they never collide with the Dynamic Island or status bar.

---

## 3. Contrast Rules Over Dark Fog of War & Maps

Maps with Fog of War enabled have a deep slate-blue cloud layer (`rgba(26, 38, 58, 0.87)`). Controls and vector overlays must remain crisp on **both** dark fog and bright daylight streets:

1. **Interactive Liquid Glass Controls (`GlassSurface`):**
   - Always provide a bright frosted light tint (`rgba(255, 255, 255, 0.78)`) for untinted interactive light glass buttons over maps so icons stay sharp even over dark fog.
   - Use dark ink (`#1c1917`) or rich burnt orange (`#c2410c`) for icons on light glass; use pure white (`#ffffff`) on active olive-tinted (`#4a6b46`) glass buttons.
2. **Map Overlays Above Fog (Gap Fill Circle, Routes, Pins):**
   - Never use thin single-stroke mid-tone lines over dark fog.
   - Use a **3-layer high-contrast stack** for critical boundaries (like the Gap Fill radius ring): subtle dark outer halo (`#0f172a`, `0.5` opacity) → crisp white casing (`#ffffff`) → vibrant core stroke (`#22c55e` or `#2563eb`), with a light fill (`0.12` opacity) so cleared streets inside remain readable.

---

## 4. Brand Palette, Typography & Shape Tokens

Keep every mobile screen visually cohesive around the warm outdoor editorial palette:

### Colors

- **Surface / Card Background:** `#f6f4ee` (warm cream)
- **Secondary Surface / Inactive Chip:** `#eae6dc` (warm sand)
- **Elevated Input / Active Switch Cell:** `#ffffff`
- **Primary Brand Action (Record, Resume, Plan, Save, Active Fog):** `#4a6b46` (olive green)
- **Destructive / Accent Action (End, Stop Sharing, Clear, Edit, B-Badge, Sport Icon):** `#ea580c` / `#c2410c` (burnt orange)
- **Primary Text & Active Mode Chip:** `#1c1917` (warm charcoal)
- **Secondary Text:** `#57534e` / `#78716c` (warm stone)
- **Paused / Warning Top Banner:** `#fde8d8` (warm peach)
- **Navigation Route Line:** `#2563eb` (Waze-width royal blue with white casing and directional `▲` arrows)

### Shapes & Layout

- **Floating Bottom Cards:** `borderRadius: 26`, horizontal margin `14`, soft shadow (`shadowOpacity: 0.14`, `shadowRadius: 16`).
- **Primary Action Buttons:** Full pill (`borderRadius: 999`, `height: 48–52`).
- **Floating Map Buttons:** `46×46` circles (`borderRadius: 23`) grouped inside `<GlassStack spacing={10}>`.
- **Mode & Distance Chips:** Full pill (`borderRadius: 999`, `height: 36`).

### Typography & Copy

- **Sentence case everywhere:** Only capitalize the first word and proper nouns (e.g., `"Recording paused"`, `"Enter destination"`, `"Route to here"`). Never Title Case.
- **Tabular figures for metrics:** Always set `fontVariant: ['tabular-nums']` on live timers, distances, speeds, and pace counters so digits never jitter horizontally.
- **Zero hardcoded copy:** Every visible string must use `react-i18next` and exist in all three locales (`en-US.json`, `pt-BR.json`, `es-ES.json`) in both `src/i18n/locales/` and `packages/core/src/locales/`.
