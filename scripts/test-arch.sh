#!/bin/bash
# Build, install, exercise and remove the generated Arch package. Run from the
# repository root and pass the image of a disposable base-devel container.
set -euo pipefail
image=${1:?Pass the image of a disposable Arch base-devel container}
case "$(uname -m)" in
  x86_64) target=linux-x64 ;;
  aarch64) target=linux-arm64 ;;
  *) echo "No Arch recipe for this platform" >&2; exit 1 ;;
esac
dir=target/candidates/$target
python3 scripts/candidate.py --recipes "$dir"
(cd "$dir" && sha256sum -c SHA256SUMS)
tar cf - package.json examples/studio/theme.css scripts/release-tag.mjs scripts/test-candidate.mjs "$dir/PKGBUILD" "$dir"/*.tar.gz |
  docker run --pull=never --rm --network=none -i --env target="$target" "$image" bash -euc '
    mkdir /work && cd /work
    tar xf -
    useradd -m builder
    chown -R builder:builder /work
    cd "target/candidates/$target"
    runuser -u builder -- makepkg --cleanbuild --noconfirm
    pacman -U --noconfirm ./*.pkg.tar.zst
    pacman -Q alloy-studio-bin
    cd /work
    runuser -u builder -- alloy-studio --version
    runuser -u builder -- alloy-studio --help
    runuser -u builder -- env ALLOY_INSTALLED_ROOT=/usr/lib/alloy-studio \
      /usr/lib/alloy-studio/runtime/bin/node --test --test-name-pattern="^installed Studio" /work/scripts/test-candidate.mjs
    pacman -R --noconfirm alloy-studio-bin
    test ! -e /usr/bin/alloy-studio && test ! -e /usr/lib/alloy-studio
  '
