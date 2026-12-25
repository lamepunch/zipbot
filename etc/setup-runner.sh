#!/usr/bin/env bash
set -euo pipefail

# Downloads, registers, and installs the GitHub Actions self-hosted runner as a
# macOS LaunchAgent on the Mac mini.
#
# Usage:
#   ./etc/setup-runner.sh <REGISTRATION_TOKEN>
#
# Get a registration token from:
#   https://github.com/lamepunch/zipbot/settings/actions/runners/new

REPO_URL="${REPO_URL:-https://github.com/lamepunch/zipbot}"
RUNNER_DIR="${RUNNER_DIR:-$HOME/actions-runner}"
RUNNER_NAME="${RUNNER_NAME:-$(scutil --get LocalHostName 2>/dev/null || hostname -s)}"
RUNNER_LABELS="${RUNNER_LABELS:-zipbot}"

if [[ "${EUID:-$(id -u)}" -eq 0 ]]; then
  echo "Error: run this script as your normal macOS user, not with sudo." >&2
  exit 1
fi

TOKEN="${1:-}"
if [[ -z "$TOKEN" ]]; then
  read -r -s -p "GitHub Actions runner registration token: " TOKEN
  echo
fi

if [[ -z "$TOKEN" ]]; then
  echo "Error: registration token is required." >&2
  exit 1
fi

case "$(uname -m)" in
  arm64) ARCH="arm64" ;;
  x86_64) ARCH="x64" ;;
  *)
    echo "Error: unsupported architecture $(uname -m)" >&2
    exit 1
    ;;
esac

echo "Fetching latest actions/runner release..."
TAG=$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest \
  | sed -n 's/.*"tag_name":[[:space:]]*"\([^"]*\)".*/\1/p' \
  | head -n 1)

if [[ -z "$TAG" ]]; then
  echo "Error: could not determine latest actions/runner version." >&2
  exit 1
fi

VERSION="${TAG#v}"
TARBALL="actions-runner-osx-${ARCH}-${VERSION}.tar.gz"
DOWNLOAD_URL="https://github.com/actions/runner/releases/download/${TAG}/${TARBALL}"

mkdir -p "$RUNNER_DIR"
cd "$RUNNER_DIR"

if [[ -x "./svc.sh" ]]; then
  ./svc.sh stop 2>/dev/null || true
  ./svc.sh uninstall 2>/dev/null || true
fi

echo "Downloading ${TARBALL}..."
curl -fsSL -o "$TARBALL" "$DOWNLOAD_URL"
tar xzf "$TARBALL"
rm -f "$TARBALL"

echo "Configuring runner '${RUNNER_NAME}' for ${REPO_URL}..."
./config.sh \
  --url "$REPO_URL" \
  --token "$TOKEN" \
  --name "$RUNNER_NAME" \
  --labels "$RUNNER_LABELS" \
  --unattended \
  --replace

echo "Installing and starting runner service..."
./svc.sh install
./svc.sh start
./svc.sh status

if [[ -f "/Library/LaunchDaemons/com.lamepunch.zipbot.plist" ]]; then
  cat <<EOF

Note: com.lamepunch.zipbot.plist is installed as a LaunchDaemon.
To allow automated deploys to restart it without a password prompt, run:

  sudo visudo -f /etc/sudoers.d/zipbot

and add:

  $(id -un) ALL=(root) NOPASSWD: /bin/launchctl kickstart -k system/com.lamepunch.zipbot
EOF
fi
