#!/usr/bin/env bash
# Start the backend, or reload it with fresh code/config if it's already running.
set -euo pipefail
cd "$(dirname "$0")"
pm2 startOrReload ecosystem.config.cjs --update-env
pm2 save # remembered across reboots (after a one-time `pm2 startup`)