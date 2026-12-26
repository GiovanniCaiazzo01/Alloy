#!/bin/bash
# Install, exercise and remove the generated formula. On Linux, pass the image
# of a disposable Homebrew container. On macOS, use a disposable machine.
set -euo pipefail
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) target=linux-x64 ;;
  Linux-aarch64) target=linux-arm64 ;;
  Darwin-x86_64) target=darwin-x64 ;;
  Darwin-arm64) target=darwin-arm64 ;;
  *) echo "No Homebrew recipe for this platform" >&2; exit 1 ;;
esac
dir=target/candidates/$target

if [ "$(uname -s)" = Linux ] && [ ! -e /.dockerenv ]; then
  image=${1:?Pass the image of a disposable Homebrew container}
  python3 scripts/candidate.py --recipes "$dir"
  tar cf - package.json examples/studio/theme.css scripts/release-tag.mjs scripts/test-candidate.mjs \
    scripts/test-homebrew.sh "$dir"/{alloy-studio.rb,SHA256SUMS,*.tar.gz,*.tgz} |
    docker run --pull=never --rm --network=none -i "$image" bash -euc '
      mkdir ~/work && cd ~/work
      tar xf -
      bash scripts/test-homebrew.sh
    '
  exit
fi
if [ "$(uname -s)" = Darwin ]; then
  [ -n "${CI:-}" ] || { echo "Run this only on a disposable machine, with CI=1" >&2; exit 1; }
  python3 scripts/candidate.py --recipes "$dir"
fi

(cd "$dir" && shasum -a 256 -c SHA256SUMS)
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_ANALYTICS=1
# The offline container includes the core tap. Elsewhere this would clone it.
[ "$(uname -s)" = Darwin ] || export HOMEBREW_NO_INSTALL_FROM_API=1
formula=local/private/alloy-studio
tap=$(brew --repository)/Library/Taps/local/homebrew-private
mkdir -p "$tap/Formula"
cp "$dir/alloy-studio.rb" "$tap/Formula/"
brew --version
brew trust --formula "$formula"
# The release does not exist. Homebrew checks the staged archive instead.
cache=$(brew --cache --build-from-source "$formula")
mkdir -p "$(dirname "$cache")"
cp "$dir"/*.tar.gz "$cache"
brew install --build-from-source "$formula"
brew test "$formula"
command=$(brew --prefix)/bin/alloy-studio
"$command" --version
"$command" --help | head -3
root=$(cd "$(brew --prefix alloy-studio)" && pwd -P)/libexec
ALLOY_INSTALLED_ROOT=$root "$root/runtime/bin/node" --test \
  --test-name-pattern="^installed Studio" scripts/test-candidate.mjs
brew uninstall alloy-studio
test ! -e "$command" && test ! -e "$root"
