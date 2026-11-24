#!/usr/bin/env bash
set -euo pipefail
pm2 stop core
pm2 save