#!/usr/bin/env bash
set -euo pipefail

REPO_OWNER="eitotavs"
REPO_NAME="antigravity-usage-monitor"
BRANCH="main"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js >= 18 is required. Install it from https://nodejs.org and re-run." >&2
  exit 1
fi

NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]")
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "Error: Node.js >= 18 is required (found $(node -v))." >&2
  exit 1
fi

echo "Using Node.js $(node -v)"

SCRIPT_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi

CLEANUP_DIR=""
cleanup() {
  if [ -n "$CLEANUP_DIR" ] && [ -d "$CLEANUP_DIR" ]; then
    rm -rf "$CLEANUP_DIR"
  fi
}
trap cleanup EXIT

if [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/package.json" ] && [ -f "$SCRIPT_DIR/scripts/build.mjs" ]; then
  WORK_DIR="$SCRIPT_DIR"
  echo "Installing from local repository: $WORK_DIR"
else
  CLEANUP_DIR="$(mktemp -d)"
  TAR_URL="https://github.com/${REPO_OWNER}/${REPO_NAME}/archive/refs/heads/${BRANCH}.tar.gz"
  echo "Downloading ${REPO_OWNER}/${REPO_NAME} (${BRANCH})..."
  curl -fsSL "$TAR_URL" | tar -xz -C "$CLEANUP_DIR"
  WORK_DIR="$(find "$CLEANUP_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
fi

cd "$WORK_DIR"
echo "Installing build dependencies..."
npm install --no-audit --no-fund

echo "Building plugin bundle..."
npm run build

echo "Installing plugin into Antigravity..."
npm run install:local

echo ""
echo "Done! Open Google Antigravity 2.0 and click \"Usage Monitor\" in the left sidebar."
