#!/usr/bin/env bash
# Usage: apk-arm64-only.sh IN.apk OUT.apk DEBUG_KEYSTORE
# Writes a sideload APK holding only 64-bit ARM native code (the owner's phone), which is less than
# half the size of the four-ABI one. The AAB is not touched: Play splits it per device itself.
set -euo pipefail
[[ $# == 3 ]] || { echo "Usage: $0 IN.apk OUT.apk DEBUG_KEYSTORE" >&2; exit 2; }
in=$1 out=$2 keystore=$3
tools=$(printf '%s\n' "${ANDROID_HOME:?}"/build-tools/* | sort -V | tail -1)

entries=$(unzip -Z1 "$in")
grep -q '^lib/arm64-v8a/' <<<"$entries" || { echo "ERROR: no arm64-v8a native code in $in" >&2; exit 1; }
mapfile -t drop < <(grep '^lib/' <<<"$entries" | grep -v '^lib/arm64-v8a/' || true)

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp "$in" "$work/trimmed.apk"
if ((${#drop[@]})); then zip -q -d "$work/trimmed.apk" "${drop[@]}"; fi
# Removing entries voids the signature: realign, then sign again with the same debug key.
"$tools/zipalign" -P 16 -f 4 "$work/trimmed.apk" "$out"
"$tools/apksigner" sign --ks "$keystore" --ks-pass pass:android --ks-key-alias androiddebugkey \
  --v4-signing-enabled false "$out"
