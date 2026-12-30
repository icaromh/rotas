#!/usr/bin/env bash
set -euo pipefail

# Fast JS-only Release push to a physical iPhone by reusing the main worktree's
# prebuilt Rotas.app (skipping Xcode / Skia / Reanimated native compilation).
#
# How it works:
#   1. Locates the primary git worktree (main repo) and its prebuilt Release Rotas.app.
#   2. Verifies native code / Podfile.lock / Expo config plugins haven't diverged
#      from the primary worktree (unless --force is passed).
#   3. APFS-clones Rotas.app into a temp dir (instant, zero extra disk).
#   4. Bundles this worktree's JS + assets with `expo export:embed` and compiles
#      `main.jsbundle` to Hermes bytecode via `hermesc`.
#   5. Re-signs only the top-level Rotas.app with its original signing identity
#      and entitlements (leaving PlugIns/ExpoWidgetsTarget.appex & Frameworks untouched).
#   6. Installs & launches on the target iOS device via `xcrun devicectl`.

DEFAULT_DEVICE_ID="00008120-001E31A811E0201E"
BUNDLE_ID="com.icaromh.rotas"

DEVICE_ID="${IOS_DEVICE_ID:-$DEFAULT_DEVICE_ID}"
BASE_APP_OVERRIDE=""
FORCE=0
NO_INSTALL=0
NO_LAUNCH=0
RESET_CACHE=0

usage() {
  cat <<'EOF'
Usage: scripts/ios-push-js.sh [options]

Reuses the primary worktree's prebuilt Release Rotas.app, swaps in this
worktree's JS bundle + assets (compiled to Hermes bytecode), re-signs the app,
and installs/launches it on your iPhone in ~15 seconds.

Options:
  --device <udid>      Target device UDID (default: IcoPhone 00008120-001E31A811E0201E)
  --base-app <path>    Path to a prebuilt Release Rotas.app (default: main worktree build-device)
  --force              Skip native-file divergence check against the primary worktree
  --reset-cache        Pass --reset-cache to Metro when bundling
  --no-install         Bundle and re-sign only; do not install or launch on device
  --no-launch          Install on device, but do not launch
  -h, --help           Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --device)
      DEVICE_ID="$2"
      shift 2
      ;;
    --base-app)
      BASE_APP_OVERRIDE="$2"
      shift 2
      ;;
    --force)
      FORCE=1
      shift
      ;;
    --reset-cache)
      RESET_CACHE=1
      shift
      ;;
    --no-install)
      NO_INSTALL=1
      shift
      ;;
    --no-launch)
      NO_LAUNCH=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

REPO_ROOT="$(git rev-parse --show-toplevel)"
MOBILE_DIR="$REPO_ROOT/apps/mobile"

# First worktree listed by `git worktree list --porcelain` is always the primary repo.
PRIMARY_ROOT="$(git worktree list --porcelain | awk '/^worktree / { print substr($0, 10); exit }')"
if [[ -z "$PRIMARY_ROOT" ]]; then
  PRIMARY_ROOT="$REPO_ROOT"
fi

BASE_APP="${BASE_APP_OVERRIDE:-$PRIMARY_ROOT/apps/mobile/ios/build-device/Build/Products/Release-iphoneos/Rotas.app}"

if [[ ! -d "$BASE_APP" ]]; then
  echo "Error: Prebuilt Release Rotas.app not found at:" >&2
  echo "  $BASE_APP" >&2
  echo "Run a full Release xcodebuild in $PRIMARY_ROOT first, or pass --base-app <path>." >&2
  exit 1
fi

# Locate hermesc (prefer current worktree's Pods, fall back to primary worktree's Pods).
HERMESC=""
for candidate in \
  "$MOBILE_DIR/ios/Pods/hermes-engine/destroot/bin/hermesc" \
  "$PRIMARY_ROOT/apps/mobile/ios/Pods/hermes-engine/destroot/bin/hermesc"; do
  if [[ -x "$candidate" ]]; then
    HERMESC="$candidate"
    break
  fi
done

if [[ -z "$HERMESC" ]]; then
  echo "Error: hermesc binary not found in Pods/hermes-engine/destroot/bin/hermesc." >&2
  echo "Run 'pod install' in $PRIMARY_ROOT/apps/mobile/ios first." >&2
  exit 1
fi

