#!/usr/bin/env bash
set -euo pipefail

task_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source "$task_dir/pinned.env"
tmpdir=$(mktemp -d)
trap 'rm -rf "$tmpdir"' EXIT

clone_repo() {
	git clone --quiet "$REPOSITORY" "$1"
	git -C "$1" checkout --quiet "$BASE_COMMIT"
}

plain="$tmpdir/plain"
clone_repo "$plain"
if bash "$task_dir/run-validator.sh" "$plain"; then
	echo "VERIFY: FAIL unpatched gate unexpectedly passed"
	exit 1
fi
echo "VERIFY: PASS unpatched gate failed as expected"

patched="$tmpdir/patched"
clone_repo "$patched"
git -C "$patched" apply "$task_dir/reference.patch"
bash "$task_dir/run-validator.sh" "$patched"
echo "VERIFY: PASS reference implementation passed"
echo "VERIFY: PASS both gates at $BASE_COMMIT"
