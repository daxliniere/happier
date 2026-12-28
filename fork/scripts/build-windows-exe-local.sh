#!/usr/bin/env bash
# FALLBACK ONLY. Windows builds go through GitHub Actions (build-windows-exe.sh); use this when Actions
# cannot run. Cross-builds the same unsigned "Happier (dev)" NSIS installer on CT100 from THIS checkout,
# following .github/workflows/build-windows-dev.yml. The result cannot be run here: test it on Windows.
#   validate fork/scripts/build-windows-exe-local.sh [--install]
# --install runs a frozen yarn install first, including the Windows-only optional packages.
# Downloads and compile output stay in $HAPPIER_WINDOWS_TOOLS (on the ZFS drive).
set -euo pipefail

root="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
cd "$root"
die() { echo "build-windows-exe-local: $*" >&2; exit 1; }

tools="${HAPPIER_WINDOWS_TOOLS:-/GGGG/projects/.tools/windows-build}"
llvm="$tools/llvm-18/root/usr"
export PATH="$llvm/lib/llvm-18/bin:$tools/nsis/root/usr/bin:$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
export LD_LIBRARY_PATH="$llvm/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
export XWIN_CACHE_DIR="$tools/cargo-xwin-cache" XWIN_ARCH=x86_64
export HAPPIER_XWIN_ROOT="$XWIN_CACHE_DIR/xwin"
export CARGO_HOME="$tools/cargo-home" CARGO_TARGET_DIR="$tools/target"
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-4}"
export RUSTUP_TOOLCHAIN=1.94.1
export NODE_ENV=production

for tool in node yarn bun cargo cargo-xwin clang-cl lld-link llvm-rc llvm-lib makensis; do
  command -v "$tool" >/dev/null || die "missing tool: $tool"
done

node fork/scripts/check-build-version.mjs
version="$(tr -d '[:space:]' < fork/VERSION)"

# Metro's cache in /tmp is shared by every worktree and can bake in another build's version label.
# Keep the path short: tsx puts a Unix socket under TMPDIR.
build_tmp="$(mktemp -d /tmp/hwin-XXXXXX)"
# Cargo rewrites a lockfile that has drifted from Cargo.toml; put it back so the checkout stays as found.
lockfile=apps/ui/src-tauri/Cargo.lock
cp "$lockfile" "$build_tmp/Cargo.lock"
trap 'cat "$build_tmp/Cargo.lock" >"$lockfile"; rm -rf "$build_tmp"' EXIT
export TMPDIR="$build_tmp"

# The unpacked makensis looks for its stubs in /usr/share/nsis, and Tauri strips NSISDIR from its
# environment, so set it in a throwaway shim that Tauri finds first on PATH.
mkdir "$build_tmp/bin"
printf '#!/bin/sh\nNSISDIR=%q exec %q "$@"\n' \
  "$tools/nsis/root/usr/share/nsis" "$tools/nsis/root/usr/bin/makensis" >"$build_tmp/bin/makensis"
chmod u+x "$build_tmp/bin/makensis"
export PATH="$build_tmp/bin:$PATH"

if [[ "${1:-}" == --install ]]; then
  NODE_ENV=development npm_config_onnxruntime_node_install_cuda=skip \
    HAPPIER_INSTALL_SCOPE='ui,protocol,agents,cli-common,release-runtime,transfers,connection-supervisor,audio-stream-native,sherpa-native' \
    yarn install --frozen-lockfile --ignore-engines --ignore-platform
fi
[[ -d node_modules && ! -L node_modules ]] || die 'no dependencies in this checkout; pass --install'

# Moved node_modules leave yarn "up to date" without running the UI patches.
(cd apps/ui && node tools/postinstall.mjs)
yarn -s build:packages

# Rebuild the app crate (it embeds the web UI and update feed); third-party crates stay cached.
target=x86_64-pc-windows-msvc
release="$CARGO_TARGET_DIR/$target/release"
rm -rf "$release/bundle"
cargo clean --manifest-path apps/ui/src-tauri/Cargo.toml --release --target "$target" -p app

yarn --cwd apps/ui tauri:build:dev --runner cargo-xwin --target "$target" --bundles nsis

node fork/scripts/verify-bundle-version.mjs --repo "$root" --ui-dir apps/ui/dist
exe="$release/happier-desktop-dev.exe"
grep -a -q 'daxliniere/happier/releases/download/ui-desktop-dev/latest.json' "$exe" \
  || die 'app does not embed the fork update feed'
if grep -a -q 'happier-dev/happier/releases/download/ui-desktop-dev/latest.json' "$exe"; then
  die "app embeds upstream's update feed"
fi

out="${HAPPIER_FORK_BUILDS_DIR:-$root/dist/fork-builds}/windows-local-$version-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$out"
cp "$release"/bundle/nsis/*.exe "$out/"
echo "Built from $(git rev-parse --short HEAD) ($(git status --porcelain | wc -l) uncommitted paths):"
find "$out" -maxdepth 1 -name '*.exe' -print0 | xargs -0 -r sha256sum
