#!/usr/bin/env sh
#
# Instantiate Project Genesis into a new project directory (copy-all-except).
# E2E definition: after copy, "npm test" and "node scripts/run-path.js .genome/mission.md" must work.
#
# Excludes: .git .logs/ .ai/ .tmp-* node_modules docs/design/ .genesis/project/ .github/ (then creates empty .ai/context/)
# .github/ is not copied so a new project does not inherit Genesis CI or have its workflows overwritten.
# After instantiate, add your own CI and enable GitHub secret scanning and push protection, or use a tool like GitGuardian.
# (Do not add excludes that would break e2e; see above.)
#
# Usage: instantiate.sh <pg-source-dir> <target-dir> [--force] [--no-verify]
# Example: ./instantiate.sh /path/to/project-genesis /path/to/my-organism
#

set -e

usage() {
  echo "Usage: instantiate.sh <pg-source-dir> <target-dir> [--force] [--no-verify]"
  echo "  --force     allow non-empty target (overwrite same names)"
  echo "  --no-verify skip running npm test after copy"
  exit 1
}

SOURCE=""
TARGET=""
FORCE=0
NO_VERIFY=0

for arg in "$@"; do
  case "$arg" in
    --force)    FORCE=1 ;;
    --no-verify) NO_VERIFY=1 ;;
    -*)
      echo "Unknown option: $arg"
      usage
      ;;
    *)
      if [ -z "$SOURCE" ]; then
        SOURCE="$arg"
      elif [ -z "$TARGET" ]; then
        TARGET="$arg"
      else
        echo "Too many arguments."
        usage
      fi
      ;;
  esac
done

if [ -z "$SOURCE" ] || [ -z "$TARGET" ]; then
  echo "Error: need both <pg-source-dir> and <target-dir>."
  usage
fi

# Source must exist and look like PG
if [ ! -d "$SOURCE" ]; then
  echo "Error: source directory does not exist: $SOURCE"
  exit 1
fi
if [ ! -f "$SOURCE/package.json" ] || [ ! -d "$SOURCE/.genome" ]; then
  echo "Error: source does not look like Project Genesis (missing package.json or .genome/)."
  exit 1
fi

# Resolve absolute path of source
SOURCE_ABS=$(cd "$SOURCE" && pwd)

# Target must be outside source
if [ -d "$TARGET" ]; then
  TARGET_ABS=$(cd "$TARGET" && pwd)
else
  PARENT=$(dirname "$TARGET")
  if [ ! -d "$PARENT" ]; then
    echo "Error: target parent directory does not exist: $PARENT"
    exit 1
  fi
  BASE=$(basename "$TARGET")
  TARGET_ABS=$(cd "$PARENT" && pwd)/$BASE
fi

