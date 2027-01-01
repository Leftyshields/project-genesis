#!/usr/bin/env bash
set -euo pipefail

# Build a PATH with instantiate.sh cp-fallback tools and node/npm, without rsync visible.
BIN_DIR="${RUNNER_TEMP}/instantiate-bin"
mkdir -p "${BIN_DIR}"
TOOLS=(mkdir rm ls basename dirname touch cp sh cat env node npm)
for tool in "${TOOLS[@]}"; do
  resolved=$(command -v "${tool}")
  ln -sf "${resolved}" "${BIN_DIR}/${tool}"
done

probe=$(PATH="${BIN_DIR}" command -v rsync 2>/dev/null || true)
if [ -n "${probe}" ]; then
  echo "instantiate-bin PATH still exposes rsync at ${probe}" >&2
  exit 1
fi
export PATH="${BIN_DIR}"
npm run test:instantiate