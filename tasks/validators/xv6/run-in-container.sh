#!/bin/sh
set -eu

if [ ! -f Makefile ] || [ ! -d kernel ] || [ ! -d user ]; then
  echo "VALIDATOR: expected an xv6 workspace" >&2
  exit 2
fi

cp /validator/heldout/getppidtest.c user/getppidtest.c
if ! grep -Fq '$U/_getppidtest\' Makefile; then
  sed -i '
/^[[:space:]]*\$U\/_sync\\/a\
	$U/_getppidtest\
' Makefile
fi

if ! make fs.img; then
  echo "VALIDATOR: build failed" >&2
  exit 2
fi

log_file="$(mktemp)"
if VALIDATOR_LOG="$log_file" /validator/run-qemu.py; then
  cat "$log_file"
  rm -f "$log_file"
  exit 0
else
  status=$?
fi

cat "$log_file" >&2 || true
rm -f "$log_file"
exit "$status"