case "$TARGET_ABS" in
  "$SOURCE_ABS"|"$SOURCE_ABS"/*)
    echo "Error: target must be outside the source directory."
    exit 1
    ;;
esac

# Target must be empty or not exist, unless --force
if [ -d "$TARGET" ]; then
  if [ -n "$(ls -A "$TARGET" 2>/dev/null)" ] && [ "$FORCE" -ne 1 ]; then
    echo "Error: target directory is not empty. Use --force to copy anyway."
    exit 1
  fi
fi

# Create target if it doesn't exist
if [ ! -d "$TARGET" ]; then
  mkdir "$TARGET"
fi

# Copy: prefer rsync (easier excludes), else cp while skipping excluded names
if command -v rsync >/dev/null 2>&1; then
  rsync -a \
    --exclude='.git' \
    --exclude='.logs/' \
    --exclude='.ai/' \
    --exclude='.tmp-*' \
    --exclude='node_modules' \
    --exclude='/docs/design/' \
    --exclude='/.genesis/project/' \
    --exclude='/.github/' \
    --exclude='/lib/genesis-test-hooks.js' \
    --exclude='/lib/genesis-test-only-api.js' \
    "$SOURCE/" "$TARGET/"
else
  # Fallback: copy top level, skipping docs/design (never copy then delete in target)
  if [ -n "$(ls -A "$SOURCE" 2>/dev/null)" ]; then
    for item in "$SOURCE"/*; do
      [ -e "$item" ] || continue
      name=$(basename "$item")
      if [ "$name" = ".genesis" ]; then
        mkdir -p "$TARGET/.genesis"
        for gitem in "$SOURCE/.genesis"/* "$SOURCE/.genesis"/.[!.]* "$SOURCE/.genesis"/..?*; do
          [ -e "$gitem" ] || continue
          gname=$(basename "$gitem")
          [ "$gname" = "project" ] && continue
          cp -r "$gitem" "$TARGET/.genesis/"
        done
      elif [ "$name" = ".github" ]; then
        continue
      elif [ "$name" = "lib" ]; then
        mkdir -p "$TARGET/lib"
        for libitem in "$SOURCE/lib"/*; do
          [ -e "$libitem" ] || continue
          libname=$(basename "$libitem")
          [ "$libname" = "genesis-test-hooks.js" ] && continue
          [ "$libname" = "genesis-test-only-api.js" ] && continue
          cp -r "$libitem" "$TARGET/lib/"
        done
        for libitem in "$SOURCE/lib"/.*; do
          [ -e "$libitem" ] || continue
          libname=$(basename "$libitem")
          [ "$libname" = "." ] && continue
          [ "$libname" = ".." ] && continue
          cp -r "$libitem" "$TARGET/lib/"
        done
      elif [ "$name" = "docs" ]; then
        mkdir -p "$TARGET/docs"
        for docitem in "$SOURCE/docs"/*; do
          [ -e "$docitem" ] || continue
          docname=$(basename "$docitem")
          [ "$docname" = "design" ] && continue
          cp -r "$docitem" "$TARGET/docs/"
        done
        for docitem in "$SOURCE/docs"/.*; do
          [ -e "$docitem" ] || continue
          docname=$(basename "$docitem")
          [ "$docname" = "." ] && continue
          [ "$docname" = ".." ] && continue
          [ "$docname" = "design" ] && continue
          cp -r "$docitem" "$TARGET/docs/"
        done
      else
        [ "$name" = "node_modules" ] && continue
        cp -r "$item" "$TARGET/"
      fi
    done
    for f in "$SOURCE"/.*; do
      [ -e "$f" ] || continue
      name=$(basename "$f")
      [ "$name" = "." ] && continue
      [ "$name" = ".." ] && continue
      case "$name" in
        .git|.github|.logs|.ai) continue ;;
        .tmp-*) continue ;;
        .genesis)
          mkdir -p "$TARGET/.genesis"
          for gitem in "$SOURCE/.genesis"/* "$SOURCE/.genesis"/.[!.]* "$SOURCE/.genesis"/..?*; do
            [ -e "$gitem" ] || continue
            gname=$(basename "$gitem")
            [ "$gname" = "project" ] && continue
            cp -r "$gitem" "$TARGET/.genesis/"
          done
          continue
          ;;
      esac
      cp -r "$f" "$TARGET/"
    done
  fi
fi

# Create empty .ai/context/ for workflow (e.g. /capture_issue)
mkdir -p "$TARGET/.ai/context"

if [ -d "$TARGET/.genesis" ] && [ -z "$(ls -A "$TARGET/.genesis" 2>/dev/null)" ]; then
  rmdir "$TARGET/.genesis" 2>/dev/null || true
fi

echo "Copy complete: $TARGET"

# Optional verification (see .cursor/skills/verify)
if [ "$NO_VERIFY" -ne 1 ]; then
  if (cd "$TARGET" && sh scripts/verify-genesis.sh) >/dev/null 2>&1; then
    echo "Verification: ok"
  else
    echo "Verification: failed (run 'sh scripts/verify-genesis.sh' from target to debug)"
    exit 1
  fi
fi