# Guardrail: verify no native-defining files changed relative to the primary worktree.
# Note: apps/mobile/ios/ is gitignored (Expo CNG), so a fresh worktree won't have ios/
# at all — we compare the tracked native sources and only check Podfile.lock if present.
if [[ "$FORCE" -eq 0 && "$REPO_ROOT" != "$PRIMARY_ROOT" ]]; then
  NATIVE_DIFFS=()
  TRACKED_NATIVE_PATHS=(
    "apps/mobile/app.config.ts"
    "apps/mobile/package.json"
    "apps/mobile/modules"
    "apps/mobile/plugins"
  )

  for rel in "${TRACKED_NATIVE_PATHS[@]}"; do
    src_a="$PRIMARY_ROOT/$rel"
    src_b="$REPO_ROOT/$rel"
    if [[ -e "$src_a" || -e "$src_b" ]]; then
      if ! diff -qr "$src_a" "$src_b" >/dev/null 2>&1; then
        NATIVE_DIFFS+=("$rel")
      fi
    fi
  done

  if [[ -f "$REPO_ROOT/apps/mobile/ios/Podfile.lock" && -f "$PRIMARY_ROOT/apps/mobile/ios/Podfile.lock" ]]; then
    if ! diff -q "$PRIMARY_ROOT/apps/mobile/ios/Podfile.lock" "$REPO_ROOT/apps/mobile/ios/Podfile.lock" >/dev/null 2>&1; then
      NATIVE_DIFFS+=("apps/mobile/ios/Podfile.lock")
    fi
  fi

  if [[ "${#NATIVE_DIFFS[@]}" -gt 0 ]]; then
    echo "Error: Native-defining files differ from the primary worktree ($PRIMARY_ROOT):" >&2
    for d in "${NATIVE_DIFFS[@]}"; do
      echo "  - $d" >&2
    done
    echo "" >&2
    echo "A full native xcodebuild is recommended (ccache will speed up C/C++/ObjC++ pods)." >&2
    echo "If you know the binary is still compatible, re-run with --force." >&2
    exit 2
  fi
fi

# Ensure JS dependencies exist in this worktree.
if [[ ! -d "$REPO_ROOT/node_modules" ]]; then
  echo "Error: $REPO_ROOT/node_modules is missing. Run 'pnpm install' in this worktree first." >&2
  exit 1
fi

# Extract signing identity from the prebuilt app.
SIGN_IDENTITY="$(codesign -dvv "$BASE_APP" 2>&1 | sed -n 's/^Authority=//p' | head -n 1)"
if [[ -z "$SIGN_IDENTITY" ]]; then
  echo "Error: Could not determine signing identity from $BASE_APP." >&2
  exit 1
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/rotas-js-repack.XXXXXX")"
cleanup() {
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

STAGED_APP="$TMP_DIR/Rotas.app"
RAW_BUNDLE="$TMP_DIR/main.jsbundle.raw"
ENTITLEMENTS_PLIST="$TMP_DIR/entitlements.plist"

echo "==> Cloning prebuilt Rotas.app (APFS copy-on-write)..."
cp -c -R "$BASE_APP" "$STAGED_APP" 2>/dev/null || cp -R "$BASE_APP" "$STAGED_APP"

echo "==> Extracting original entitlements..."
codesign -d --entitlements :- "$BASE_APP" > "$ENTITLEMENTS_PLIST" 2>/dev/null

echo "==> Bundling JS + assets from $MOBILE_DIR..."
ENTRY_FILE="$(cd "$MOBILE_DIR" && node -e "require('expo/scripts/resolveAppEntry')" "$MOBILE_DIR" ios absolute | tail -n 1)"
EXPO_CLI="$(cd "$MOBILE_DIR" && node --print "require.resolve('@expo/cli', { paths: [require.resolve('expo/package.json')] })")"

EMBED_ARGS=(
  export:embed
  --platform ios
  --dev false
  --entry-file "$ENTRY_FILE"
  --bundle-output "$RAW_BUNDLE"
  --assets-dest "$STAGED_APP"
)
if [[ "$RESET_CACHE" -eq 1 ]]; then
  EMBED_ARGS+=(--reset-cache)
fi

(cd "$MOBILE_DIR" && NODE_ENV=production node "$EXPO_CLI" "${EMBED_ARGS[@]}")

echo "==> Compiling Hermes bytecode with $(basename "$HERMESC")..."
"$HERMESC" -emit-binary -O -out "$STAGED_APP/main.jsbundle" "$RAW_BUNDLE"

echo "==> Re-signing Rotas.app ($SIGN_IDENTITY)..."
# Intentionally omit --deep so nested PlugIns/ExpoWidgetsTarget.appex and Frameworks
# keep their original signatures and entitlements intact.
codesign --force \
  --sign "$SIGN_IDENTITY" \
  --entitlements "$ENTITLEMENTS_PLIST" \
  --preserve-metadata=identifier,flags,runtime \
  "$STAGED_APP"

codesign --verify --deep --strict "$STAGED_APP"
echo "==> Verified signature on repackaged Rotas.app."

if [[ "$NO_INSTALL" -eq 1 ]]; then
  echo "==> --no-install specified; skipping device install and launch."
  exit 0
fi

echo "==> Installing on device $DEVICE_ID..."
xcrun devicectl device install app --device "$DEVICE_ID" "$STAGED_APP"

if [[ "$NO_LAUNCH" -eq 1 ]]; then
  echo "==> --no-launch specified; skipping launch."
  exit 0
fi

echo "==> Launching $BUNDLE_ID on device $DEVICE_ID..."
xcrun devicectl device process launch --device "$DEVICE_ID" "$BUNDLE_ID"
echo "==> Done!"
