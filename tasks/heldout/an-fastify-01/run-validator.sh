#!/usr/bin/env bash
set -euo pipefail

workspace=${1:?usage: run-validator.sh <workspace>}
task_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

cp "$task_dir/reply-set-decorator.test.js" "$workspace/test/reply-set-decorator.test.js"
cd "$workspace"
if [[ ! -d node_modules ]]; then
	if [[ -f package-lock.json || -f npm-shrinkwrap.json ]]; then
		npm ci
	else
		npm install
	fi
fi
node --test test/reply-set-decorator.test.js
