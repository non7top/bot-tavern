#!/bin/sh
# Runs a packed hub through npx the way a user would, against a throwaway state directory.
# Run it in a disposable container: the hub that `attach` starts keeps running until it is killed here.
set -eu

tgz=$(readlink -f "$1")
work=$(mktemp -d)
export HOME="$work/home" BOT_TAVERN_STATE_DIR="$work/state" BOT_TAVERN_SOCKET="$work/hub.sock"
mkdir -p "$HOME"

hub() { npx --yes --package="$tgz" bot-tavern-hub "$@"; }
fail() { echo "smoke test failed: $1" >&2; exit 1; }

stop_hub() {
  if [ -f "$BOT_TAVERN_STATE_DIR/hub.pid" ]; then
    kill "$(cat "$BOT_TAVERN_STATE_DIR/hub.pid")" 2>/dev/null || true
  fi
  i=0
  while [ -f "$BOT_TAVERN_STATE_DIR/hub.pid" ] && [ "$i" -lt 30 ]; do
    i=$((i + 1))
    sleep 0.5
  done
}
trap 'stop_hub; rm -rf "$work"' EXIT

version=$(hub version)
echo "$version" | grep -Eq '^bot-tavern-hub [0-9]+\.[0-9]+\.[0-9]+[^ ]* \([0-9A-Za-z.-]+\)$' || fail "version printed '$version'"

id=$(hub id)
echo "$id" | grep -Eq '^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$' || fail "id printed '$id'"

hub run --listen 127.0.0.1:0 >"$work/run.log" 2>&1 &
i=0
until grep -q "(encrypted)" "$work/run.log" 2>/dev/null; do
  i=$((i + 1))
  [ "$i" -le 60 ] || fail "the hub did not start: $(cat "$work/run.log")"
  sleep 0.5
done
grep -q "key id $id" "$work/run.log" || fail "the running hub prints a different key id than 'id'"

key=ABCD-EFGH-IJKL-MNOP-QRST-UVWX
hub allow "$key" smoke | grep -Fxq "allowed $key" || fail "allow did not accept a key id"
hub clients | grep -Fq "$key" || fail "clients does not list the allowed key"
hub revoke "$key" >/dev/null || fail "revoke failed"
stop_hub

# attach has to start the hub by running its own file again, which a bundle can get wrong.
request='{"jsonrpc":"2.0","id":1,"method":"list_rooms","params":{}}'
reply=$(printf '%s\n' "$request" | timeout 60 npx --yes --package="$tgz" bot-tavern-hub attach | head -n 1)
echo "$reply" | grep -q '"rooms":\[\]' || fail "attach answered '$reply'"

echo "smoke test passed"
