#!/bin/sh
set -eu

launcher="/usr/bin/missive-linux"
if [ -e "$launcher" ] || [ -L "$launcher" ]; then
  owner=$(rpm -qf --qf '%{NAME}' "$launcher" 2>/dev/null || true)
  if [ "$owner" != "missive-linux" ]; then
    printf '%s\n' "Refusing to replace unmanaged launcher: $launcher" >&2
    exit 1
  fi
fi
