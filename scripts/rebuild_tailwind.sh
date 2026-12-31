#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${APP_DIR}"

export npm_config_registry="${npm_config_registry:-https://registry.npmmirror.com}"

npx --yes tailwindcss@3.4.17 -c tailwind.config.cjs -i tailwind-input.css -o vendor/tailwind.css --minify
