#!/usr/bin/env bash
# CADB server health check.
#
# Runs on the EC2 box (ubuntu@65.0.41.55) from cron. Read-only: it never
# restarts, deletes or changes anything. It only looks, logs, and emails.
#
#   healthcheck.sh            cron mode: email only when a problem appears,
#                             clears, or is still open 24 h after the last mail
#   healthcheck.sh --report   always email the full status (daily digest)
#   healthcheck.sh --dry-run  print the status, send nothing, save no state
#
# Config: ~/healthcheck/config (optional), e.g.
#   ALERT_TO="ops@example.com,someone@example.com"
#   DISK_WARN=75  DISK_CRIT=85
# Mail goes out through the prod API's SMTP settings (~/CADB/apps/api/.env).

set -uo pipefail
export PATH=/usr/local/bin:/usr/bin:/bin

MODE=cron
case "${1:-}" in
  --report)  MODE=report ;;
  --dry-run) MODE=dry ;;
  "") ;;
  *) echo "usage: $0 [--report|--dry-run]" >&2; exit 2 ;;
esac

HOME_DIR=/home/ubuntu
STATE_DIR=$HOME_DIR/healthcheck
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
if [ "$MODE" = dry ]; then
  # read config if present, but keep all state in a throwaway dir
  [ -f "$STATE_DIR/config" ] && CONFIG_FILE=$STATE_DIR/config
  STATE_DIR=$(mktemp -d); trap 'rm -rf "$STATE_DIR"' EXIT
  [ -n "${CONFIG_FILE:-}" ] && cp "$CONFIG_FILE" "$STATE_DIR/config"
else
  mkdir -p "$STATE_DIR"
fi

# ---- thresholds (override in ~/healthcheck/config) -------------------------
DISK_WARN=75; DISK_CRIT=85            # % of / used
MEM_WARN_MB=200; MEM_CRIT_MB=100      # MemAvailable
SWAP_WARN_MB=1500                     # swap used
BACKUP_MAX_AGE_H=192                  # 8 days: weekly cron + a day of slack
CERT_WARN_DAYS=20; CERT_CRIT_DAYS=7
LOGS_WARN_MB=1024                     # journald + pm2 logs together
REMIND_AFTER_S=86400                  # re-mail an open problem once a day
ALERT_TO=""
PROD_APPS="cadb-api cadb-web"
OTHER_APPS="cadb-staging-api cadb-staging-web partner-staging-api partner-staging-admin partner-staging-web"
SITE_URL="https://cadb.centumacademy.com/"
API_HEALTH_URL="http://127.0.0.1:4000/health"
DOMAIN="cadb.centumacademy.com"
# shellcheck disable=SC1091
[ -f "$STATE_DIR/config" ] && . "$STATE_DIR/config"

# ---- collect results --------------------------------------------------------
# Each line: LEVEL|key|message   (LEVEL = OK, WARN or CRIT)
RESULTS=()
ok()   { RESULTS+=("OK|$1|$2"); }
warn() { RESULTS+=("WARN|$1|$2"); }
crit() { RESULTS+=("CRIT|$1|$2"); }

# 1. Disk
read -r disk_pct disk_avail <<<"$(df -P -BG / | awk 'NR==2 {gsub("%","",$5); gsub("G","",$4); print $5, $4}')"
msg="Disk / ${disk_pct}% used, ${disk_avail} GB free"
if   [ "$disk_pct" -ge "$DISK_CRIT" ]; then crit disk "$msg"
elif [ "$disk_pct" -ge "$DISK_WARN" ]; then warn disk "$msg"
else ok disk "$msg"; fi

# 2. Memory + swap
mem_avail=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)
swap_used=$(awk '/SwapTotal/ {t=$2} /SwapFree/ {f=$2} END {print int((t-f)/1024)}' /proc/meminfo)
msg="Memory ${mem_avail} MB available, swap ${swap_used} MB used"
if   [ "$mem_avail" -lt "$MEM_CRIT_MB" ]; then crit memory "$msg"
elif [ "$mem_avail" -lt "$MEM_WARN_MB" ] || [ "$swap_used" -gt "$SWAP_WARN_MB" ]; then warn memory "$msg"
else ok memory "$msg"; fi

