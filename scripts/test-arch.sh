#!/bin/bash
# Run from the repository root in an isolated Docker environment.
set -euo pipefail
image=sha256:77c25013573c376b92eb96021aa0e2920d7430c0cb81c44dcfe98838d4b05b4a
dir=target/candidates/linux-x64
python3 scripts/candidate.py --recipes "$dir"
(cd "$dir" && sha256sum -c SHA256SUMS)
tar cf - package.json examples/studio/theme.css scripts/release-tag.mjs scripts/test-candidate.mjs "$dir/PKGBUILD" "$dir"/*.tar.gz |
  docker run --pull=never --rm --network=none -i "$image" bash -euc '
    mkdir /work && cd /work
    tar xf -
    useradd -m builder
    chown -R builder:builder /work
    cd target/candidates/linux-x64
    runuser -u builder -- makepkg --cleanbuild --noconfirm
    pacman -U --noconfirm ./*.pkg.tar.zst
    pacman -Q alloy-studio-bin
    cd /work
    runuser -u builder -- env ALLOY_INSTALLED_ROOT=/usr/lib/alloy-studio \
      /usr/lib/alloy-studio/runtime/bin/node --test --test-name-pattern="^installed Studio" /work/scripts/test-candidate.mjs
    pacman -R --noconfirm alloy-studio-bin
    test ! -e /usr/bin/alloy-studio && test ! -e /usr/lib/alloy-studio
  '
