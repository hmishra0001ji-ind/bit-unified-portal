#!/usr/bin/env bash
set -euo pipefail
echo "Running smoke tests..."
node docs/smoke-test.mjs
