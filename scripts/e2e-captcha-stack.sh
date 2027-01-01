#!/usr/bin/env bash
# Task U64 (U63-D2). The browser tests of the REAL CAPTCHA check: restarts
# the local Supabase stack with [auth.captcha] enabled (Cloudflare's
# public TEST secret, already in supabase/config.toml), runs
# e2e/sign-in-captcha-stack.spec.ts, then puts supabase/config.toml back.
# Local stack only; it never touches a hosted project.
#
#   scripts/e2e-captcha-stack.sh
#
# Outside CI it also restarts the stack again at the end, with CAPTCHA
# off, so the ordinary tests work afterwards. It reuses an existing build
# (.next) when there is one.
set -euo pipefail
cd "$(dirname "$0")/.."

CONFIG=supabase/config.toml
BACKUP=$(mktemp)
cp "$CONFIG" "$BACKUP"

restore() {
  cp "$BACKUP" "$CONFIG"
  rm -f "$BACKUP"
  if [ -z "${CI:-}" ]; then
    echo "Restarting the local stack with CAPTCHA off again..."
    npx supabase stop >/dev/null
    npx supabase start >/dev/null
  fi
}
trap restore EXIT

# Only the [auth.captcha] section's own "enabled" line changes.
awk '
  /^\[/ { in_captcha = ($0 == "[auth.captcha]") }
  in_captcha && /^enabled = false$/ { print "enabled = true"; next }
  { print }
' "$BACKUP" > "$CONFIG"
grep -A3 '^\[auth.captcha\]' "$CONFIG" | grep -q '^enabled = true$' || {
  echo "Could not turn on [auth.captcha] in $CONFIG" >&2
  exit 1
}

echo "Restarting the local stack with CAPTCHA on..."
npx supabase stop >/dev/null
npx supabase start >/dev/null

skip_build=""
[ -f .next/BUILD_ID ] && skip_build=1

PACT_E2E_CAPTCHA_STACK=1 PACT_E2E_SKIP_BUILD="$skip_build" \
  npx playwright test e2e/sign-in-captcha-stack.spec.ts --project=chromium "$@"
