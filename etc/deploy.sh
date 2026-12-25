#!/usr/bin/env bash
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.bun/bin:$PATH"

BUN="${BUN:-$(command -v bun)}"
LABEL="com.lamepunch.zipbot"

cd "$(dirname "$0")/.."

git pull --ff-only
if [[ -d extensions/.git ]]; then
  git -C extensions pull --ff-only
fi

"$BUN" install
"$BUN" run prisma:generate

PLIST=""
DOMAIN=""
SUDO=""
if [[ -f "$HOME/Library/LaunchAgents/$LABEL.plist" ]]; then
  PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
  DOMAIN="gui/$(id -u)"
elif [[ -f "/Library/LaunchDaemons/$LABEL.plist" ]]; then
  PLIST="/Library/LaunchDaemons/$LABEL.plist"
  DOMAIN="system"
  SUDO="sudo -n"
fi

STOPPED=0

start_service() {
  if [[ -z "$PLIST" || "$STOPPED" -eq 0 ]]; then
    return
  fi

  $SUDO /bin/launchctl bootstrap "$DOMAIN" "$PLIST"
  STOPPED=0
}

if [[ -n "$PLIST" ]]; then
  trap start_service EXIT

  if $SUDO /bin/launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
    $SUDO /bin/launchctl bootout "$DOMAIN/$LABEL"
    for _ in {1..30}; do
      if ! $SUDO /bin/launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
        break
      fi
      sleep 0.2
    done
  fi
  STOPPED=1
else
  echo "Warning: $LABEL.plist not found in LaunchAgents or LaunchDaemons; skipping restart." >&2
fi

"$BUN" run prisma:migrate

start_service

echo "Deployed $(git rev-parse --short HEAD)"
