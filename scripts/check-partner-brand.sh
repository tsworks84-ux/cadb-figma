#!/usr/bin/env bash
# Fail if anything a partner could reach names Centum or points at a CADB host.
#
# Scans the partner apps' source and their built output (what browsers and
# servers actually run). Run after building, before every partner deploy:
#
#   scripts/check-partner-brand.sh
#
# Comments in this file and in packages/partner-db are allowed to mention the
# words; the scan covers only the partner apps.

set -uo pipefail
cd "$(dirname "$0")/.."

PATTERN='centum|cadb\.centumacademy|65\.0\.41\.55'
TARGETS=()
for app in apps/partner-*; do
  [ -d "$app/src" ] && TARGETS+=("$app/src")
  [ -d "$app/dist" ] && TARGETS+=("$app/dist")
  [ -d "$app/.next/static" ] && TARGETS+=("$app/.next/static")
  [ -d "$app/.next/server" ] && TARGETS+=("$app/.next/server")
  [ -d "$app/public" ] && TARGETS+=("$app/public")
done

if [ ${#TARGETS[@]} -eq 0 ]; then echo "No partner apps found."; exit 1; fi

hits="$(grep -rliE "$PATTERN" "${TARGETS[@]}" 2>/dev/null || true)"
if [ -n "$hits" ]; then
  echo "FAIL: Centum or CADB host references found in partner code:"
  echo "$hits" | sed 's/^/  /'
  grep -rnoiE "$PATTERN" $hits 2>/dev/null | head -20 | sed 's/^/    /'
  exit 1
fi
echo "OK: no Centum or CADB host references in ${#TARGETS[@]} partner locations."

# Browser bundles must also never carry where the data service lives, the
# header it checks, or the read-only database login's name.
INTERNAL='127\.0\.0\.1|localhost:4[0-9]{3}|x-service-secret|PARTNER_SERVICE_SECRET|PARTNER_API_URL|partner_ro_|partner_rw_'
STATIC=()
for app in apps/partner-*; do [ -d "$app/.next/static" ] && STATIC+=("$app/.next/static"); done
if [ ${#STATIC[@]} -gt 0 ]; then
  leaks="$(grep -rliE "$INTERNAL" "${STATIC[@]}" 2>/dev/null || true)"
  if [ -n "$leaks" ]; then
    echo "FAIL: internal addresses or secret names in browser bundles:"
    echo "$leaks" | sed 's/^/  /'
    exit 1
  fi
  echo "OK: no internal addresses in ${#STATIC[@]} browser bundles."
fi
