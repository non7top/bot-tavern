#!/bin/sh
# Runs a packed Core tarball through npx in a disposable container against a throwaway state dir.
set -eu

tgz=$(readlink -f "$1")
work=$(mktemp -d)
export HOME="$work/home" BOT_TAVERN_CORE_STATE_DIR="$work/state" BOT_TAVERN_CORE_SOCKET="$work/core.sock"
mkdir -p "$HOME"

core() { npx --yes --package="$tgz" bot-tavern-core "$@"; }
fail() { echo "core smoke test failed: $1" >&2; exit 1; }

stop_core() {
  if [ -f "$BOT_TAVERN_CORE_STATE_DIR/core.pid" ]; then
    kill "$(cat "$BOT_TAVERN_CORE_STATE_DIR/core.pid")" 2>/dev/null || true
  fi
  i=0
  while [ -f "$BOT_TAVERN_CORE_STATE_DIR/core.pid" ] && [ "$i" -lt 30 ]; do
    i=$((i + 1))
    sleep 0.5
  done
}
trap 'stop_core; rm -rf "$work"' EXIT

version=$(core version)
echo "$version" | grep -Eq '^bot-tavern-core [0-9]+\.[0-9]+\.[0-9]+[^ ]* \([0-9A-Za-z.-]+\)$' || fail "version printed '$version'"

id=$(core id)
echo "$id" | grep -Eq '^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$' || fail "id printed '$id'"

core run --listen 127.0.0.1:0 --no-chat >"$work/run.log" 2>&1 &
i=0
until grep -q "(encrypted)" "$work/run.log" 2>/dev/null; do
  i=$((i + 1))
  [ "$i" -le 60 ] || fail "core did not start: $(cat "$work/run.log")"
  sleep 0.5
done
grep -q "key id $id" "$work/run.log" || fail "running core printed a different key id than 'id'"

key=ABCD-EFGH-IJKL-MNOP-QRST-UVWX
core allow "$key" smoke | grep -Fxq "allowed $key" || fail "allow did not accept a key id"
core clients | grep -Fq "$key" || fail "clients does not list the allowed key"
core revoke "$key" >/dev/null || fail "revoke failed"
stop_core

request='{"jsonrpc":"2.0","id":1,"method":"list_projects","params":{}}'
reply=$(printf '%s\n' "$request" | timeout 60 npx --yes --package="$tgz" bot-tavern-core stdio --no-chat | grep '"id":1' | head -n 1)
echo "$reply" | grep -q '"projects":\[\]' || fail "stdio answered '$reply'"

echo "core smoke test passed"
