#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
  echo "usage: $0 /path/to/xv6-riscv-workspace" >&2
  exit 2
fi

case "$1" in
  /*) workspace=$1 ;;
  *) workspace="$(cd "$1" && pwd -P)" ;;
esac

script_dir="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)"
image="agentnet-xv6-validator:bookworm"

if [ ! -d "$workspace" ]; then
  echo "VALIDATOR: workspace does not exist: $workspace" >&2
  exit 2
fi

docker build -t "$image" "$script_dir"
docker run --rm \
  --mount "type=bind,src=$workspace,dst=/workspace" \
  -w /workspace \
  "$image" \
  /validator/run-in-container.sh
