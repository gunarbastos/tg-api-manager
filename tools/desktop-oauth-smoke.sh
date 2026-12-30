#!/usr/bin/env bash
# Linux only. Never fall back to the user's display, home or credential store.
set -euo pipefail
umask 077
env_file=${TGAM_TEST_ENV:-.env}
alice=$(docker compose --env-file "$env_file" exec -T api awk '/^alice /{print $2}' /var/lib/tgam/fixture-users)
fixture=$(ALICE="$alice" node --input-type=module - "$env_file" <<'JS'
import { readEnvironment } from "./tools/lib/config.mjs";
const env = await readEnvironment(process.argv[2]);
if (env.TGAM_ENV !== "development" || env.TGAM_FIXTURE !== "multi-user" ||
    !env.TGAM_OAUTH_PASSWORD || !process.env.ALICE || !Number(env.TGAM_ECHO_PORT)) throw Error("Requires development OAuth fixtures");
const url = new URL(env.TGAM_WEB_ORIGIN || "http://127.0.0.1:" + env.WEB_PORT);
if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.port !== env.WEB_PORT) throw Error("Requires loopback");
console.log(JSON.stringify({primary:{url:url.href.replace(/\/$/,""),password:process.env.ALICE,port:env.TGAM_ECHO_PORT,expected:"desktop",mcp:process.env.TGAM_MCP_TEST,oauth:env.TGAM_OAUTH_PASSWORD}}));
JS
)
base=$(mktemp -d)
export HOME=$base XDG_CONFIG_HOME=$base/config XDG_CACHE_HOME=$base/cache XDG_DATA_HOME=$base/share XDG_RUNTIME_DIR=$base/run XDG_STATE_HOME=$base/state
unset DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS GNOME_KEYRING_CONTROL XAUTHORITY SESSION_MANAGER KDE_FULL_SESSION XDG_CURRENT_DESKTOP SSH_AUTH_SOCK
mkdir -p "$base"/{config,share,cache,run,bin}
export PATH=$base/bin:$PATH
export GDK_BACKEND=x11 LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1
"${XVFB:-Xvfb}" -displayfd 3 -nolisten tcp -screen 0 1360x860x24 3>"$base/display" &
x=$!
trap 'kill "$x" 2>/dev/null || true; rm -rf "$base"' EXIT
for i in {1..50}; do [ -s "$base/display" ] && break; sleep .1; done
[ -s "$base/display" ] && kill -0 "$x" || exit 1
export DISPLAY=:$(cat "$base/display")
cat > "$base/bin/xdg-open" <<'JS'
#!/bin/sh
exec node "$HOME/fixture-browser.mjs" "$@"
JS
cp tools/fixture-browser.mjs "$base/"
printf '\000\377A\000\200\376\r\n' > "$base/test.bin"
chmod +x "$base/bin/xdg-open"
printf '%s' "$fixture" > "$base/fixture"
dbus-run-session -- bash -c '
set -eu
eval "$(printf temporary | gnome-keyring-daemon --unlock --components=secrets)"
TGAM_SMOKE=$(cat "$HOME/fixture") apps/desktop/src-tauri/target/debug/tgam > "$HOME/output" 2>&1 &
app=$!
trap "kill $app 2>/dev/null || true" EXIT
for i in {1..640}; do
  if grep -qE "TGAM-smoke-(pass|failed)" "$HOME/output"; then break; fi
  kill -0 "$app"
  sleep .25
done
grep TGAM-smoke "$HOME/output" || true
grep -q TGAM-smoke-pass "$HOME/output" || { tail -30 "$HOME/output";exit 1; }
if [ -n "${TGAM_MCP_TEST:-}" ];then
  descriptor=$(find "$XDG_DATA_HOME" -name mcp-session.json -print -quit)
  test -f "$descriptor"
  if [ "$TGAM_MCP_TEST" != "qa" ];then
    node tools/mcp-smoke.mjs "$descriptor"
  else
    echo "TGAM QA descriptor $descriptor"
    wait "$app"
  fi
else
 grep -qx 200 "$HOME/callback"
fi'
