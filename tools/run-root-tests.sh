#!/usr/bin/env bash
set -u
mkdir -p /tmp/reward-v6-root-tests.logs
find tests -maxdepth 1 -type f -name '*.mjs' -print0 |
  xargs -0 -P 3 -I '{}' bash -c '
    f="$1"
    n=$(basename "$f")
    if timeout 14400 node --import ./test/harness/register.mjs "$f" > "/tmp/reward-v6-root-tests.logs/$n.log" 2>&1; then
      echo "PASS $f"
    else
      rc=$?
      echo "FAIL $f (exit $rc)"
    fi
  ' _ '{}'