oom=$(journalctl -k --since "-1h" --no-pager 2>/dev/null | grep -ci "out of memory" || true)
if [ "${oom:-0}" -gt 0 ]; then crit oom "Kernel OOM killer fired ${oom} time(s) in the last hour"; fi

# 3. PM2 apps: online? restarted since last run?
PM2_JSON=$(pm2 jlist 2>/dev/null || echo "[]")
RESTARTS_FILE=$STATE_DIR/restarts
touch "$RESTARTS_FILE"
NEW_RESTARTS=""
for app in $PROD_APPS $OTHER_APPS; do
  info=$(node -e '
    const apps = JSON.parse(process.argv[1]); const a = apps.find(x => x.name === process.argv[2]);
    console.log(a ? `${a.pm2_env.status} ${a.pm2_env.restart_time}` : "missing 0");
  ' "$PM2_JSON" "$app" 2>/dev/null || echo "unknown 0")
  read -r status restarts <<<"$info"
  is_prod=0; [[ " $PROD_APPS " == *" $app "* ]] && is_prod=1

  if [ "$status" != "online" ]; then
    if [ $is_prod -eq 1 ]; then crit "pm2-$app" "PM2 $app is $status"; else warn "pm2-$app" "PM2 $app is $status"; fi
  else
    prev=$(awk -v a="$app" '$1==a {print $2}' "$RESTARTS_FILE")
    delta=$(( restarts - ${prev:-$restarts} ))
    [ "$delta" -lt 0 ] && delta=0   # counter reset (pm2 reset / delete+start)
    if [ "$delta" -ge 3 ] && [ $is_prod -eq 1 ]; then crit "restart-$app" "PM2 $app restarted $delta times since the last check (crash loop?)"
    elif [ "$delta" -gt 0 ]; then warn "restart-$app" "PM2 $app restarted $delta time(s) since the last check"
    else ok "pm2-$app" "PM2 $app online"; fi
  fi
  NEW_RESTARTS+="$app $restarts"$'\n'
done

# 4. HTTP: public site through nginx + TLS, and the API directly
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$SITE_URL" || echo 000)
if [ "$code" = "200" ]; then ok site "Site $SITE_URL answered 200"; else crit site "Site $SITE_URL answered $code"; fi
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$API_HEALTH_URL" || echo 000)
if [ "$code" = "200" ]; then ok api "API /health answered 200"; else crit api "API /health answered $code"; fi

# 5. Postgres
if pg_isready -h 127.0.0.1 -q -t 5; then ok postgres "Postgres accepting connections"
else crit postgres "Postgres is not accepting connections"; fi

# 6. Backup freshness
latest=$(ls -t "$HOME_DIR"/backups/cadb/*.sql.gz 2>/dev/null | head -1)
if [ -z "$latest" ]; then
  crit backup "No database backups found in ~/backups/cadb"
else
  age_h=$(( ( $(date +%s) - $(stat -c %Y "$latest") ) / 3600 ))
  msg="Newest DB backup $(basename "$latest") is ${age_h} h old"
  if [ "$age_h" -gt "$BACKUP_MAX_AGE_H" ]; then crit backup "$msg (weekly cron missed?)"
  elif ! gzip -t "$latest" 2>/dev/null; then crit backup "Newest DB backup $(basename "$latest") is corrupt (gzip -t failed)"
  else ok backup "$msg"; fi
fi

# 7. TLS certificate expiry (as served, so it also catches a renewal nginx never reloaded)
end=$(echo | timeout 10 openssl s_client -servername "$DOMAIN" -connect "$DOMAIN:443" 2>/dev/null \
      | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
if [ -z "$end" ]; then
  warn cert "Could not read the TLS certificate for $DOMAIN"
else
  days=$(( ( $(date -d "$end" +%s) - $(date +%s) ) / 86400 ))
  msg="TLS certificate for $DOMAIN expires in $days days"
  if   [ "$days" -lt "$CERT_CRIT_DAYS" ]; then crit cert "$msg"
  elif [ "$days" -lt "$CERT_WARN_DAYS" ]; then warn cert "$msg (certbot renewal not working?)"
  else ok cert "$msg"; fi
fi

# 8. Log growth
journal_mb=$(du -sm /var/log/journal 2>/dev/null | cut -f1); journal_mb=${journal_mb:-0}
pm2log_mb=$(du -sm "$HOME_DIR/.pm2/logs" 2>/dev/null | cut -f1); pm2log_mb=${pm2log_mb:-0}
msg="Logs: journald ${journal_mb} MB, PM2 ${pm2log_mb} MB"
if [ $(( journal_mb + pm2log_mb )) -gt "$LOGS_WARN_MB" ]; then warn logs "$msg"; else ok logs "$msg"; fi

# ---- summarise --------------------------------------------------------------
worst=OK
PROBLEMS=""
for r in "${RESULTS[@]}"; do
  lvl=${r%%|*}
  [ "$lvl" = CRIT ] && worst=CRIT
  [ "$lvl" = WARN ] && [ "$worst" = OK ] && worst=WARN
  [ "$lvl" != OK ] && PROBLEMS+="${r}"$'\n'
done

host=$(hostname)
now=$(date -u '+%Y-%m-%d %H:%M UTC')
REPORT="CADB server health: $worst ($now, $host)"$'\n\n'
for r in "${RESULTS[@]}"; do
  IFS='|' read -r lvl _ m <<<"$r"
  REPORT+=$(printf '%-4s  %s' "$lvl" "$m")$'\n'
done

LOG=$STATE_DIR/healthcheck.log
if [ "$MODE" = dry ]; then
  printf '%s' "$REPORT"
  exit 0
fi

echo "[$now] $worst $(echo "$PROBLEMS" | cut -d'|' -f2 | tr '\n' ' ')" >> "$LOG"
printf '%s' "$NEW_RESTARTS" > "$RESTARTS_FILE"

# ---- decide whether to mail -------------------------------------------------
prev_keys=$(cat "$STATE_DIR/problems" 2>/dev/null || true)
cur_keys=$(printf '%s' "$PROBLEMS" | cut -d'|' -f1,2 | sort)
last_mail=$(cat "$STATE_DIR/last_alert" 2>/dev/null || echo 0)
send=0; subject=""

if [ "$MODE" = report ]; then
  send=1; subject="[CADB] Daily health: $worst"
elif [ "$cur_keys" != "$prev_keys" ]; then
  send=1
  if [ -z "$cur_keys" ]; then subject="[CADB] RESOLVED: server healthy again"
  else subject="[CADB] $worst: $(printf '%s' "$PROBLEMS" | head -1 | cut -d'|' -f3)"; fi
elif [ -n "$cur_keys" ] && [ $(( $(date +%s) - last_mail )) -ge "$REMIND_AFTER_S" ]; then
  send=1; subject="[CADB] STILL $worst: $(printf '%s' "$PROBLEMS" | head -1 | cut -d'|' -f3)"
fi
printf '%s' "$cur_keys" > "$STATE_DIR/problems"

if [ $send -eq 1 ]; then
  if [ -z "$ALERT_TO" ]; then
    echo "[$now] would mail '$subject' but ALERT_TO is not set" >> "$LOG"
  elif node "$SCRIPT_DIR/send-alert.cjs" "$ALERT_TO" "$subject" "$REPORT" >> "$LOG" 2>&1; then
    [ "$MODE" = cron ] && date +%s > "$STATE_DIR/last_alert"
  else
    echo "[$now] mail FAILED: $subject" >> "$LOG"
  fi
fi

# keep the log from growing forever
tail -n 5000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
