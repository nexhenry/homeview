#!/bin/sh
# Privacy gate (scripts/privacy-check.mjs): Node, or Docker's node image when Node isn't installed.
#   scripts/privacy-check.sh [--notes notes.md] [files …]
# The private deny-list comes from HOMEVIEW_DENYLIST (text) and/or HOMEVIEW_DENYLIST_FILE — never
# from this repository. Run it before every commit and tag; CI runs it too.
# A notes file may be anywhere (relative to where you run this); one that's missing or unreadable
# fails the check instead of being skipped.
set -e
here=$PWD
cd "$(dirname "$0")/.."
# notes: an absolute path, checked here; in Docker a copy in a private folder mounted at /notes (the
# container sees only the repository, so a notes file outside it used to be skipped — and pass)
tmp=''
cleanup() { [ -z "$tmp" ] || rm -rf "$tmp"; }
trap cleanup EXIT
docker=1; command -v node >/dev/null 2>&1 && docker=0
n=0; plain=0; want=0
for a in "$@"; do
  shift
  if [ "$want" = 1 ]; then
    want=0
    case "$a" in /*) p=$a ;; *) p=$here/$a ;; esac
    if [ ! -f "$p" ] || [ ! -r "$p" ]; then echo "privacy-check: can't read the notes file $a" >&2; exit 2; fi
    if [ "$docker" = 1 ]; then
      [ -n "$tmp" ] || tmp=$(mktemp -d)
      n=$((n + 1)); mkdir "$tmp/$n"; cp "$p" "$tmp/$n/$(basename "$p")"; p=/notes/$n/$(basename "$p")
    fi
    set -- "$@" "$p"; continue
  fi
  if [ "$a" = --notes ]; then want=1; else plain=1; fi
  set -- "$@" "$a"
done
if [ "$want" = 1 ]; then echo "privacy-check: --notes needs a file" >&2; exit 2; fi
if [ "$docker" = 0 ]; then
  node scripts/privacy-check.mjs "$@"
  exit
fi
# Docker: the tracked files listed here (the image has no git); a deny-list file mounted read-only
[ "$plain" = 1 ] || set -- "$@" $(git ls-files --cached --others --exclude-standard)
NOTES=''; [ -z "$tmp" ] || NOTES="-v $tmp:/notes:ro"
if [ -n "${HOMEVIEW_DENYLIST_FILE:-}" ]; then
  docker run --rm -e HOMEVIEW_DENYLIST -e HOMEVIEW_DENYLIST_FILE=/deny.txt -v "$HOMEVIEW_DENYLIST_FILE:/deny.txt:ro" $NOTES \
    -v "$PWD:/src:ro" -w /src node:20-alpine node scripts/privacy-check.mjs "$@"
  exit
fi
docker run --rm -e HOMEVIEW_DENYLIST $NOTES -v "$PWD:/src:ro" -w /src node:20-alpine node scripts/privacy-check.mjs "$@"
