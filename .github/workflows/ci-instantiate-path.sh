#!/usr/bin/env bash
set -euo pipefail

# Build a PATH dir with symlinks to required tools but without rsync (cp fallback tests).
BIN_DIR="${RUNNER_TEMP}/instantiate-bin"
mkdir -p "${BIN_DIR}"
TOOLS=(mkdir rm ls basename touch cp)
for tool in "${TOOLS[@]}"; do
  resolved=$(command -v "${tool}")
  ln -sf "${resolved}" "${BIN_DIR}/${tool}"
done
if command -v rsync >/dev/null 2>&1 && [ -e "${BIN_DIR}/rsync" ]; then
  rm -f "${BIN_DIR}/rsync"
fi
if command -v rsync >/dev/null 2>&1; then
  probe=$(PATH="${BIN_DIR}:${PATH}" command -v rsync 2>/dev/null || true)
  if [ -n "${probe}" ]; then
    echo "instantiate-bin PATH still exposes rsync at ${probe}" >&2
    exit 1
  fi
fi
export PATH="${BIN_DIR}:${PATH}"
npm run test:instantiate