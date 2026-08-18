#!/usr/bin/env bash
set -euo pipefail

workspace=${1:?usage: run-validator.sh <workspace>}
task_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

cp "$task_dir/splitn_heldout_test.go" "$workspace/tpl/strings/splitn_heldout_test.go"
cd "$workspace"
go test ./tpl/strings/...
