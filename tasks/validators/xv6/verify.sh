#!/bin/sh
set -eu

script_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)"
. "$script_dir/pinned.env"
tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT INT TERM

clone_xv6() {
  target=$1
  git clone --quiet https://github.com/mit-pdos/xv6-riscv.git "$target"
  git -C "$target" checkout --quiet "$BASE_COMMIT"
}

plain="$tmpdir/plain"
clone_xv6 "$plain"
set +e
"$script_dir/run-validator.sh" "$plain"
plain_status=$?
set -e

if [ "$plain_status" -eq 0 ]; then
  echo "VERIFY: FAIL unpatched gate unexpectedly passed"
  exit 1
fi
if [ "$plain_status" -ne 1 ] && [ "$plain_status" -ne 2 ]; then
  echo "VERIFY: FAIL unpatched gate had unexpected exit $plain_status"
  exit 1
fi
echo "VERIFY: PASS unpatched gate failed as expected (exit $plain_status)"

patched="$tmpdir/patched"
clone_xv6 "$patched"
git -C "$patched" apply "$script_dir/reference/getppid.patch"
"$script_dir/run-validator.sh" "$patched"
echo "VERIFY: PASS reference implementation passed"
echo "VERIFY: PASS both gates at $BASE_COMMIT"
