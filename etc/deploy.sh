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
"$BUN" run prisma:migrate

if [[ -f "$HOME/Library/LaunchAgents/$LABEL.plist" ]]; then
  launchctl kickstart -k "gui/$(id -u)/$LABEL"
elif [[ -f "/Library/LaunchDaemons/$LABEL.plist" ]]; then
  if ! sudo -n /bin/launchctl kickstart -k "system/$LABEL"; then
    echo "Error: passwordless sudo is not configured for restarting $LABEL." >&2
    echo "Run: sudo visudo -f /etc/sudoers.d/zipbot" >&2
    echo "Add: $(id -un) ALL=(root) NOPASSWD: /bin/launchctl kickstart -k system/$LABEL" >&2
    exit 1
  fi
else
  echo "Warning: $LABEL.plist not found in LaunchAgents or LaunchDaemons; skipping restart." >&2
fi

echo "Deployed $(git rev-parse --short HEAD)"
