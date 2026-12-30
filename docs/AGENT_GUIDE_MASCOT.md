# rotas.cc Mascot Guide

This guide defines the visual, technical, and asset-generation rules for the official **rotas.cc** mascot (Siamese cat). Any agent generating prompts, illustrations, sprites, or animation components must follow these specifications.

---

## 1. Visual Bible (Invariants)

Never alter these attributes across generations:

- **Character:** Seal point Siamese cat.
- **Markings:** Light cream body; dark brown facial mask, ears, paws, and tail.
- **Eyes:** Medium/light blue and expressive (alternating between _deadpan/grumpy_ with half-closed eyelids or excited/curious).
- **Style:** Minimalist flat vector / modern editorial (_bold flat mascot_).
- **Linework:** Uniform, rounded dark outline (_bold rounded dark outline_), with no heavy gradients and no 3D rendering.
- **Proportions:** Slightly larger head (subtle _chibi_) to maintain crisp readability in small avatars and icons.
- **Canonical accessories:** Round dark-rimmed glasses; brown adventure backpack; cycling cap/helmet (in biking scenes only); map, phone, or water bottle depending on context.
- **Base palette:**
  - Generation/inspection background: solid flat lime green / chartreuse (`solid flat lime green background`) for easy chroma-key cutout.
  - Base fur: light cream.
  - Points & accessories: dark coffee brown and charcoal gray.
  - Accents: blue eyes and route details in soft coral/red.

---

## 2. Prompt Generation Rules

When generating new prompts or images:

1. **Mandatory anchoring:** Whenever possible, use an approved mascot image as a reference (_image-to-image_ / _reference_).
2. **Identity before action:** First describe the character exactly as defined in the Visual Bible; only afterward specify pose, emotion, and object.
3. **Production vs. Exploration:**
   - For **in-app production**: generate **1 isolated pose per call**, centered, on a high-contrast solid background, with no text.
   - For **exploration/storyboarding**: use a _character sheet_ or horizontal sequence with generous spacing and `no text, no labels`.
4. **Prohibitions:** Do not add text, watermarks, complex backgrounds, realistic shadows, 3D textures, or extra fingers/limbs.

---

## 3. Prompt Templates

### New Isolated Pose (UI Asset)

> Keep the exact same seal point Siamese cat mascot from the reference image, same rounded dark outline, flat vector editorial style, round glasses, and color palette. [POSE/ACTION, e.g.: sitting on a bench tying a shoelace with a backpack beside him]. Solid flat lime green background, clean silhouette, no text, no watermarks.

### Expression Portrait (Onboarding / States / Errors)

> Same seal point Siamese cat mascot as reference, head and shoulders portrait, [EXPRESSION, e.g.: tired after a long climb / celebrating a completed route], consistent blue eyes and dark seal points, flat vector with bold dark outlines, solid lime green background, no text.

### Animation Sequence (Sprite Sheet)

> Consistent seal point Siamese cat mascot from reference in a horizontal [N]-frame motion sequence showing [LOOP, e.g.: cycling pedal loop / walking stride with backpack and trekking pole], identical proportions and line weight across every frame, evenly spaced, solid lime green background, no text labels.

---

## 4. App Integration (React Native / Expo)

- **Preferred format:** Convert approved poses to vector (`SVG`, **Lottie `.json`**, or **Rive `.riv`**) so they scale crisply on Retina displays.
- **Sprite sheet fallback:** If using PNG frames, standardize the grid, align the baseline (feet/wheels) across all frames, and animate `translateX` with `react-native-reanimated` inside a container with `overflow: 'hidden'`.
- **Minimum MVP states:**
  - `idle`: subtle breathing and gentle tail-tip movement.
  - `riding`: pedaling loop with simple motion lines.
  - `walking`: rhythmic stride with backpack.
  - `success`: thumbs up / celebration with a glint on the glasses.
  - `error` / `gps`: _deadpan_ expression looking at a phone/map.

---

## 5. QA Checklist (Before Committing an Asset)

- [ ] The dark facial mask and blue eyes remain legible at small sizes (_thumbnail_).
- [ ] Outline weight is consistent with all other mascot assets.
- [ ] Zero AI artifacts (extra paws, warped wheel spokes, hallucinated text).
- [ ] Background cleanly removed and baseline alignment normalized to prevent vertical "jitter" during animation.
